// A chat's WebSocket hub (one Durable Object per chat). Phones with the chat open keep a socket here; whenever the chat
// changes, the Worker posts to /notify and the hub tells every socket, so the app fetches the news at once instead of
// holding long polls open (which cost CPU time on every check).
// Sockets use the hibernation API: an idle hub isn't running (or billed); "ping" is answered without waking it.
export class RoomHub {
  constructor(ctx) {
    this.ctx = ctx;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/notify-users') {           // the lobby: tell just these people's sockets
      const { uids = [], msg } = await req.json();
      for (const uid of uids) for (const ws of this.ctx.getWebSockets(uid)) { try { ws.send(msg); } catch {} }
      return new Response('ok');
    }
    if (url.pathname === '/notify') {
      const msg = await req.text();
      for (const ws of this.ctx.getWebSockets()) { try { ws.send(msg); } catch {} }
      return new Response('ok');
    }
    if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const [client, server] = Object.values(new WebSocketPair());
      const tag = req.headers.get('x-hub-tag');       // the lobby tags each socket with its person
      this.ctx.acceptWebSocket(server, tag && /^[a-f0-9]{24}$/.test(tag) ? [tag] : []);
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response('Not found', { status: 404 });
  }
  webSocketMessage() {}                                // phones only listen (and ping, answered automatically)
  webSocketClose(ws, code) { try { ws.close(code === 1005 ? 1000 : code, 'bye'); } catch {} }
  webSocketError() {}
}
