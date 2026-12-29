package com.prashon.persistentmail.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.core.DataStoreFactory
import androidx.datastore.core.Serializer
import androidx.datastore.dataStoreFile
import java.io.InputStream
import java.io.OutputStream

enum class ThemePreference(val label: String) {
    SYSTEM("System"),
    LIGHT("Light"),
    DARK("Dark"),
}

/** Kept in the app's files folder, which every backup rule excludes. */
fun themeStore(context: Context): DataStore<ThemePreference> =
    DataStoreFactory.create(ThemeSerializer) { context.dataStoreFile("theme") }

object ThemeSerializer : Serializer<ThemePreference> {
    override val defaultValue = ThemePreference.SYSTEM

    override suspend fun readFrom(input: InputStream): ThemePreference {
        val name = input.readBytes().decodeToString()
        return ThemePreference.entries.find { it.name == name } ?: defaultValue
    }

    override suspend fun writeTo(t: ThemePreference, output: OutputStream) = output.write(t.name.toByteArray())
}
