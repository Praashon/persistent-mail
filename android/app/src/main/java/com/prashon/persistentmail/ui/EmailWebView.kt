package com.prashon.persistentmail.ui

import android.annotation.SuppressLint
import android.content.Context
import android.view.ViewGroup.LayoutParams
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.prashon.persistentmail.mail.buildEmailDocument
import java.io.ByteArrayInputStream

/** Shows email HTML with scripts, network access, images, and files all turned off. */
@Composable
fun EmailWebView(sanitizedHtml: String, dark: Boolean, modifier: Modifier = Modifier) {
    val document = buildEmailDocument(sanitizedHtml, dark)
    AndroidView(
        factory = ::lockedWebView,
        modifier = modifier,
        update = { view ->
            if (view.tag != document) {
                view.tag = document
                view.loadDataWithBaseURL(null, document, "text/html", "utf-8", null)
            }
        },
        onRelease = WebView::destroy,
    )
}

@SuppressLint("SetJavaScriptEnabled") // It is only ever turned off here.
private fun lockedWebView(context: Context) = WebView(context).apply {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
    setBackgroundColor(android.graphics.Color.TRANSPARENT)
    settings.apply {
        javaScriptEnabled = false
        blockNetworkLoads = true
        loadsImagesAutomatically = false
        allowFileAccess = false
        allowContentAccess = false
        domStorageEnabled = false
        cacheMode = WebSettings.LOAD_NO_CACHE
        setGeolocationEnabled(false)
    }
    webViewClient = LockedClient
}

private object LockedClient : WebViewClient() {
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
        if (request.isForMainFrame && request.url.scheme == "data") {
            null // The document itself.
        } else {
            WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        }

    /** Nothing ever loads here. A link the user taps opens in another app. */
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (request.isForMainFrame && request.hasGesture()) openLink(view.context, request.url.toString())
        return true
    }
}
