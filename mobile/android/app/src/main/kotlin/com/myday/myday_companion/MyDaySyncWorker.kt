package com.myday.myday_companion

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

class MyDaySyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val queue = OfflineQueueDb(applicationContext)
        val serverUrl = queue.getPref("server_url", "").trim().trimEnd('/')
        if (serverUrl.isBlank()) return Result.success()

        val token = queue.getPref("sync_token", "").trim()
        val deviceId = queue.getPref("device_id", "android-companion")
        val nowMs = System.currentTimeMillis()
        val lastCursorMs = queue.getPref("last_usage_cursor_ms", (nowMs - 6 * 3600_000L).toString()).toLongOrNull()
            ?: (nowMs - 6 * 3600_000L)

        // Collect fresh UsageStats + Health Connect batch into SQLite queue
        val sessions = UsageStatsBridge.queryForegroundSessions(applicationContext, deviceId, lastCursorMs, nowMs)
        val hc = HealthConnectBridge.collectDailySummary(applicationContext, null)

        val payload = JSONObject().apply {
            put("device_id", deviceId)
            put("usage_events", JSONArray(sessions.map { JSONObject(it.toMap()) }))
            put("health_connect", JSONArray(listOf(JSONObject(hc))))
        }
        val nowIso = DateTimeFormatter.ISO_INSTANT.format(Instant.ofEpochMilli(nowMs).atOffset(ZoneOffset.UTC))
        queue.enqueueBatch(payload.toString(), nowIso)
        queue.setPref("last_usage_cursor_ms", nowMs.toString())

        val flushed = flushQueue(queue, serverUrl, token)
        return if (flushed) Result.success() else Result.retry()
    }

    companion object {
        private const val WORK_NAME = "myday_wifi_periodic_sync"

        fun schedulePeriodicWifiSync(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.UNMETERED)
                .build()
            val req = PeriodicWorkRequestBuilder<MyDaySyncWorker>(30, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                req,
            )
        }

        fun flushQueue(queue: OfflineQueueDb, serverUrl: String, token: String): Boolean {
            val pending = queue.listPending(25)
            for (batch in pending) {
                val ok = postJson("$serverUrl/api/v1/ingest/mobile", batch.payloadJson, token)
                if (ok) {
                    queue.deleteBatch(batch.id)
                    queue.setPref(
                        "last_sync_utc",
                        DateTimeFormatter.ISO_INSTANT.format(Instant.now().atOffset(ZoneOffset.UTC)),
                    )
                } else {
                    queue.incrementRetry(batch.id)
                    return false
                }
            }
            return true
        }

        private fun postJson(endpoint: String, jsonBody: String, token: String): Boolean {
            return try {
                val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 5000
                    readTimeout = 8000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    if (token.isNotBlank()) {
                        setRequestProperty("X-MyDay-Token", token)
                    }
                }
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(jsonBody) }
                val code = conn.responseCode
                conn.disconnect()
                code in 200..299
            } catch (_: Exception) {
                false
            }
        }
    }
}
