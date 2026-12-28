package com.prashon.persistentmail.mail

import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

data class PairingTarget(val baseUrl: String, val code: String)

private const val EMULATOR_HOST = "10.0.2.2"
private val CODE = Regex("[0-9A-HJKMNP-TV-Z]{16}")

/** Reads `{"v":1,"baseUrl":"…","code":"…"}`, the QR code shown by the web app. */
fun parsePairingQr(raw: String, allowEmulator: Boolean = false): PairingTarget? {
    val json = runCatching { Json.parseToJsonElement(raw) as? JsonObject }.getOrNull() ?: return null
    if ((json["v"] as? JsonPrimitive)?.intOrNull != 1) return null
    val baseUrl = (json["baseUrl"] as? JsonPrimitive)?.contentOrNull ?: return null
    val code = (json["code"] as? JsonPrimitive)?.contentOrNull ?: return null
    return PairingTarget(
        baseUrl = normalizeBaseUrl(baseUrl, allowEmulator) ?: return null,
        code = normalizePairingCode(code) ?: return null,
    )
}

/**
 * Returns the server's origin, or null unless it is a bare https address. The device token goes to
 * this server only. Debug builds also allow plain http to the emulator's host computer.
 */
fun normalizeBaseUrl(raw: String, allowEmulator: Boolean = false): String? {
    val url = raw.trim().toHttpUrlOrNull() ?: return null
    val bare = url.encodedPath == "/" && url.encodedQuery == null && url.encodedFragment == null &&
        url.encodedUsername.isEmpty() && url.encodedPassword.isEmpty()
    val secure = url.isHttps || (allowEmulator && url.host == EMULATOR_HOST)
    return if (bare && secure) url.toString().removeSuffix("/") else null
}

fun normalizePairingCode(raw: String): String? {
    val code = raw.filterNot { it.isWhitespace() || it == '-' }.uppercase()
    return if (CODE.matches(code)) code.chunked(4).joinToString("-") else null
}

/** Finds a QR code in the brightness plane of a camera frame. */
fun decodeQr(luminance: ByteArray, rowStride: Int, width: Int, height: Int): String? {
    val source = PlanarYUVLuminanceSource(luminance, rowStride, height, 0, 0, width, height, false)
    return try {
        QRCodeReader().decode(
            BinaryBitmap(HybridBinarizer(source)),
            mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE)),
        ).text
    } catch (_: ReaderException) {
        null
    }
}
