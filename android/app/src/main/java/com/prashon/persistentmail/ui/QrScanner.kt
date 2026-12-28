package com.prashon.persistentmail.ui

import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.prashon.persistentmail.mail.decodeQr
import java.util.concurrent.Executors

/** Shows the back camera and reports the first QR code it sees. Frames never leave the phone. */
@Composable
fun QrScanner(modifier: Modifier = Modifier, onUnavailable: () -> Unit, onFound: (String) -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current
    val currentOnFound by rememberUpdatedState(onFound)
    val currentOnUnavailable by rememberUpdatedState(onUnavailable)
    val view = remember { PreviewView(context) }

    DisposableEffect(lifecycle) {
        val main = ContextCompat.getMainExecutor(context)
        val worker = Executors.newSingleThreadExecutor()
        val provider = ProcessCameraProvider.getInstance(context)
        var active = true
        provider.addListener({
            if (!active) return@addListener
            val preview = Preview.Builder().build().apply { surfaceProvider = view.surfaceProvider }
            val analysis = ImageAnalysis.Builder()
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .build()
            analysis.setAnalyzer(worker) { frame ->
                val text = frame.use {
                    val plane = it.planes[0]
                    val bytes = ByteArray(plane.buffer.remaining()).also(plane.buffer::get)
                    // The last row may come without its padding.
                    val luminance = bytes.copyOf(maxOf(bytes.size, plane.rowStride * it.height))
                    decodeQr(luminance, plane.rowStride, it.width, it.height)
                }
                if (text != null) {
                    main.execute {
                        if (active) {
                            active = false
                            currentOnFound(text)
                        }
                    }
                }
            }
            try {
                provider.get().bindToLifecycle(lifecycle, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
            } catch (_: Exception) {
                // No back camera, or it is broken or switched off by a policy.
                active = false
                currentOnUnavailable()
            }
        }, main)
        onDispose {
            active = false
            if (provider.isDone) runCatching { provider.get().unbindAll() }
            worker.shutdown()
        }
    }
    AndroidView({ view }, modifier)
}
