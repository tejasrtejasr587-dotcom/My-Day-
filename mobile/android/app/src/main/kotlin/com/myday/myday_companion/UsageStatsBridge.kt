package com.myday.myday_companion

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Process
import android.provider.Settings
import java.security.MessageDigest
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

data class UsageSessionRecord(
    val packageName: String,
    val appLabel: String,
    val startTimeUtc: String,
    val endTimeUtc: String,
    val durationSec: Long,
    val idempotencyKey: String,
) {
    fun toMap(): Map<String, Any> = mapOf(
        "package_name" to packageName,
        "app_label" to appLabel,
        "start_time" to startTimeUtc,
        "end_time" to endTimeUtc,
        "duration_sec" to durationSec,
        "idempotency_key" to idempotencyKey,
    )
}

object UsageStatsBridge {
    private const val MIN_DURATION_MS = 3_000L
    private const val TRAILING_CURSOR_BUFFER_MS = 5 * 60_000L

    private val LAUNCHER_AND_SYSTEM_NOISE = setOf(
        "com.google.android.apps.nexuslauncher",
        "com.android.launcher",
        "com.android.launcher3",
        "com.sec.android.app.launcher",
        "com.miui.home",
        "com.oneplus.launcher",
        "com.oppo.launcher",
        "com.android.systemui",
        "com.myday.myday_companion",
    )

    fun hasUsageAccess(context: Context): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun openUsageAccessSettings(context: Context) {
        val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun queryForegroundSessions(
        context: Context,
        deviceId: String,
        sinceEpochMs: Long,
        untilEpochMs: Long,
    ): List<UsageSessionRecord> {
        if (!hasUsageAccess(context)) return emptyList()

        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val cursorStart = maxOf(0L, sinceEpochMs - TRAILING_CURSOR_BUFFER_MS)
        val events = usm.queryEvents(cursorStart, untilEpochMs)

        val openStarts = mutableMapOf<String, Long>()
        val sessions = mutableListOf<UsageSessionRecord>()
        val ev = UsageEvents.Event()

        while (events.hasNextEvent()) {
            events.getNextEvent(ev)
            val pkg = ev.packageName ?: continue
            if (isNoisePackage(pkg)) continue

            when (ev.eventType) {
                UsageEvents.Event.MOVE_TO_FOREGROUND,
                UsageEvents.Event.ACTIVITY_RESUMED -> {
                    openStarts.putIfAbsent(pkg, ev.timeStamp)
                }

                UsageEvents.Event.MOVE_TO_BACKGROUND,
                UsageEvents.Event.ACTIVITY_PAUSED -> {
                    val startMs = openStarts.remove(pkg) ?: continue
                    val endMs = ev.timeStamp
                    val durMs = endMs - startMs
                    if (durMs >= MIN_DURATION_MS && endMs >= sinceEpochMs) {
                        val clippedStart = maxOf(startMs, sinceEpochMs)
                        if (endMs - clippedStart >= MIN_DURATION_MS) {
                            sessions.add(buildSession(context, deviceId, pkg, clippedStart, endMs))
                        }
                    }
                }
            }
        }

        // Flush any currently active foreground app up to untilEpochMs
        for ((pkg, startMs) in openStarts) {
            val clippedStart = maxOf(startMs, sinceEpochMs)
            if (untilEpochMs - clippedStart >= MIN_DURATION_MS) {
                sessions.add(buildSession(context, deviceId, pkg, clippedStart, untilEpochMs))
            }
        }

        return sessions.sortedBy { it.startTimeUtc }
    }

    private fun isNoisePackage(packageName: String): Boolean {
        val low = packageName.lowercase()
        return LAUNCHER_AND_SYSTEM_NOISE.contains(low) || low.contains("launcher")
    }

    private fun resolveAppLabel(context: Context, packageName: String): String {
        return try {
            val pm = context.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getApplicationInfo(packageName, PackageManager.ApplicationInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getApplicationInfo(packageName, 0)
            }
            pm.getApplicationLabel(info).toString().ifBlank { packageName }
        } catch (_: Exception) {
            packageName
        }
    }

    private fun buildSession(
        context: Context,
        deviceId: String,
        packageName: String,
        startMs: Long,
        endMs: Long,
    ): UsageSessionRecord {
        val startIso = DateTimeFormatter.ISO_INSTANT.format(Instant.ofEpochMilli(startMs).atOffset(ZoneOffset.UTC))
        val endIso = DateTimeFormatter.ISO_INSTANT.format(Instant.ofEpochMilli(endMs).atOffset(ZoneOffset.UTC))
        val key = sha256Hex("android|$deviceId|$packageName|$startIso")
        return UsageSessionRecord(
            packageName = packageName,
            appLabel = resolveAppLabel(context, packageName),
            startTimeUtc = startIso,
            endTimeUtc = endIso,
            durationSec = (endMs - startMs) / 1000L,
            idempotencyKey = key,
        )
    }

    fun sha256Hex(raw: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(32)
    }
}
