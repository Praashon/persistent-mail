package com.prashon.persistentmail.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/**
 * Lets a switch move at once while its choice is saved. Requests never overlap: choices made during a
 * save are combined, and only the last one is sent. Call it from the main thread.
 */
class LatestSave<T : Any>(private val save: suspend (T) -> Unit) {
    /** What to show. Null means the saved value, also after a failure. */
    var choice by mutableStateOf<T?>(null)
        private set
    var saving by mutableStateOf(false)
        private set

    suspend fun set(value: T) {
        choice = value
        if (saving) return
        saving = true
        try {
            // Leaving the screen must not drop a choice that the switch already shows.
            withContext(NonCancellable) {
                var sent: T
                do {
                    sent = choice ?: value
                    save(sent)
                } while (choice != sent)
            }
        } catch (error: Exception) {
            choice = null
            throw error
        } finally {
            saving = false
        }
    }
}
