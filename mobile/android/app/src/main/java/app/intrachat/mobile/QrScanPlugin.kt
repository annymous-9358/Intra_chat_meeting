package app.intrachat.mobile

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning

/**
 * "Link a device": scan the QR code the website shows, with Google's own code scanner (no camera permission needed,
 * the scanner runs in Google Play services).
 * JS: Capacitor.nativePromise('QrScan', 'scan') → { text }   (rejects with code "cancelled" when closed)
 */
@CapacitorPlugin(name = "QrScan")
class QrScanPlugin : Plugin() {
    @PluginMethod
    fun scan(call: PluginCall) {
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).enableAutoZoom().build()
        GmsBarcodeScanning.getClient(activity, options).startScan()
            .addOnSuccessListener { code -> call.resolve(JSObject().put("text", code.rawValue ?: "")) }
            .addOnCanceledListener { call.reject("cancelled", "cancelled") }
            .addOnFailureListener { e -> call.reject(e.message ?: "The scanner isn't available", "failed") }
    }
}
