package com.prashon.persistentmail.mail

private val ALLOWED_LINK = Regex("(https://[^/?#]|mailto:[^?])[\\x21-\\uFFFF]*", RegexOption.IGNORE_CASE)

/** Everything else, including `intent:` and `javascript:`, is never opened. */
fun isAllowedLink(url: String): Boolean = ALLOWED_LINK.matches(url)
