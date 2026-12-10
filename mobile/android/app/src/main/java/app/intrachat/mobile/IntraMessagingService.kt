package app.intrachat.mobile

import android.content.Intent
import androidx.core.content.ContextCompat
import com.capacitorjs.plugins.pushnotifications.MessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives Firebase messages. "fun" messages set the lock / home screen (fun mode, if allowed). "walkie" messages (someone started talking) start the native walkie-talkie
 * player when the app is closed or in the background without the walkie-talkie open; everything else goes to
 * the normal push-notification handling.
 */
class IntraMessagingService : MessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        val d = remoteMessage.data
        if (d["type"] == "walkie") {
            // The web app is already playing this chat live (on screen, or its walkie-talkie is on in the background):
            // let it. Any other chat — or the app closed / on the chat list — is played natively.
            val room = d["room"]
            if (room != null && room == WalkiePlugin.listeningRoom && (MainActivity.visible || WalkieService.running)) return
            if (!AuthPrefs(this).ready) return
            val i = Intent(this, WalkieListenService::class.java)
                .putExtra("room", d["room"])
                .putExtra("name", d["name"])
                .putExtra("title", d["title"])
                .putExtra("at", d["at"]?.toLongOrNull() ?: System.currentTimeMillis())
            try { ContextCompat.startForegroundService(this, i) } catch (_: Exception) { /* not allowed right now */ }
            return
        }
        // an incoming 1:1 call: on screen the web app shows its ringing screen; otherwise a ringing call notification
        if (d["type"] == "call") {
            if (MainActivity.visible) super.onMessageReceived(remoteMessage) else CallRing.show(this, d)
            return
        }
        if (d["type"] == "call-stop") {                               // answered / declined / the caller hung up
            CallRing.stop(this, d)
            if (MainActivity.visible) super.onMessageReceived(remoteMessage)
            return
        }
        if (d["type"] == "fun" || d["type"] == "fun-live") {          // fun mode: a friend set this phone's lock / home screen
            try { FunWallpaper.fromPush(this, d) } catch (_: Exception) { }
            return
        }
        super.onMessageReceived(remoteMessage)
    }
}
