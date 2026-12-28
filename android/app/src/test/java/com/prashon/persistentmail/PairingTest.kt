package com.prashon.persistentmail

import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import com.prashon.persistentmail.mail.PairingTarget
import com.prashon.persistentmail.mail.decodeQr
import com.prashon.persistentmail.mail.normalizeBaseUrl
import com.prashon.persistentmail.mail.normalizePairingCode
import com.prashon.persistentmail.mail.parsePairingQr
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingTest {
    private val code = "ABCD-EFGH-JKMN-PQRS"
    private fun qr(v: String = "1", url: String = "https://app.example.com", code: String = this.code) =
        """{"v":$v,"baseUrl":"$url","code":"$code"}"""

    @Test
    fun `reads a version 1 code`() {
        assertEquals(PairingTarget("https://app.example.com", code), parsePairingQr(qr()))
    }

    @Test
    fun `rejects other versions and content`() {
        listOf(
            qr(v = "2"),
            qr(v = "null"),
            """{"baseUrl":"https://app.example.com","code":"$code"}""",
            """{"v":1,"code":"$code"}""",
            "https://app.example.com",
            "[]",
            "",
        ).forEach { assertNull(it, parsePairingQr(it)) }
    }

    @Test
    fun `rejects servers that are not plain https origins`() {
        listOf(
            "http://app.example.com",
            "http://10.0.2.2:3000",
            "ftp://app.example.com",
            "javascript:alert(1)",
            "https://user:pass@app.example.com",
            "https://app.example.com/path",
            "https://app.example.com?x=1",
            "app.example.com",
            "",
        ).forEach {
            assertNull(it, normalizeBaseUrl(it))
            assertNull(it, parsePairingQr(qr(url = it)))
        }
    }

    @Test
    fun `cleans up a typed server address`() {
        assertEquals("https://app.example.com", normalizeBaseUrl(" https://APP.example.com/ "))
        assertEquals("https://app.example.com:8443", normalizeBaseUrl("https://app.example.com:8443"))
    }

    @Test
    fun `allows http only for the emulator host and only when asked`() {
        assertEquals("http://10.0.2.2:3000", normalizeBaseUrl("http://10.0.2.2:3000", allowEmulator = true))
        assertNull(normalizeBaseUrl("http://192.168.1.2:3000", allowEmulator = true))
        assertNull(normalizeBaseUrl("http://10.0.2.2.example.com", allowEmulator = true))
    }

    @Test
    fun `accepts a typed code in any case and spacing`() {
        assertEquals(code, normalizePairingCode(" abcd efgh-jkmn pqrs "))
        assertEquals(code, normalizePairingCode("ABCDEFGHJKMNPQRS"))
    }

    @Test
    fun `rejects malformed codes`() {
        // I, L, O, and U are not in the Crockford alphabet.
        listOf("", "ABCD", "$code-T", "IBCD-EFGH-JKMN-PQRS", "LBCD-EFGH-JKMN-PQRS", "OBCD-EFGH-JKMN-PQRS", "UBCD-EFGH-JKMN-PQRS", "ABCD_EFGH_JKMN_PQRS")
            .forEach {
                assertNull(it, normalizePairingCode(it))
                assertNull(it, parsePairingQr(qr(code = it)))
            }
    }

    @Test
    fun `decodes a camera frame with row padding`() {
        val size = 300
        val stride = 320
        val matrix = QRCodeWriter().encode(qr(), BarcodeFormat.QR_CODE, size, size)
        val luminance = ByteArray(stride * size) { i ->
            val x = i % stride
            if (x < size && matrix[x, i / stride]) 0 else -1
        }
        assertEquals(qr(), decodeQr(luminance, stride, size, size))
        assertNull(decodeQr(ByteArray(stride * size) { -1 }, stride, size, size))
    }
}
