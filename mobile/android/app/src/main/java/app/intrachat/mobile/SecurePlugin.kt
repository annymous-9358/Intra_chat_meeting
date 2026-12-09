package app.intrachat.mobile

import android.view.WindowManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Blocks screenshots and screen recording (FLAG_SECURE) while a chat with screenshot blocking, or a view-once photo,
 * is on screen. The app's preview in the recent-apps list is blank too.
 * JS: Capacitor.nativePromise('Secure', 'set', { on: true | false }) → { on }
 */
@CapacitorPlugin(name = "Secure")
class SecurePlugin : Plugin() {
    @PluginMethod
    fun set(call: PluginCall) {
        val on = call.getBoolean("on") ?: false
        activity.runOnUiThread {
            if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            call.resolve(JSObject().put("on", on))
        }
    }
}
