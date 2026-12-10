import 'package:flutter/material.dart';

import '../models/companion_models.dart';

class HomeTodayTab extends StatelessWidget {
  final SyncConfig syncConfig;
  final List<UsageSession> usageSessions;
  final HealthSummary healthSummary;
  final bool syncing;
  final Future<void> Function() onSyncNow;

  const HomeTodayTab({
    super.key,
    required this.syncConfig,
    required this.usageSessions,
    required this.healthSummary,
    required this.syncing,
    required this.onSyncNow,
  });

  @override
  Widget build(BuildContext context) {
    final Map<String, int> byAppSec = {};
    for (final s in usageSessions) {
      byAppSec[s.appLabel] = (byAppSec[s.appLabel] ?? 0) + s.durationSec;
    }
    final topApps = byAppSec.entries.toList()..sort((a, b) => b.value.compareTo(a.value));

    return RefreshIndicator(
      onRefresh: onSyncNow,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // Sync Status Card
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'LAPTOP LAN SYNC',
                          style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF6E6E73)),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          syncConfig.lastSyncUtc.isEmpty
                              ? 'Ready (${syncConfig.pendingCount} queued)'
                              : 'Synced · ${syncConfig.pendingCount} queued',
                          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          syncConfig.serverUrl,
                          style: const TextStyle(fontSize: 12, color: Color(0xFF6E6E73)),
                        ),
                      ],
                    ),
                  ),
                  FilledButton.icon(
                    onPressed: syncing ? null : onSyncNow,
                    icon: syncing
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : const Icon(Icons.sync, size: 16),
                    label: Text(syncing ? 'Syncing' : 'Sync Now'),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),

          // Health Connect Summary Card
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'HEALTH CONNECT TODAY',
                    style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF6E6E73)),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      _MetricTile(label: 'Steps (Aggregated)', value: '${healthSummary.stepsCount}'),
                      _MetricTile(
                        label: 'Active Burn',
                        value: healthSummary.activeCaloriesKcal != null
                            ? '${healthSummary.activeCaloriesKcal!.round()} kcal'
                            : '—',
                      ),
                      _MetricTile(
                        label: 'Total Burn',
                        value: healthSummary.totalCaloriesKcal != null
                            ? '${healthSummary.totalCaloriesKcal!.round()} kcal'
                            : '—',
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),

          // Top Apps Foreground Card
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'FOREGROUND APPS (${topApps.length})',
                    style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF6E6E73)),
                  ),
                  const SizedBox(height: 10),
                  if (topApps.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 16),
                      child: Text(
                        'No foreground sessions captured yet. Grant Usage Access in Setup.',
                        style: TextStyle(fontSize: 13, color: Color(0xFF86868B)),
                      ),
                    )
                  else
                    ...topApps.take(8).map(
                          (entry) => Padding(
                            padding: const EdgeInsets.symmetric(vertical: 6),
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Expanded(
                                  child: Text(
                                    entry.key,
                                    style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                Text(
                                  '${(entry.value / 60).toStringAsFixed(0)}m',
                                  style: const TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                    color: Color(0xFF0071E3),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _MetricTile extends StatelessWidget {
  final String label;
  final String value;

  const _MetricTile({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(fontSize: 11, color: Color(0xFF6E6E73))),
          const SizedBox(height: 3),
          Text(value, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }
}
