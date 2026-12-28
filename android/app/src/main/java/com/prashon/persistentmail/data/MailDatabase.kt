package com.prashon.persistentmail.data

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.Transaction
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "inboxes")
data class InboxEntity(
    @PrimaryKey val id: String,
    val localPart: String,
    val address: String,
    val createdAt: String,
    val messageCount: Int,
    val maxMessages: Int,
    val evictionWarning: Boolean,
)

@Entity(
    tableName = "messages",
    foreignKeys = [
        ForeignKey(
            entity = InboxEntity::class,
            parentColumns = ["id"],
            childColumns = ["inboxId"],
            onDelete = ForeignKey.CASCADE,
        ),
    ],
    indices = [Index("inboxId", "receivedAt")],
)
data class MessageEntity(
    @PrimaryKey val id: String,
    val inboxId: String,
    /** ISO 8601 in UTC with a fixed width, so text order is time order. */
    val receivedAt: String,
    val envelopeFrom: String?,
    val sender: String?,
    val subject: String?,
    val attachmentCount: Int,
    val otpCount: Int,
    val linkCount: Int,
    /** The whole [MessageDetail] as JSON once the message was opened. Messages never change. */
    val detailJson: String?,
)

/** A list row. It leaves out `detailJson`, so syncing the list never erases a saved message. */
data class MessageRow(
    val id: String,
    val inboxId: String,
    val receivedAt: String,
    val envelopeFrom: String?,
    val sender: String?,
    val subject: String?,
    val attachmentCount: Int,
    val otpCount: Int,
    val linkCount: Int,
)

@Dao
abstract class MailDao {
    @Query("SELECT * FROM inboxes ORDER BY createdAt DESC, id DESC")
    abstract fun inboxes(): Flow<List<InboxEntity>>

    @Query("SELECT * FROM inboxes WHERE id = :id")
    abstract fun inbox(id: String): Flow<InboxEntity?>

    @Query(
        """
        SELECT id, inboxId, receivedAt, envelopeFrom, sender, subject, attachmentCount, otpCount, linkCount
        FROM messages WHERE inboxId = :inboxId ORDER BY receivedAt DESC, id DESC
        """,
    )
    abstract fun messages(inboxId: String): Flow<List<MessageRow>>

    @Query("SELECT id FROM messages WHERE inboxId = :inboxId")
    abstract suspend fun messageIds(inboxId: String): List<String>

    @Query("SELECT * FROM messages WHERE id = :id AND inboxId = :inboxId")
    abstract suspend fun message(inboxId: String, id: String): MessageEntity?

    @Query("UPDATE messages SET detailJson = :detailJson WHERE id = :id")
    abstract suspend fun saveDetail(id: String, detailJson: String)

    @Upsert
    abstract suspend fun saveInboxes(inboxes: List<InboxEntity>)

    @Upsert(entity = MessageEntity::class)
    protected abstract suspend fun saveMessages(messages: List<MessageRow>)

    @Query("DELETE FROM inboxes WHERE id NOT IN (:ids)")
    protected abstract suspend fun keepInboxes(ids: List<String>)

    @Query("DELETE FROM messages WHERE inboxId = :inboxId AND id NOT IN (:ids)")
    protected abstract suspend fun keepMessages(inboxId: String, ids: List<String>)

    @Query("DELETE FROM inboxes WHERE id = :id")
    abstract suspend fun deleteInbox(id: String)

    // The server warns from 90% of the limit. SQLite reads the old count on the right-hand side.
    @Query(
        """
        UPDATE inboxes
        SET messageCount = MAX(0, messageCount - 1),
            evictionWarning = (messageCount - 1) * 10 >= maxMessages * 9
        WHERE id = :inboxId
        """,
    )
    protected abstract suspend fun countDeletion(inboxId: String)

    @Query("DELETE FROM messages WHERE id = :id")
    protected abstract suspend fun removeMessage(id: String): Int

    /** Makes the saved inboxes match the server's list. */
    @Transaction
    open suspend fun replaceInboxes(inboxes: List<InboxEntity>) {
        saveInboxes(inboxes)
        keepInboxes(inboxes.map { it.id })
    }

    /** Makes one inbox match the server. Returns how many messages were not saved before. */
    @Transaction
    open suspend fun replaceMessages(inbox: InboxEntity, messages: List<MessageRow>): Int {
        val known = messageIds(inbox.id).toSet()
        saveInboxes(listOf(inbox))
        saveMessages(messages)
        keepMessages(inbox.id, messages.map { it.id })
        return messages.count { it.id !in known }
    }

    @Transaction
    open suspend fun deleteMessage(inboxId: String, id: String) {
        if (removeMessage(id) > 0) countDeletion(inboxId)
    }
}

@Database(entities = [InboxEntity::class, MessageEntity::class], version = 1, exportSchema = false)
abstract class MailDatabase : RoomDatabase() {
    abstract fun mail(): MailDao
}
