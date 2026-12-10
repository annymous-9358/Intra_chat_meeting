package app.intrachat.mobile

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * An incoming 1:1 call while the app is closed or in the background: a ringing call notification (the phone's
 * ringtone, repeating, and vibration) with Answer / Decline, shown full screen on the lock screen where the phone allows.
 * Answer opens the app straight into the call; Decline opens it and declines; a tap opens the ringing screen.
 * "call-stop" (answered elsewhere, declined, or the caller hung up) takes it away.
 */
object CallRing {
    private const val CHANNEL = "calls"
    private fun notifId(id: String) = 7_000 + (id.hashCode() and 0xffff)

    fun show(ctx: Context, d: Map<String, String>) {
        val room = d["room"] ?: return; val id = d["id"] ?: return
        val name = d["byName"] ?: "Someone"; val video = d["video"] == "1"
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
            val ch = NotificationChannel(CHANNEL, "Calls", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Incoming calls"
                setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                enableVibration(true); vibrationPattern = longArrayOf(0, 900, 600, 900, 600)
                lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
            }
            nm.createNotificationChannel(ch)
        }
        // the app opens on this address; the web app reads it (a = 1: answer, 2: decline, 0: show the ringing screen)
        fun open(answer: Int, code: Int): PendingIntent {
            val i = Intent(ctx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra("google.message_id", "call-$id-$answer")            // handled like a tapped push (→ the web app)
                putExtra("type", "call-open"); putExtra("url", "/#/call/$room?id=$id&a=$answer${if (video) "&v=1" else ""}")
            }
            return PendingIntent.getActivity(ctx, notifId(id) + code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }
        val n = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle(name)
            .setContentText(if (video) "Incoming video call" else "Incoming voice call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true).setAutoCancel(true)
            .setTimeoutAfter(45_000)
            .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
            .setContentIntent(open(0, 1))
            .setFullScreenIntent(open(0, 2), true)
            .addAction(0, "Decline", open(2, 3))
            .addAction(0, "Answer", open(1, 4))
            .build()
        n.flags = n.flags or android.app.Notification.FLAG_INSISTENT           // keep ringing until answered / stopped
        try { NotificationManagerCompat.from(ctx).notify("call", notifId(id), n) } catch (_: SecurityException) { }
    }

    fun stop(ctx: Context, d: Map<String, String>) {
        val id = d["id"] ?: return
        NotificationManagerCompat.from(ctx).cancel("call", notifId(id))
    }
}
