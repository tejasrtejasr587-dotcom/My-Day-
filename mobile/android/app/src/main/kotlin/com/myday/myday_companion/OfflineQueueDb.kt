package com.myday.myday_companion

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

data class QueuedBatch(
    val id: Long,
    val payloadJson: String,
    val createdAtUtc: String,
    val retryCount: Int,
)

class OfflineQueueDb(context: Context) : SQLiteOpenHelper(context, "myday_queue.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS pending_batches (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                retry_count INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS sync_prefs (
                k TEXT PRIMARY KEY,
                v TEXT NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}

    fun enqueueBatch(payloadJson: String, createdAtUtc: String): Long {
        val cv = ContentValues().apply {
            put("payload_json", payloadJson)
            put("created_at", createdAtUtc)
            put("retry_count", 0)
        }
        return writableDatabase.insert("pending_batches", null, cv)
    }

    fun listPending(limit: Int = 25): List<QueuedBatch> {
        val out = mutableListOf<QueuedBatch>()
        val cursor = readableDatabase.rawQuery(
            "SELECT id, payload_json, created_at, retry_count FROM pending_batches ORDER BY id ASC LIMIT ?",
            arrayOf(limit.toString()),
        )
        cursor.use {
            while (it.moveToNext()) {
                out.add(
                    QueuedBatch(
                        id = it.getLong(0),
                        payloadJson = it.getString(1),
                        createdAtUtc = it.getString(2),
                        retryCount = it.getInt(3),
                    )
                )
            }
        }
        return out
    }

    fun deleteBatch(id: Long) {
        writableDatabase.delete("pending_batches", "id = ?", arrayOf(id.toString()))
    }

    fun incrementRetry(id: Long) {
        writableDatabase.execSQL(
            "UPDATE pending_batches SET retry_count = retry_count + 1 WHERE id = ?",
            arrayOf(id),
        )
    }

    fun pendingCount(): Int {
        val c = readableDatabase.rawQuery("SELECT COUNT(*) FROM pending_batches", null)
        c.use {
            return if (it.moveToFirst()) it.getInt(0) else 0
        }
    }

    fun setPref(key: String, value: String) {
        val cv = ContentValues().apply {
            put("k", key)
            put("v", value)
        }
        writableDatabase.insertWithOnConflict("sync_prefs", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getPref(key: String, defaultValue: String = ""): String {
        val c = readableDatabase.rawQuery("SELECT v FROM sync_prefs WHERE k = ?", arrayOf(key))
        c.use {
            return if (it.moveToFirst()) it.getString(0) else defaultValue
        }
    }
}
