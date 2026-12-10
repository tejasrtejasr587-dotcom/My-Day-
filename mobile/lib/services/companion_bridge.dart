import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';

import '../models/companion_models.dart';

class CompanionBridge {
  static const MethodChannel _channel = MethodChannel('com.myday.companion/bridge');

  Future<bool> hasUsageAccess() async {
    try {
      return await _channel.invokeMethod<bool>('hasUsageAccess') ?? false;
    } catch (_) {
      return false;
    }
  }

  Future<void> openUsageAccessSettings() async {
    try {
      await _channel.invokeMethod<bool>('openUsageAccessSettings');
    } catch (_) {}
  }

  Future<List<UsageSession>> queryUsageEvents({int lookbackHours = 12}) async {
    try {
      final sinceMs = DateTime.now().subtract(Duration(hours: lookbackHours)).millisecondsSinceEpoch;
      final raw = await _channel.invokeMethod<List<dynamic>>('queryUsageEvents', {'since_ms': sinceMs});
      if (raw == null) return const [];
      return filterNoiseUsageSessions(
        raw.map((e) => UsageSession.fromMap(e as Map<dynamic, dynamic>)).toList(),
      );
    } catch (_) {
      return const [];
    }
  }

  Future<Map<String, dynamic>> getHealthConnectStatus() async {
    try {
      final raw = await _channel.invokeMethod<Map<dynamic, dynamic>>('getHealthConnectStatus');
      return raw?.map((k, v) => MapEntry(k.toString(), v)) ??
          {'available': false, 'granted_all': false, 'background_granted': false};
    } catch (_) {
      return {'available': false, 'granted_all': false, 'background_granted': false};
    }
  }

  Future<bool> requestHealthPermissions() async {
    try {
      return await _channel.invokeMethod<bool>('requestHealthPermissions') ?? false;
    } catch (_) {
      return false;
    }
  }

  Future<HealthSummary> collectHealthSummary() async {
    try {
      final raw = await _channel.invokeMethod<Map<dynamic, dynamic>>('collectHealthSummary');
      if (raw != null) return HealthSummary.fromMap(raw);
    } catch (_) {}
    return const HealthSummary(
      date: '',
      available: false,
      stepsCount: 0,
    );
  }

  Future<SyncConfig> getSyncConfig() async {
    try {
      final raw = await _channel.invokeMethod<Map<dynamic, dynamic>>('getSyncConfig');
      if (raw != null) return SyncConfig.fromMap(raw);
    } catch (_) {}
    return const SyncConfig(
      serverUrl: 'http://192.168.1.100:8000',
      syncToken: '',
      lastSyncUtc: '',
      pendingCount: 0,
    );
  }

  Future<void> saveSyncConfig(String serverUrl, String syncToken) async {
    try {
      await _channel.invokeMethod<bool>('saveSyncConfig', {
        'server_url': serverUrl.trim(),
        'sync_token': syncToken.trim(),
      });
    } catch (_) {}
  }

  Future<Map<String, dynamic>> syncNow() async {
    try {
      final raw = await _channel.invokeMethod<Map<dynamic, dynamic>>('syncNow');
      return raw?.map((k, v) => MapEntry(k.toString(), v)) ??
          {'synced': false, 'pending_count': 0, 'last_sync_utc': ''};
    } catch (_) {
      return {'synced': false, 'pending_count': 0, 'last_sync_utc': ''};
    }
  }

  Future<(bool, String)> testConnection(String serverUrl, String syncToken) async {
    final clean = serverUrl.trim().replaceAll(RegExp(r'/+$'), '');
    if (clean.isEmpty) return (false, 'Enter Laptop LAN URL first');
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 4);
    try {
      final req = await client.getUrl(Uri.parse('$clean/api/v1/health/ping'));
      if (syncToken.trim().isNotEmpty) {
        req.headers.set('X-MyDay-Token', syncToken.trim());
      }
      final resp = await req.close();
      final body = await resp.transform(utf8.decoder).join();
      if (resp.statusCode >= 200 && resp.statusCode < 300) {
        return (true, 'Connected ($body)');
      }
      return (false, 'HTTP ${resp.statusCode}');
    } catch (e) {
      return (false, 'Unreachable: $e');
    } finally {
      client.close(force: true);
    }
  }

  Future<(bool, String)> sendQuickLog(String serverUrl, String syncToken, String text) async {
    final clean = serverUrl.trim().replaceAll(RegExp(r'/+$'), '');
    if (clean.isEmpty) return (false, 'Configure Laptop LAN URL in Setup tab.');
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.postUrl(Uri.parse('$clean/api/v1/quick-log'));
      req.headers.contentType = ContentType.json;
      if (syncToken.trim().isNotEmpty) {
        req.headers.set('X-MyDay-Token', syncToken.trim());
      }
      req.write(jsonEncode({'text': text}));
      final resp = await req.close();
      final body = await resp.transform(utf8.decoder).join();
      if (resp.statusCode >= 200 && resp.statusCode < 300) {
        final decoded = jsonDecode(body) as Map<String, dynamic>;
        return (true, (decoded['summary_message'] ?? 'Logged') as String);
      }
      return (false, 'HTTP ${resp.statusCode}: $body');
    } catch (e) {
      return (false, 'Offline or unreachable: $e');
    } finally {
      client.close(force: true);
    }
  }
}
