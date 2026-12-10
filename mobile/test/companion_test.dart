import 'package:flutter_test/flutter_test.dart';
import 'package:myday_companion/main.dart';
import 'package:myday_companion/models/companion_models.dart';

void main() {
  test('computeIdempotencyKey is deterministic and 32 hex chars', () {
    final k1 = computeIdempotencyKey('pixel-9', 'com.google.android.youtube', '2026-12-10T10:00:00Z');
    final k2 = computeIdempotencyKey('pixel-9', 'com.google.android.youtube', '2026-12-10T10:00:00Z');
    final k3 = computeIdempotencyKey('pixel-9', 'md.obsidian', '2026-12-10T10:00:00Z');

    expect(k1.length, 32);
    expect(k1, equals(k2));
    expect(k1, isNot(equals(k3)));
  });

  test('filterNoiseUsageSessions drops <3s events and launcher packages', () {
    const raw = [
      UsageSession(
        packageName: 'com.google.android.apps.nexuslauncher',
        appLabel: 'Pixel Launcher',
        startTimeUtc: '2026-12-10T10:00:00Z',
        endTimeUtc: '2026-12-10T10:01:00Z',
        durationSec: 60,
        idempotencyKey: 'a',
      ),
      UsageSession(
        packageName: 'com.whatsapp',
        appLabel: 'WhatsApp',
        startTimeUtc: '2026-12-10T10:02:00Z',
        endTimeUtc: '2026-12-10T10:02:02Z',
        durationSec: 2,
        idempotencyKey: 'b',
      ),
      UsageSession(
        packageName: 'md.obsidian',
        appLabel: 'Obsidian',
        startTimeUtc: '2026-12-10T10:03:00Z',
        endTimeUtc: '2026-12-10T10:13:00Z',
        durationSec: 600,
        idempotencyKey: 'c',
      ),
    ];

    final filtered = filterNoiseUsageSessions(raw);
    expect(filtered.length, 1);
    expect(filtered.first.packageName, 'md.obsidian');
  });

  testWidgets('MyDayCompanionApp renders 3 light-mode navigation tabs', (tester) async {
    await tester.pumpWidget(const MyDayCompanionApp());
    await tester.pumpAndSettle();

    expect(find.text('My-Day Companion'), findsOneWidget);
    expect(find.text('LAPTOP LAN SYNC'), findsOneWidget);

    await tester.tap(find.text('Quick-Log'));
    await tester.pumpAndSettle();
    expect(find.text('5-SECOND QUICK-LOG'), findsOneWidget);

    await tester.tap(find.text('Setup'));
    await tester.pumpAndSettle();
    expect(find.text('PERMISSIONS CHECKLIST'), findsOneWidget);
  });
}
