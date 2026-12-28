package com.prashon.persistentmail.mail

data class Sender(val name: String, val email: String?)

// Control characters plus the bidi marks that can visually reverse a name or address.
private val UNSAFE = Regex("[\\u0000-\\u001f\\u007f\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]")
private val EMAIL = Regex("[^\\s<>\"@]+@[^\\s<>\"@]+")

fun cleanText(value: String?): String =
    value.orEmpty().replace(Regex("\\s+"), " ").replace(UNSAFE, "").trim()

/** Splits a From value for display, like `sender-utils.ts`. It never proves who sent a message. */
fun parseSender(sender: String?, envelopeFrom: String?): Sender {
    val raw = cleanText(sender).ifEmpty { cleanText(envelopeFrom) }
    var name = raw
    var email = raw.takeIf(EMAIL::matches)
    // The last <…> counts: a display name may contain a fake address of its own.
    val open = raw.lastIndexOf('<')
    if (open != -1 && raw.endsWith(">")) {
        val address = raw.substring(open + 1, raw.length - 1).trim()
        if (address.isEmpty() || EMAIL.matches(address)) {
            name = raw.substring(0, open).trim()
            email = address.ifEmpty { null }
        }
    }
    while (name.length >= 2 && name.first() in "\"'" && name.last() == name.first()) {
        name = name.substring(1, name.length - 1).trim()
    }
    name = name.replace(Regex("""\\(["\\])"""), "$1")
    return Sender(name.ifEmpty { email ?: "Unknown sender" }, email)
}
