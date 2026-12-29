package com.prashon.persistentmail

import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.ui.LatestSave
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class LatestSaveTest {
    private val sent = mutableListOf<String>()
    private var answer = CompletableDeferred<Unit>()
    private val setting = LatestSave<String> {
        sent += it
        answer.await()
    }

    @Test
    fun `shows a choice before it is saved and sends only the last of several`() = runTest {
        launch { setting.set("on") }
        runCurrent()
        assertEquals("on", setting.choice)
        assertTrue(setting.saving)
        launch { setting.set("off") }
        launch { setting.set("on, hidden") }
        runCurrent()
        assertEquals("on, hidden", setting.choice)
        assertEquals(listOf("on"), sent)
        answer.complete(Unit)
        runCurrent()
        assertEquals(listOf("on", "on, hidden"), sent)
        assertEquals("on, hidden", setting.choice)
        assertFalse(setting.saving)
    }

    @Test
    fun `goes back to the saved value after a failure and can be used again`() = runTest {
        answer.completeExceptionally(ApiException(0, "NETWORK_ERROR", "Offline"))
        assertEquals("Offline", runCatching { setting.set("on") }.exceptionOrNull()?.message)
        assertNull(setting.choice)
        assertFalse(setting.saving)
        answer = CompletableDeferred(Unit)
        setting.set("on")
        assertEquals("on", setting.choice)
    }

    @Test
    fun `finishes after the screen is left`() = runTest {
        val screen = launch { setting.set("on") }
        runCurrent()
        launch { setting.set("off") }
        runCurrent()
        screen.cancel()
        answer.complete(Unit)
        runCurrent()
        assertEquals(listOf("on", "off"), sent)
    }
}
