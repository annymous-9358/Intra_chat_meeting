package app.intrachat.mobile

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * In-app updates: the installed version, and downloading a newer APK (the app's GitHub release) then opening Android's
 * installer for it. Every build is signed with the Intra Chat key, so it installs over this one (keeping your data).
 * JS: Capacitor.nativePromise('AppUpdate', 'info') → { version, name }
 *     Capacitor.nativePromise('AppUpdate', 'install', { url }) → resolves when the installer opens; 'progress' events { pct }
 * The first time, Android asks to allow installing apps from Intra Chat (canInstall: false → the settings screen opens).
 */
@CapacitorPlugin(name = "AppUpdate")
class AppUpdatePlugin : Plugin() {
    @PluginMethod
    fun info(call: PluginCall) {
        val pi = context.packageManager.getPackageInfo(context.packageName, 0)
        val code = if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
        call.resolve(JSObject().put("version", code).put("name", pi.versionName ?: ""))
    }

    @PluginMethod
    fun install(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("No address")
        if (!url.startsWith("https://")) return call.reject("Not a secure address")
        // Android 8+: the person allows "install unknown apps" for Intra Chat once
        if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
            try { activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.packageName))) } catch (_: Exception) { }
            call.resolve(JSObject().put("needsPermission", true)); return
        }
        thread {
            try {
                val dir = File(context.cacheDir, "updates").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
                val f = File(dir, "IntraChat-update.apk")
                var conn = URL(url).openConnection() as HttpURLConnection
                conn.instanceFollowRedirects = true; conn.connectTimeout = 20_000; conn.readTimeout = 30_000
                var hops = 0
                while (conn.responseCode in 300..399 && hops++ < 5) {        // GitHub sends the file from another host
                    val next = conn.getHeaderField("Location"); conn.disconnect()
                    conn = URL(URL(url), next).openConnection() as HttpURLConnection; conn.connectTimeout = 20_000; conn.readTimeout = 30_000
                }
                if (conn.responseCode != 200) throw Exception("Download failed (${conn.responseCode})")
                val total = conn.contentLengthLong; var done = 0L; var last = -1
                conn.inputStream.use { input -> f.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) { val n = input.read(buf); if (n < 0) break; out.write(buf, 0, n); done += n
                        val pct = if (total > 0) (done * 100 / total).toInt() else -1
                        if (pct != last) { last = pct; notifyListeners("progress", JSObject().put("pct", pct)) } }
                } }
                conn.disconnect()
                val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", f)
                val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                activity.runOnUiThread { try { activity.startActivity(i); call.resolve(JSObject().put("installing", true)) } catch (e: Exception) { call.reject("Couldn’t open the installer: ${e.message}") } }
            } catch (e: Exception) { call.reject(e.message ?: "Download failed") }
        }
    }
}
