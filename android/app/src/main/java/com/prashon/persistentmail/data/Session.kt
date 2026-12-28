package com.prashon.persistentmail.data

import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

interface CredentialStore {
    val credentials: Flow<Credentials?>

    suspend fun update(transform: (Credentials?) -> Credentials?)
}

class NotPairedException : ApiException(0, "NOT_PAIRED", "This phone is not paired.")

/**
 * Owns the pairing. Work runs for one exact token, so an answer that arrives after the device was
 * unpaired or paired again can neither save old mail nor remove the new pairing.
 */
class Session(
    private val store: CredentialStore,
    private val wipeMail: suspend () -> Unit,
) {
    private val lock = Mutex()

    /** Why the pairing screen is showing, when the user did not ask for it. */
    val notice = MutableStateFlow<String?>(null)

    suspend fun current(): Credentials? = store.credentials.first()

    /** Runs a request. A revoked token wipes this phone before the error is passed on. */
    suspend fun <T> run(block: suspend (Credentials) -> T): T {
        val device = current() ?: throw NotPairedException()
        try {
            return block(device)
        } catch (error: DeviceRevokedException) {
            end(device, error.message)
            throw error
        }
    }

    /** Like [run], one at a time, for work that changes the saved mail to match the server. */
    suspend fun <T> sync(block: suspend (Credentials) -> T): T = run { save(it) { block(it) } }

    suspend fun <T> save(device: Credentials, block: suspend () -> T): T = lock.withLock {
        if (current()?.token != device.token) throw NotPairedException()
        block()
    }

    suspend fun start(device: Credentials) = lock.withLock {
        wipeMail()
        store.update { device }
        notice.value = null
    }

    suspend fun update(device: Credentials, transform: (Credentials) -> Credentials) =
        store.update { if (it?.token == device.token) transform(it) else it }

    suspend fun end(device: Credentials, reason: String?) = withContext(NonCancellable) {
        lock.withLock {
            if (current()?.token == device.token) {
                wipeMail()
                store.update { null }
                notice.value = reason
            }
        }
    }
}
