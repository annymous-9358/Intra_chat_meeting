package app.intrachat.mobile

import android.Manifest
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.util.Locale
import java.util.UUID

/**
 * The phone's own speech recognition and voice, for the AI call assistant (Android's WebView has neither).
 * JS: Capacitor.nativePromise('Speech', 'listen', { lang })   → { text } ('' when nothing was said); 'partial' events { text } while speaking
 *     Capacitor.nativePromise('Speech', 'say', { text, lang })  → resolves when it has finished speaking
 *     Capacitor.nativePromise('Speech', 'stop')
 */
@CapacitorPlugin(name = "Speech", permissions = [Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO])])
class SpeechPlugin : Plugin() {
    private val main = Handler(Looper.getMainLooper())
    private var rec: SpeechRecognizer? = null
    private var listenCall: PluginCall? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var ttsIniting = false
    private val waitingForTts = mutableListOf<() -> Unit>()
    private val sayCalls = mutableMapOf<String, PluginCall>()

    @PluginMethod
    fun listen(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) { requestPermissionForAlias("microphone", call, "micAnswered"); return }
        startListening(call)
    }

    @PermissionCallback
    private fun micAnswered(call: PluginCall) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) startListening(call) else call.reject("Microphone permission denied", "PERMISSION")
    }

    private fun startListening(call: PluginCall) = main.post {
        if (!SpeechRecognizer.isRecognitionAvailable(context)) { call.reject("Speech recognition isn't available on this phone", "UNAVAILABLE"); return@post }
        finishListening("")
        listenCall = call
        val r = SpeechRecognizer.createSpeechRecognizer(context); rec = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(b: Bundle?) { finishListening(b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: "") }
            override fun onPartialResults(b: Bundle?) {
                val t = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: return
                notifyListeners("partial", JSObject().put("text", t))
            }
            override fun onError(error: Int) { finishListening("") }       // silence, no match, timeout… → nothing said
            override fun onReadyForSpeech(p: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(v: Float) {}
            override fun onBufferReceived(b: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(t: Int, p: Bundle?) {}
        })
        val lang = call.getString("lang") ?: Locale.getDefault().toLanguageTag()
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
        try { r.startListening(i) } catch (e: Exception) { finishListening("") }
    }

    private fun finishListening(text: String) {
        val c = listenCall; listenCall = null
        rec?.let { try { it.destroy() } catch (_: Exception) {} }; rec = null
        c?.resolve(JSObject().put("text", text))
    }

    @PluginMethod
    fun say(call: PluginCall) {
        val text = call.getString("text") ?: ""
        if (text.isBlank()) { call.resolve(); return }
        val lang = call.getString("lang")
        withTts { t ->
            if (t == null) { call.resolve(); return@withTts }
            lang?.let { val loc = Locale.forLanguageTag(it); if (t.isLanguageAvailable(loc) >= TextToSpeech.LANG_AVAILABLE) t.language = loc else t.language = Locale(loc.language) }
            pickVoice(t, call.getString("gender"))
            t.setPitch((call.getFloat("pitch") ?: 1f).coerceIn(.5f, 2f))
            t.setSpeechRate((call.getFloat("rate") ?: 1f).coerceIn(.5f, 2f))
            val id = UUID.randomUUID().toString()
            sayCalls[id] = call
            if (t.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) sayCalls.remove(id)?.resolve()
        }
    }

    /** The assistant's voice: a voice for this language whose name suggests the chosen gender (Google's voice names hint it), offline first. */
    private fun pickVoice(t: TextToSpeech, gender: String?) {
        if (gender != "f" && gender != "m") return
        try {
            val lang = t.voice?.locale?.language ?: t.language?.language ?: return
            val all = t.voices?.filter { it.locale.language == lang && !it.features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) } ?: return
            val male = Regex("(?<!fe)male|-(hid|tpd|iom|tpc|gbd|rjs|gbg)-", RegexOption.IGNORE_CASE)
            val female = Regex("female|#female|-(hia|hic|hif|tpf|sfg|iob|iog|gba|gbc)-", RegexOption.IGNORE_CASE)
            val want = if (gender == "m") male else female
            val best = all.filter { want.containsMatchIn(it.name) }
                .sortedBy { if (it.isNetworkConnectionRequired) 1 else 0 }.firstOrNull()
            if (best != null) t.voice = best
        } catch (_: Exception) {}
    }

    private fun withTts(fn: (TextToSpeech?) -> Unit) = main.post {
        if (ttsReady) { fn(tts); return@post }
        waitingForTts += { fn(if (ttsReady) tts else null) }
        if (ttsIniting) return@post
        ttsIniting = true
        tts = TextToSpeech(context) { status ->
            main.post {
                ttsIniting = false
                ttsReady = status == TextToSpeech.SUCCESS
                if (!ttsReady) { try { tts?.shutdown() } catch (_: Exception) {}; tts = null }
                if (ttsReady) tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String?) {}
                    override fun onDone(id: String?) { main.post { sayCalls.remove(id)?.resolve() } }
                    @Deprecated("old API") override fun onError(id: String?) { main.post { sayCalls.remove(id)?.resolve() } }
                    override fun onStop(id: String?, interrupted: Boolean) { main.post { sayCalls.remove(id)?.resolve() } }
                })
                val w = waitingForTts.toList(); waitingForTts.clear(); w.forEach { it() }
            }
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        main.post {
            try { rec?.cancel() } catch (_: Exception) {}
            finishListening("")
            try { tts?.stop() } catch (_: Exception) {}
            sayCalls.values.forEach { it.resolve() }; sayCalls.clear()
            call.resolve()
        }
    }

    override fun handleOnDestroy() {
        try { rec?.destroy() } catch (_: Exception) {}
        try { tts?.shutdown() } catch (_: Exception) {}
        super.handleOnDestroy()
    }
}
