package com.prashon.persistentmail

import com.prashon.persistentmail.data.Candidates
import com.prashon.persistentmail.data.MessageDetail
import com.prashon.persistentmail.data.OtpCandidate
import com.prashon.persistentmail.mail.buildEmailDocument
import com.prashon.persistentmail.mail.isAllowedLink
import com.prashon.persistentmail.mail.messageToMarkdown
import com.prashon.persistentmail.mail.parseSender
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MailContentTest {
    @Test
    fun `keeps the strict policy ahead of the content and loads nothing external`() {
        for (dark in listOf(false, true)) {
            val doc = buildEmailDocument("<p>Hello</p>", dark)
            val policy =
                """<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';" />"""
            assertTrue(doc.contains(policy))
            assertTrue(doc.indexOf(policy) < doc.indexOf("<style>"))
            assertTrue(doc.contains("""<meta name="referrer" content="no-referrer" />"""))
            assertFalse(Regex("""https?:|url\(|@import|@font-face|<script|<link|<img|src=""", RegexOption.IGNORE_CASE).containsMatchIn(doc))
            assertTrue(doc.contains("<body><p>Hello</p></body>"))
        }
    }

    @Test
    fun `hides active and remote elements`() {
        val hidden = Regex("""([^{}]*)\{\s*display: none !important;""").find(buildEmailDocument("", false))!!.groupValues[1]
        for (tag in listOf("img", "video", "audio", "iframe", "form", "script", "link")) {
            assertTrue(tag, Regex("""\b$tag\b""").containsMatchIn(hidden))
        }
    }

    @Test
    fun `uses the light and dark reading colours`() {
        assertTrue(Regex("""background: #ffffff;\s+color: #242420;""").containsMatchIn(buildEmailDocument("", false)))
        assertTrue(Regex("""background: #0f0e0b;\s+color: #e6e2dc;""").containsMatchIn(buildEmailDocument("", true)))
    }

    @Test
    fun `opens only https and mailto links`() {
        listOf("https://example.com/verify?a=1", "HTTPS://example.com", "mailto:help@example.com")
            .forEach { assertTrue(it, isAllowedLink(it)) }
        listOf(
            "http://example.com", "javascript:alert(1)", "data:text/html,hi", "file:///etc/hosts",
            "intent://scan/#Intent;scheme=zxing;end", "content://x/y", "tel:123", "about:blank",
            " https://example.com", "java\nscript:alert(1)", "https:example.com", "https://", "mailto:", "//example.com", "",
        ).forEach { assertFalse(it, isAllowedLink(it)) }
    }

    @Test
    fun `splits senders like the web app`() {
        assertEquals("Shop" to "shop@example.com", parseSender("\"Shop\" <shop@example.com>", null).run { name to email })
        assertEquals("a@b.co" to "a@b.co", parseSender("a@b.co", null).run { name to email })
        assertEquals("env@b.co" to "env@b.co", parseSender(null, "env@b.co").run { name to email })
        assertEquals("Unknown sender" to null, parseSender(null, null).run { name to email })
        // A fake address in the name must not win, and direction marks must not survive.
        assertEquals("bank@real.com" to "x@evil.co", parseSender("bank@real.com\u202E <x@evil.co>", null).run { name to email })
    }

    @Test
    fun `exports one message without letting headers break the layout`() {
        val text = messageToMarkdown(
            MessageDetail(
                id = "m", inboxId = "i", receivedAt = "2026-12-28T10:00:00.000Z",
                sender = "Shop", subject = "Hi\n# Fake heading", textBody = "Body",
                extractedCandidates = Candidates(otps = listOf(OtpCandidate("123456", "high", "code"))),
            ),
        )
        assertTrue(text.startsWith("# Hi # Fake heading\n"))
        assertTrue(text.contains("123456") && text.contains("heuristic"))
        assertTrue(text.endsWith("Body\n"))
    }
}
