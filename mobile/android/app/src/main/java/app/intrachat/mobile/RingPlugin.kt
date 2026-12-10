package app.intrachat.mobile

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * The incoming-call screen's ringing while the app is open: the phone's own ringtone (looping) and vibration, played
 * natively (a web page's sound can be muted until you've touched it). It follows the phone's mode: Normal rings and
 * vibrates, Vibrate only vibrates, Silent stays quiet.
 * JS: Capacitor.nativePromise('Ring', 'start') / ('Ring', 'stop')
 */
@CapacitorPlugin(name = "Ring")
class RingPlugin : Plugin() {
    private var player: MediaPlayer? = null
    private var vibrator: Vibrator? = null

    @PluginMethod
    fun start(call: PluginCall) {
        stopAll()
        val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val mode = am.ringerMode
        if (mode == AudioManager.RINGER_MODE_NORMAL) try {
            player = MediaPlayer().apply {
                setDataSource(context, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
                setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                isLooping = true; prepare(); start()
            }
        } catch (_: Exception) { player = null }
        if (mode != AudioManager.RINGER_MODE_SILENT) try {
            val v = if (Build.VERSION.SDK_INT >= 31) (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
                    else @Suppress("DEPRECATION") (context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator)
            val pattern = longArrayOf(0, 900, 700)
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pattern, 0)) else @Suppress("DEPRECATION") v.vibrate(pattern, 0)
            vibrator = v
        } catch (_: Exception) { }
        call.resolve()
    }

    @PluginMethod
    fun stop(call: PluginCall) { stopAll(); call.resolve() }

    private fun stopAll() {
        try { player?.stop() } catch (_: Exception) { }
        try { player?.release() } catch (_: Exception) { }
        player = null
        try { vibrator?.cancel() } catch (_: Exception) { }
        vibrator = null
    }

    override fun handleOnDestroy() { stopAll(); super.handleOnDestroy() }
}
