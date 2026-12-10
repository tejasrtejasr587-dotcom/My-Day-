import 'dart:convert';
import 'dart:typed_data';

class UsageSession {
  final String packageName;
  final String appLabel;
  final String startTimeUtc;
  final String endTimeUtc;
  final int durationSec;
  final String idempotencyKey;

  const UsageSession({
    required this.packageName,
    required this.appLabel,
    required this.startTimeUtc,
    required this.endTimeUtc,
    required this.durationSec,
    required this.idempotencyKey,
  });

  factory UsageSession.fromMap(Map<dynamic, dynamic> map) {
    return UsageSession(
      packageName: (map['package_name'] ?? '') as String,
      appLabel: (map['app_label'] ?? map['package_name'] ?? 'App') as String,
      startTimeUtc: (map['start_time'] ?? '') as String,
      endTimeUtc: (map['end_time'] ?? '') as String,
      durationSec: ((map['duration_sec'] ?? 0) as num).toInt(),
      idempotencyKey: (map['idempotency_key'] ?? '') as String,
    );
  }
}

class HealthSummary {
  final String date;
  final bool available;
  final int stepsCount;
  final double? activeCaloriesKcal;
  final double? totalCaloriesKcal;
  final String? sleepStart;
  final String? sleepEnd;

  const HealthSummary({
    required this.date,
    required this.available,
    required this.stepsCount,
    this.activeCaloriesKcal,
    this.totalCaloriesKcal,
    this.sleepStart,
    this.sleepEnd,
  });

  factory HealthSummary.fromMap(Map<dynamic, dynamic> map) {
    return HealthSummary(
      date: (map['date'] ?? '') as String,
      available: (map['available'] ?? false) as bool,
      stepsCount: ((map['steps_count'] ?? 0) as num).toInt(),
      activeCaloriesKcal: (map['active_calories_burned_kcal'] as num?)?.toDouble(),
      totalCaloriesKcal: (map['total_calories_burned_kcal'] as num?)?.toDouble(),
      sleepStart: map['sleep_start'] as String?,
      sleepEnd: map['sleep_end'] as String?,
    );
  }
}

class SyncConfig {
  final String serverUrl;
  final String syncToken;
  final String lastSyncUtc;
  final int pendingCount;

  const SyncConfig({
    required this.serverUrl,
    required this.syncToken,
    required this.lastSyncUtc,
    required this.pendingCount,
  });

  factory SyncConfig.fromMap(Map<dynamic, dynamic> map) {
    return SyncConfig(
      serverUrl: (map['server_url'] ?? 'http://192.168.1.100:8000') as String,
      syncToken: (map['sync_token'] ?? '') as String,
      lastSyncUtc: (map['last_sync_utc'] ?? '') as String,
      pendingCount: ((map['pending_count'] ?? 0) as num).toInt(),
    );
  }
}

const Set<String> launcherNoisePackages = {
  'com.google.android.apps.nexuslauncher',
  'com.android.launcher',
  'com.android.launcher3',
  'com.sec.android.app.launcher',
  'com.miui.home',
  'com.oneplus.launcher',
  'com.android.systemui',
  'com.myday.myday_companion',
};

List<UsageSession> filterNoiseUsageSessions(List<UsageSession> raw) {
  return raw.where((s) {
    final low = s.packageName.toLowerCase();
    if (s.durationSec < 3) return false;
    if (launcherNoisePackages.contains(low) || low.contains('launcher')) {
      return false;
    }
    return true;
  }).toList();
}

/// Pure-Dart deterministic SHA-256 hex digest (first 32 chars) matching Kotlin & Python backend.
String computeIdempotencyKey(String deviceId, String packageName, String startTimeUtc) {
  final bytes = utf8.encode('android|$deviceId|$packageName|$startTimeUtc');
  return _sha256Hex(bytes).substring(0, 32);
}

String _sha256Hex(List<int> input) {
  const k = <int>[
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  final h = <int>[
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];

  int rotr(int x, int n) => ((x & 0xffffffff) >>> n) | ((x << (32 - n)) & 0xffffffff);

  final bitLen = input.length * 8;
  final paddedLen = ((input.length + 9 + 63) ~/ 64) * 64;
  final padded = Uint8List(paddedLen);
  padded.setRange(0, input.length, input);
  padded[input.length] = 0x80;
  final bd = ByteData.sublistView(padded);
  bd.setUint64(paddedLen - 8, bitLen);

  final w = List<int>.filled(64, 0);
  for (int offset = 0; offset < paddedLen; offset += 64) {
    for (int i = 0; i < 16; i++) {
      w[i] = bd.getUint32(offset + i * 4);
    }
    for (int i = 16; i < 64; i++) {
      final s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      final s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & 0xffffffff;
    }
    int a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; i++) {
      final s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      final ch = (e & f) ^ ((~e) & g);
      final temp1 = (hh + s1 + ch + k[i] + w[i]) & 0xffffffff;
      final s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      final maj = (a & b) ^ (a & c) ^ (b & c);
      final temp2 = (s0 + maj) & 0xffffffff;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) & 0xffffffff;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & 0xffffffff;
    }
    h[0] = (h[0] + a) & 0xffffffff;
    h[1] = (h[1] + b) & 0xffffffff;
    h[2] = (h[2] + c) & 0xffffffff;
    h[3] = (h[3] + d) & 0xffffffff;
    h[4] = (h[4] + e) & 0xffffffff;
    h[5] = (h[5] + f) & 0xffffffff;
    h[6] = (h[6] + g) & 0xffffffff;
    h[7] = (h[7] + hh) & 0xffffffff;
  }
  return h.map((v) => v.toRadixString(16).padLeft(8, '0')).join();
}
