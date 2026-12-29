package com.prashon.persistentmail.ui

import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.prashon.persistentmail.mail.decodeQr
import java.util.concurrent.Executors

private val Scrim = Color.Black.copy(alpha = 0.5f)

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
    Box(modifier, contentAlignment = Alignment.BottomCenter) {
        AndroidView({ view }, Modifier.fillMaxSize())
        Viewfinder(Modifier.fillMaxSize())
        Text(
            "Point the camera at the code in the web app",
            Modifier
                .padding(24.dp)
                .background(Scrim, MaterialTheme.shapes.medium)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            color = Color.White,
            textAlign = TextAlign.Center,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

/** Only a hint: a code anywhere in the picture is read. */
@Composable
private fun Viewfinder(modifier: Modifier) = Canvas(modifier) {
    val side = size.minDimension * 0.7f
    val corner = CornerRadius(28.dp.toPx())
    val window = Rect(center, side / 2)
    val hole = Path().apply { addRoundRect(RoundRect(window, corner)) }
    clipPath(hole, ClipOp.Difference) { drawRect(Scrim) }
    drawRoundRect(Color.White.copy(alpha = 0.85f), window.topLeft, window.size, corner, Stroke(3.dp.toPx()))
}
