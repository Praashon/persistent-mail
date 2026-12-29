package com.prashon.persistentmail

import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.data.CredentialStore
import com.prashon.persistentmail.data.Credentials
import com.prashon.persistentmail.data.DeviceRevokedException
import com.prashon.persistentmail.data.MailApi
import com.prashon.persistentmail.data.NotPairedException
import com.prashon.persistentmail.data.Session
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private class MemoryStore(value: Credentials?) : CredentialStore {
    override val credentials = MutableStateFlow(value)
    override suspend fun update(transform: (Credentials?) -> Credentials?) {
        credentials.value = transform(credentials.value)
    }
}

class MailApiTest {
    private val server = MockWebServer()
    private val api = MailApi()
    private lateinit var device: Credentials
    private lateinit var store: MemoryStore
    private lateinit var session: Session
    private var wipes = 0

    @Before
    fun start() {
        server.start()
        device = Credentials(server.url("/").toString().trimEnd('/'), "d1", "pm_dev_secret", "o@example.com", "mail.example.com", "Pixel")
        store = MemoryStore(device)
        session = Session(store) { wipes += 1 }
    }

    @After
    fun stop() = server.shutdown()

    private fun answer(status: Int, body: String) = server.enqueue(MockResponse().setResponseCode(status).setBody(body))

    private inline fun <reified T : Throwable> fails(crossinline block: suspend () -> Unit): T =
        assertThrows(T::class.java) { runBlocking { block() } }

    @Test
    fun `pairs without a token and sends exactly the agreed body`() = runBlocking {
        answer(201, """{"deviceId":"d1","token":"pm_dev_x","email":"o@example.com","mailDomain":"mail.example.com","later":1}""")
        val paired = api.pair(device.baseUrl, "ABCD-EFGH-JKMN-PQRS", "Pixel")
        assertEquals("pm_dev_x", paired.token)
        val request = server.takeRequest()
        assertEquals("POST /api/devices/pair", "${request.method} ${request.path}")
        assertNull(request.getHeader("Authorization"))
        assertEquals("""{"code":"ABCD-EFGH-JKMN-PQRS","deviceLabel":"Pixel"}""", request.body.readUtf8())
    }

    @Test
    fun `signs requests and escapes ids in the path`() = runBlocking {
        answer(200, """{"deleted":true}""")
        api.deleteMessage(device, "a/../b", "c?d")
        val request = server.takeRequest()
        assertEquals("/api/inboxes/a%2F..%2Fb/messages/c%3Fd", request.path)
        assertEquals("Bearer pm_dev_secret", request.getHeader("Authorization"))
    }

    @Test
    fun `sends an explicit null to turn push off, and no body for a random address`() = runBlocking {
        answer(200, "{}")
        api.updatePush(device, null, hideDetails = true)
        assertEquals("""{"fcmToken":null,"hideDetails":true}""", server.takeRequest().body.readUtf8())
        answer(201, """{"inbox":${inbox("i1")}}""")
        assertEquals("i1", api.createInbox(device, null).id)
        assertEquals("", server.takeRequest().body.readUtf8())
    }

    @Test
    fun `reads the inbox limit, which older servers may leave out`() = runBlocking {
        answer(200, """{"inboxes":[${inbox("i1")}],"maxInboxesPerAccount":12}""")
        assertEquals(12, api.inboxes(device).maxInboxesPerAccount)
        answer(200, """{"inboxes":[]}""")
        assertEquals(30, api.inboxes(device).maxInboxesPerAccount)
    }

    @Test
    fun `follows every page of messages`() = runBlocking {
        val message = """{"id":"m1","inboxId":"i1","receivedAt":"2026-12-28T10:00:00.000Z"}"""
        answer(200, """{"inbox":${inbox("i1")},"messages":[$message],"nextCursor":"next"}""")
        answer(200, """{"inbox":${inbox("i1")},"messages":[${message.replace("m1", "m2")}],"nextCursor":null}""")
        assertEquals(listOf("m1", "m2"), api.messages(device, "i1").second.map { it.id })
        assertFalse(server.takeRequest().path!!.contains("cursor"))
        assertTrue(server.takeRequest().path!!.contains("cursor=next"))
    }

    @Test
    fun `reports the server's error code and message`() {
        answer(409, """{"error":{"code":"ADDRESS_ALREADY_TAKEN","message":"That address is taken.","retryable":false}}""")
        val error = fails<ApiException> { api.createInbox(device, "shop") }
        assertEquals(Triple(409, "ADDRESS_ALREADY_TAKEN", "That address is taken."), Triple(error.status, error.code, error.message))
    }

    @Test
    fun `copes with answers that are not JSON, redirects, and an unreachable server`() {
        answer(502, "<html>Bad gateway</html>")
        assertEquals(502, fails<ApiException> { api.inboxes(device) }.status)
        answer(200, "<html>Hello</html>")
        assertEquals("UNEXPECTED_ANSWER", fails<ApiException> { api.inboxes(device) }.code)
        // Following one could hand the token to another host.
        server.enqueue(MockResponse().setResponseCode(307).setHeader("Location", "https://elsewhere.example"))
        assertEquals(307, fails<ApiException> { api.inboxes(device) }.status)
        server.shutdown()
        assertEquals("NETWORK_ERROR", fails<ApiException> { api.inboxes(device) }.code)
    }

    @Test
    fun `a 401 wipes the device once and says why`() {
        answer(401, """{"error":{"code":"UNAUTHORIZED","message":"Authentication required."}}""")
        fails<DeviceRevokedException> { session.sync { api.inboxes(it) } }
        assertNull(store.credentials.value)
        assertEquals(1, wipes)
        assertEquals("Device was revoked", session.notice.value)
        fails<NotPairedException> { session.sync { api.inboxes(it) } }
    }

    @Test
    fun `other errors and a refused pairing keep the device`() {
        answer(403, """{"error":{"code":"FORBIDDEN","message":"No."}}""")
        fails<ApiException> { session.sync { api.inboxes(it) } }
        answer(401, "{}")
        assertFalse(fails<ApiException> { api.pair(device.baseUrl, "x", "y") } is DeviceRevokedException)
        assertNotNull(store.credentials.value)
        assertEquals(0, wipes)
    }

    @Test
    fun `a late 401 for an old token leaves a new pairing alone`() = runBlocking {
        val asked = CompletableDeferred<Unit>()
        val answered = CompletableDeferred<Unit>()
        val old = async {
            runCatching {
                session.run<Unit> {
                    asked.complete(Unit)
                    answered.await()
                    throw DeviceRevokedException()
                }
            }
        }
        asked.await()
        session.start(device.copy(token = "pm_dev_new"))
        wipes = 0
        answered.complete(Unit)
        old.await()
        assertEquals("pm_dev_new", store.credentials.value?.token)
        assertEquals(0, wipes)
        assertNull(session.notice.value)
    }

    @Test
    fun `nothing is saved for a device that was removed meanwhile`() = runBlocking {
        val failure = runCatching {
            session.run {
                session.end(it, null)
                yield()
                session.save(it) { error("must not run") }
            }
        }.exceptionOrNull()
        assertTrue(failure is NotPairedException)
    }

    private fun inbox(id: String) =
        """{"id":"$id","localPart":"shop","address":"shop@mail.example.com","createdAt":"2026-12-28T10:00:00.000Z","messageCount":1,"maxMessages":100,"evictionWarning":false}"""
}
