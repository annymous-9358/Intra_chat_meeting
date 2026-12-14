package app.intrachat.mobile

import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * "Continue with Google" in the app: Android's own Google account picker (Credential Manager). Google sign-in pages
 * don't open inside an app's web view, so the app asks Android for a Google ID token and the server checks it.
 * JS: Capacitor.nativePromise('GoogleSignIn', 'signIn', { clientId }) → { idToken, email }
 *     (rejects with code "cancelled" when the person closes the picker)
 */
@CapacitorPlugin(name = "GoogleSignIn")
class GoogleSignInPlugin : Plugin() {
    @PluginMethod
    fun signIn(call: PluginCall) {
        val clientId = call.getString("clientId")
        if (clientId.isNullOrBlank()) return call.reject("Google sign-in isn't set up", "setup")
        val request = GetCredentialRequest.Builder()
            .addCredentialOption(GetSignInWithGoogleOption.Builder(clientId).build())
            .build()
        val manager = CredentialManager.create(context)
        CoroutineScope(Dispatchers.Main).launch {
            try {
                val cred = manager.getCredential(activity, request).credential
                if (cred is CustomCredential && cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                    val g = GoogleIdTokenCredential.createFrom(cred.data)
                    call.resolve(JSObject().put("idToken", g.idToken).put("email", g.id))
                } else call.reject("Google didn't return an account", "failed")
            } catch (e: GetCredentialCancellationException) {
                call.reject("cancelled", "cancelled")
            } catch (e: NoCredentialException) {
                call.reject("No Google account on this phone — add one in Settings → Accounts", "none")
            } catch (e: Exception) {
                call.reject(e.message ?: "Google sign-in failed", "failed")
            }
        }
    }
}
