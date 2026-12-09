package app.intrachat.mobile

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.provider.MediaStore
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File

/**
 * "HD": take the photo / video with the phone's own camera app (its Night mode, Portrait, beauty, HDR, best lenses),
 * then hand the file back to the app's preview (caption, view once, send).
 * JS: Capacitor.nativePromise('PhoneCamera', 'capture', { video, front }) → { path, mime, size } or { cancelled: true }
 *     (the file is in the app's cache; read it with Capacitor.convertFileSrc(path))
 */
@CapacitorPlugin(name = "PhoneCamera", permissions = [Permission(alias = "camera", strings = [Manifest.permission.CAMERA])])
class PhoneCameraPlugin : Plugin() {
    private var outFile: File? = null
    private var wantVideo = false

    @PluginMethod
    fun capture(call: PluginCall) {
        // an app that lists the CAMERA permission must hold it before it may ask another app to take a picture
        if (getPermissionState("camera") != PermissionState.GRANTED) { requestPermissionForAlias("camera", call, "cameraAnswered"); return }
        launch(call)
    }

    @PermissionCallback
    private fun cameraAnswered(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED) launch(call) else call.reject("Camera permission denied", "PERMISSION")
    }

    private fun launch(call: PluginCall) {
        wantVideo = call.getBoolean("video") ?: false
        val dir = File(context.cacheDir, "camera").apply { mkdirs() }
        dir.listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() > 24 * 3600_000L) it.delete() }   // yesterday's leftovers
        val f = File(dir, "cap-${System.currentTimeMillis()}." + if (wantVideo) "mp4" else "jpg")
        outFile = f
        val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", f)
        val intent = Intent(if (wantVideo) MediaStore.ACTION_VIDEO_CAPTURE else MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, uri)
            clipData = ClipData.newRawUri("", uri)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            if (wantVideo) { putExtra(MediaStore.EXTRA_DURATION_LIMIT, 60); putExtra(MediaStore.EXTRA_VIDEO_QUALITY, 1) }
            if (call.getBoolean("front") == true) {       // a hint: most camera apps open on the selfie camera with these
                putExtra("android.intent.extras.CAMERA_FACING", 1)
                putExtra("android.intent.extras.LENS_FACING_FRONT", 1)
                putExtra("android.intent.extra.USE_FRONT_CAMERA", true)
            }
        }
        try { startActivityForResult(call, intent, "captured") }
        catch (e: Exception) { f.delete(); call.reject("No camera app found", "NO_CAMERA_APP") }
    }

    @ActivityCallback
    private fun captured(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val f = outFile
        if (result.resultCode != Activity.RESULT_OK || f == null) { f?.delete(); call.resolve(JSObject().put("cancelled", true)); return }
        // some camera apps ignore the file they were given for videos and return their own: copy it over
        if ((!f.exists() || f.length() == 0L) && result.data?.data != null) {
            try { context.contentResolver.openInputStream(result.data!!.data!!)?.use { input -> f.outputStream().use { input.copyTo(it) } } } catch (_: Exception) { }
        }
        if (!f.exists() || f.length() == 0L) { f.delete(); call.resolve(JSObject().put("cancelled", true)); return }
        call.resolve(JSObject().put("path", f.absolutePath).put("mime", if (wantVideo) "video/mp4" else "image/jpeg").put("size", f.length()))
    }
}
