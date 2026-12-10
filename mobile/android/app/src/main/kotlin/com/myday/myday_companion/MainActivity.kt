package com.myday.myday_companion

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.health.connect.client.PermissionController
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

class MainActivity : FlutterFragmentActivity() {
    private val channelName = "com.myday.companion/bridge"
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var healthPermLauncher: ActivityResultLauncher<Set<String>>? = null
    private var pendingPermResult: MethodChannel.Result? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val contract = PermissionController.createRequestPermissionResultContract()
        healthPermLauncher = (this as ComponentActivity).registerForActivityResult(contract) { granted ->
            pendingPermResult?.success(granted.containsAll(HealthConnectBridge.REQUIRED_PERMISSIONS))
            pendingPermResult = null
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MyDaySyncWorker.schedulePeriodicWifiSync(applicationContext)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName)
            .setMethodCallHandler { call, result ->
                val queue = OfflineQueueDb(applicationContext)
                when (call.method) {
                    "hasUsageAccess" -> result.success(UsageStatsBridge.hasUsageAccess(applicationContext))

                    "openUsageAccessSettings" -> {
                        UsageStatsBridge.openUsageAccessSettings(applicationContext)
                        result.success(true)
                    }

                    "queryUsageEvents" -> {
                        val nowMs = System.currentTimeMillis()
                        val sinceMs = (call.argument<Number>("since_ms")?.toLong()) ?: (nowMs - 12 * 3600_000L)
                        val deviceId = queue.getPref("device_id", "android-companion")
                        val sessions = UsageStatsBridge.queryForegroundSessions(applicationContext, deviceId, sinceMs, nowMs)
                        result.success(sessions.map { it.toMap() })
                    }

                    "getHealthConnectStatus" -> {
                        scope.launch {
                            val st = withContext(Dispatchers.IO) { HealthConnectBridge.getStatus(applicationContext) }
                            result.success(st)
                        }
                    }

                    "requestHealthPermissions" -> {
                        val launcher = healthPermLauncher
                        if (launcher == null) {
                            result.success(false)
                        } else {
                            pendingPermResult = result
                            launcher.launch(HealthConnectBridge.REQUIRED_PERMISSIONS)
                        }
                    }

                    "collectHealthSummary" -> {
                        val dateArg = call.argument<String>("date")
                        scope.launch {
                            val summary = withContext(Dispatchers.IO) {
                                HealthConnectBridge.collectDailySummary(applicationContext, dateArg)
                            }
                            result.success(summary)
                        }
                    }

                    "saveSyncConfig" -> {
                        val serverUrl = call.argument<String>("server_url") ?: ""
                        val token = call.argument<String>("sync_token") ?: ""
                        queue.setPref("server_url", serverUrl.trim())
                        queue.setPref("sync_token", token.trim())
                        MyDaySyncWorker.schedulePeriodicWifiSync(applicationContext)
                        result.success(true)
                    }

                    "getSyncConfig" -> {
                        result.success(
                            mapOf(
                                "server_url" to queue.getPref("server_url", "http://192.168.1.100:8000"),
                                "sync_token" to queue.getPref("sync_token", ""),
                                "last_sync_utc" to queue.getPref("last_sync_utc", ""),
                                "pending_count" to queue.pendingCount(),
                            )
                        )
                    }

                    "syncNow" -> {
                        scope.launch {
                            val syncRes = withContext(Dispatchers.IO) {
                                val serverUrl = queue.getPref("server_url", "").trim().trimEnd('/')
                                val token = queue.getPref("sync_token", "").trim()
                                val deviceId = queue.getPref("device_id", "android-companion")
                                val nowMs = System.currentTimeMillis()
                                val sinceMs = queue.getPref("last_usage_cursor_ms", (nowMs - 12 * 3600_000L).toString())
                                    .toLongOrNull() ?: (nowMs - 12 * 3600_000L)

                                val sessions = UsageStatsBridge.queryForegroundSessions(applicationContext, deviceId, sinceMs, nowMs)
                                val hc = HealthConnectBridge.collectDailySummary(applicationContext, null)
                                val payload = JSONObject().apply {
                                    put("device_id", deviceId)
                                    put("usage_events", JSONArray(sessions.map { JSONObject(it.toMap()) }))
                                    put("health_connect", JSONArray(listOf(JSONObject(hc))))
                                }
                                val nowIso = DateTimeFormatter.ISO_INSTANT.format(
                                    Instant.ofEpochMilli(nowMs).atOffset(ZoneOffset.UTC)
                                )
                                queue.enqueueBatch(payload.toString(), nowIso)
                                queue.setPref("last_usage_cursor_ms", nowMs.toString())

                                val ok = if (serverUrl.isNotBlank()) MyDaySyncWorker.flushQueue(queue, serverUrl, token) else false
                                mapOf(
                                    "synced" to ok,
                                    "pending_count" to queue.pendingCount(),
                                    "last_sync_utc" to queue.getPref("last_sync_utc", ""),
                                )
                            }
                            result.success(syncRes)
                        }
                    }

                    else -> result.notImplemented()
                }
            }
    }
}
