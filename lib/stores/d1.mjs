// Storage on Cloudflare D1 (SQLite): the same get/set/list/del/file interface as Netlify Blobs and the LAN file store.
//   kv(k, v)                     one JSON record per key
//   files(k, part, type, data)   uploaded files, split into parts (D1 rows are limited in size)
// entries() reads a whole prefix in one query, so a chat poll costs a handful of queries instead of one per record.
// With an R2 bucket, uploaded files live there instead (the files table is then only read for anything not yet moved).
export const D1_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS files (k TEXT NOT NULL, part INTEGER NOT NULL, type TEXT, data BLOB, PRIMARY KEY (k, part)) WITHOUT ROWID',
];
const PART = 512 * 1024;
const END = '￿';                       // upper bound for "starts with" range scans (keys are ASCII)
const parse = v => { try { return JSON.parse(v); } catch { return null; } };
const bytes = d => d instanceof Uint8Array ? d : d instanceof ArrayBuffer ? new Uint8Array(d) : Array.isArray(d) ? Uint8Array.from(d) : new Uint8Array(d?.buffer || d || []);

const ready = new WeakMap();                 // tables checked once per database per Worker instance, not per request
// Reads made at the same moment (a poll loads a dozen things in parallel) go to D1 as one batch: one round trip
// instead of one per read. On Workers each call to D1 costs CPU time, and the free plan allows 10 ms per request.
//   onQuery(ms, n)   optional: told how long each call to D1 took and how many statements it carried
export function d1Adapter(db, bucket = null, { onQuery } = {}) {
  const init = () => { let p = ready.get(db); if (!p) { onQuery?.(0, 0); p = db.batch(D1_SCHEMA.map(q => db.prepare(q))).catch(e => { ready.delete(db); throw e; }); ready.set(db, p); } return p; };
  const timed = async (n, fn) => { const t = Date.now(); try { return await fn(); } finally { onQuery?.(Date.now() - t, n); } };
  let queue = null;
  const flush = async () => {
    const list = queue; queue = null;
    try {
      await init();
      const stmts = list.map(r => db.prepare(r.sql).bind(...r.args));
      const results = list.length === 1 ? [await timed(1, () => stmts[0].all())] : await timed(list.length, () => db.batch(stmts));
      list.forEach((r, i) => r.ok(results[i]?.results || []));
    } catch (e) { list.forEach(r => r.fail(e)); }
  };
  const read = (sql, ...args) => new Promise((ok, fail) => {      // → rows
    if (!queue) { queue = []; setTimeout(flush, 0); }
    queue.push({ sql, args, ok, fail });
  });
  const write = async (sql, ...args) => { await init(); await timed(1, () => db.prepare(sql).bind(...args).run()); };
  return {
    list: async prefix => (await read('SELECT k FROM kv WHERE k >= ?1 AND k < ?2', prefix, prefix + END)).map(r => r.k),
    get: async key => { const r = (await read('SELECT v FROM kv WHERE k = ?1', key))[0]; return r ? parse(r.v) : null; },
    set: (key, value) => write('INSERT INTO kv (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v', key, JSON.stringify(value)),
    del: key => write('DELETE FROM kv WHERE k = ?1', key),
    // [[key, value], …] for every key under prefix (optionally only keys after `after`, or only the last `last`)
    entries: async (prefix, { after, last } = {}) => {
      let rows;
      if (last) rows = (await read('SELECT k, v FROM kv WHERE k >= ?1 AND k < ?2 ORDER BY k DESC LIMIT ?3', prefix, prefix + END, last)).reverse();
      else if (after && after >= prefix) rows = await read('SELECT k, v FROM kv WHERE k > ?1 AND k < ?2 ORDER BY k', after, prefix + END);
      else rows = await read('SELECT k, v FROM kv WHERE k >= ?1 AND k < ?2 ORDER BY k', prefix, prefix + END);
      return rows.filter(r => r.k.startsWith(prefix)).map(r => [r.k, parse(r.v)]);
    },
    // how many keys under prefix come after `after` (stops counting at `cap`)
    countAfter: async (prefix, after, cap) => (await read('SELECT count(*) AS n FROM (SELECT 1 FROM kv WHERE k > ?1 AND k < ?2 LIMIT ?3)', after > prefix ? after : prefix, prefix + END, cap))[0]?.n || 0,
    setFile: async (key, data, type) => {
      if (bucket) { await bucket.put(key, bytes(data), { httpMetadata: { contentType: type || 'application/octet-stream' } }); return; }
      await init();
      const b = bytes(data), stmts = [db.prepare('DELETE FROM files WHERE k = ?1').bind(key)];
      for (let i = 0, part = 0; i < Math.max(b.length, 1); i += PART, part++) stmts.push(db.prepare('INSERT INTO files (k, part, type, data) VALUES (?1, ?2, ?3, ?4)').bind(key, part, type || 'application/octet-stream', b.subarray(i, i + PART)));
      await db.batch(stmts);
    },
    getFile: async key => {
      if (bucket) { const o = await bucket.get(key); if (o) return { data: new Uint8Array(await o.arrayBuffer()), type: o.httpMetadata?.contentType || 'application/octet-stream' }; }
      await init();
      const rows = (await db.prepare('SELECT type, data FROM files WHERE k = ?1 ORDER BY part').bind(key).all()).results;
      if (!rows.length) return null;
      const parts = rows.map(r => bytes(r.data)), out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
      return { data: out, type: rows[0].type || 'application/octet-stream' };
    },
    delFile: async key => { if (bucket) await bucket.delete(key); await write('DELETE FROM files WHERE k = ?1', key); },
  };
}
