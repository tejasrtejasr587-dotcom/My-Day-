import 'package:flutter/material.dart';

import 'models/companion_models.dart';
import 'screens/home_today_tab.dart';
import 'screens/quick_log_tab.dart';
import 'screens/setup_tab.dart';
import 'services/companion_bridge.dart';

void main() {
  runApp(const MyDayCompanionApp());
}

class MyDayCompanionApp extends StatelessWidget {
  const MyDayCompanionApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'My-Day Companion',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        scaffoldBackgroundColor: const Color(0xFFF5F5F7),
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF0071E3),
          brightness: Brightness.light,
        ),
        cardTheme: CardThemeData(
          color: Colors.white,
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: const BorderSide(color: Color(0x14000000)),
          ),
        ),
      ),
      home: const CompanionShell(),
    );
  }
}

class CompanionShell extends StatefulWidget {
  const CompanionShell({super.key});

  @override
  State<CompanionShell> createState() => _CompanionShellState();
}

class _CompanionShellState extends State<CompanionShell> {
  final CompanionBridge _bridge = CompanionBridge();
  int _tabIndex = 0;
  bool _hasUsage = false;
  bool _syncing = false;
  Map<String, dynamic> _healthStatus = const {};
  List<UsageSession> _sessions = const [];
  HealthSummary _healthSummary = const HealthSummary(date: '', available: false, stepsCount: 0);
  SyncConfig _syncConfig = const SyncConfig(
    serverUrl: 'http://192.168.1.100:8000',
    syncToken: '',
    lastSyncUtc: '',
    pendingCount: 0,
  );

  @override
  void initState() {
    super.initState();
    _refreshAll();
  }

  Future<void> _refreshAll() async {
    final cfg = await _bridge.getSyncConfig();
    final usageOk = await _bridge.hasUsageAccess();
    final hcStatus = await _bridge.getHealthConnectStatus();
    final sessions = await _bridge.queryUsageEvents();
    final summary = await _bridge.collectHealthSummary();
    if (!mounted) return;
    setState(() {
      _syncConfig = cfg;
      _hasUsage = usageOk;
      _healthStatus = hcStatus;
      _sessions = sessions;
      _healthSummary = summary;
    });
  }

  Future<void> _syncNow() async {
    setState(() => _syncing = true);
    await _bridge.syncNow();
    await _refreshAll();
    if (!mounted) return;
    setState(() => _syncing = false);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: const Color(0xFFF5F5F7),
        surfaceTintColor: Colors.transparent,
        title: const Text(
          'My-Day Companion',
          style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600, color: Color(0xFF1D1D1F)),
        ),
      ),
      body: IndexedStack(
        index: _tabIndex,
        children: [
          HomeTodayTab(
            syncConfig: _syncConfig,
            usageSessions: _sessions,
            healthSummary: _healthSummary,
            syncing: _syncing,
            onSyncNow: _syncNow,
          ),
          QuickLogTab(
            onSubmitQuickLog: (text) =>
                _bridge.sendQuickLog(_syncConfig.serverUrl, _syncConfig.syncToken, text),
          ),
          SetupTab(
            hasUsageAccess: _hasUsage,
            healthStatus: _healthStatus,
            syncConfig: _syncConfig,
            onOpenUsageSettings: () async {
              await _bridge.openUsageAccessSettings();
              await _refreshAll();
            },
            onRequestHealthPerms: () async {
              await _bridge.requestHealthPermissions();
              await _refreshAll();
            },
            onSaveConfig: (url, token) async {
              await _bridge.saveSyncConfig(url, token);
              await _refreshAll();
            },
            onTestConnection: (url, token) => _bridge.testConnection(url, token),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        backgroundColor: Colors.white,
        selectedIndex: _tabIndex,
        onDestinationSelected: (idx) => setState(() => _tabIndex = idx),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.today_outlined), selectedIcon: Icon(Icons.today), label: 'Today'),
          NavigationDestination(icon: Icon(Icons.bolt_outlined), selectedIcon: Icon(Icons.bolt), label: 'Quick-Log'),
          NavigationDestination(icon: Icon(Icons.tune_outlined), selectedIcon: Icon(Icons.tune), label: 'Setup'),
        ],
      ),
    );
  }
}
