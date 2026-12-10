package com.myday.myday_companion

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

object HealthConnectBridge {

    val REQUIRED_PERMISSIONS: Set<String> = setOf(
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(SleepSessionRecord::class),
        HealthPermission.getReadPermission(ExerciseSessionRecord::class),
        HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class),
        HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class),
        HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND,
    )

    suspend fun getStatus(context: Context): Map<String, Any> {
        val sdkStatus = HealthConnectClient.getSdkStatus(context)
        if (sdkStatus != HealthConnectClient.SDK_AVAILABLE) {
            return mapOf(
                "available" to false,
                "sdk_status" to sdkStatus,
                "granted_all" to false,
                "background_granted" to false,
            )
        }
        val client = HealthConnectClient.getOrCreate(context)
        val granted = client.permissionController.getGrantedPermissions()
        return mapOf(
            "available" to true,
            "sdk_status" to sdkStatus,
            "granted_all" to granted.containsAll(REQUIRED_PERMISSIONS),
            "background_granted" to granted.contains(HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND),
            "granted_count" to granted.size,
            "required_count" to REQUIRED_PERMISSIONS.size,
        )
    }

    suspend fun collectDailySummary(context: Context, localDateStr: String? = null): Map<String, Any?> {
        val sdkStatus = HealthConnectClient.getSdkStatus(context)
        val zone = ZoneId.systemDefault()
        val targetDate = if (localDateStr.isNullOrBlank()) LocalDate.now(zone) else LocalDate.parse(localDateStr)
        val startInstant = targetDate.atStartOfDay(zone).toInstant()
        val endInstant = targetDate.plusDays(1).atStartOfDay(zone).toInstant()

        if (sdkStatus != HealthConnectClient.SDK_AVAILABLE) {
            return mapOf(
                "date" to targetDate.toString(),
                "available" to false,
                "steps_count" to 0,
                "active_calories_burned_kcal" to null,
                "total_calories_burned_kcal" to null,
                "sleep_start" to null,
                "sleep_end" to null,
                "workouts" to emptyList<Map<String, Any>>(),
            )
        }

        val client = HealthConnectClient.getOrCreate(context)
        val filter = TimeRangeFilter.between(startInstant, endInstant)

        // Use aggregate() for Steps to avoid multi-source double-counting
        val stepAgg = client.aggregate(
            AggregateRequest(
                metrics = setOf(StepsRecord.COUNT_TOTAL),
                timeRangeFilter = filter,
            )
        )
        val stepsTotal = (stepAgg[StepsRecord.COUNT_TOTAL] ?: 0L).toInt()

        // Active & Total calories via aggregate()
        val energyAgg = client.aggregate(
            AggregateRequest(
                metrics = setOf(
                    ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL,
                    TotalCaloriesBurnedRecord.ENERGY_TOTAL,
                ),
                timeRangeFilter = filter,
            )
        )
        val activeKcal = energyAgg[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories
        val totalKcal = energyAgg[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.inKilocalories

        // Sleep sessions ending on targetDate
        val sleepStartLookback = startInstant.minusSeconds(14 * 3600)
        val sleepResp = client.readRecords(
            ReadRecordsRequest(
                recordType = SleepSessionRecord::class,
                timeRangeFilter = TimeRangeFilter.between(sleepStartLookback, endInstant),
            )
        )
        val latestSleep = sleepResp.records.maxByOrNull { it.endTime }

        // Exercise sessions on targetDate
        val exResp = client.readRecords(
            ReadRecordsRequest(
                recordType = ExerciseSessionRecord::class,
                timeRangeFilter = filter,
            )
        )
        val workouts = exResp.records.map { rec ->
            mapOf(
                "label" to (rec.title ?: "Exercise Session"),
                "start_time" to formatUtc(rec.startTime),
                "end_time" to formatUtc(rec.endTime),
            )
        }

        val idemKey = UsageStatsBridge.sha256Hex("hc|$targetDate")
        return mapOf(
            "date" to targetDate.toString(),
            "available" to true,
            "steps_count" to stepsTotal,
            "active_calories_burned_kcal" to activeKcal,
            "total_calories_burned_kcal" to totalKcal,
            "coverage_hours" to 24.0,
            "sleep_start" to latestSleep?.let { formatUtc(it.startTime) },
            "sleep_end" to latestSleep?.let { formatUtc(it.endTime) },
            "workouts" to workouts,
            "idempotency_key" to idemKey,
        )
    }

    private fun formatUtc(instant: Instant): String {
        return DateTimeFormatter.ISO_INSTANT.format(instant.atOffset(ZoneOffset.UTC))
    }
}
