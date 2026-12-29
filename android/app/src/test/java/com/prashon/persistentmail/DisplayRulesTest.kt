package com.prashon.persistentmail

import com.prashon.persistentmail.data.ThemePreference
import com.prashon.persistentmail.data.ThemeSerializer
import com.prashon.persistentmail.mail.localPartProblem
import com.prashon.persistentmail.mail.monogram
import com.prashon.persistentmail.mail.normalizeLocalPart
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class DisplayRulesTest {
    @Test
    fun `accepts the same address names as the server`() {
        listOf("ab", "netflix", "a.b-c_d", "2fa", "a--b", "a".repeat(64)).forEach { assertNull(it, localPartProblem(it)) }
        listOf(
            "", "a", ".ab", "ab.", "-ab", "ab_", "a..b", "a b", "a+b", "a@b", "é1", "a".repeat(65),
            "hi", "postmaster", "abuse", "mailer-daemon",
        ).forEach { assertNotNull(it, localPartProblem(it)) }
        assertEquals("netflix", normalizeLocalPart("  NetFlix "))
    }

    @Test
    fun `picks the first letter or number for an avatar`() {
        assertEquals("S", monogram("\"shop"))
        assertEquals("4", monogram("_4chan"))
        assertEquals("É", monogram("école"))
        assertEquals("𐐀", monogram("𐐨x"))
        assertEquals("?", monogram("… 🎉"))
    }

    @Test
    fun `keeps the theme and falls back to the system one`() = runTest {
        for (theme in ThemePreference.entries) {
            val saved = ByteArrayOutputStream().also { ThemeSerializer.writeTo(theme, it) }.toByteArray()
            assertEquals(theme, ThemeSerializer.readFrom(saved.inputStream()))
        }
        assertEquals(ThemePreference.SYSTEM, ThemeSerializer.readFrom("SEPIA".byteInputStream()))
        assertEquals(ThemePreference.SYSTEM, ThemeSerializer.readFrom(ByteArray(0).inputStream()))
    }
}
