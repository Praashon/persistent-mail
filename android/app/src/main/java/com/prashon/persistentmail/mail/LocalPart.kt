package com.prashon.persistentmail.mail

private val RESERVED = setOf("hi", "postmaster", "abuse", "mailer-daemon")
private val ALLOWED = Regex("[a-z0-9._-]+")

fun normalizeLocalPart(raw: String): String = raw.trim().lowercase()

/**
 * Says what is wrong with a chosen name, or returns null. Expects a normalized name. It follows
 * `packages/shared/src/address.ts` to give a hint while typing; the server still decides.
 */
fun localPartProblem(name: String): String? = when {
    !ALLOWED.matches(name) -> "Use only letters, numbers, dots, hyphens, and underscores."
    name.length !in 2..64 -> "Use 2 to 64 characters."
    name.first() in "._-" || name.last() in "._-" -> "Start and end with a letter or number."
    ".." in name -> "Two dots in a row are not allowed."
    name in RESERVED -> "“$name” is reserved."
    else -> null
}

/** The first letter or number of a name, for its avatar. */
fun monogram(name: String): String {
    val first = name.codePoints().filter(Character::isLetterOrDigit).findFirst()
    return if (first.isPresent) String(Character.toChars(Character.toUpperCase(first.asInt))) else "?"
}
