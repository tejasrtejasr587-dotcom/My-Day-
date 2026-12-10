import 'package:flutter/material.dart';

import '../models/companion_models.dart';

class SetupTab extends StatefulWidget {
  final bool hasUsageAccess;
  final Map<String, dynamic> healthStatus;
  final SyncConfig syncConfig;
  final Future<void> Function() onOpenUsageSettings;
  final Future<void> Function() onRequestHealthPerms;
  final Future<void> Function(String url, String token) onSaveConfig;
  final Future<(bool, String)> Function(String url, String token) onTestConnection;

  const SetupTab({
    super.key,
    required this.hasUsageAccess,
    required this.healthStatus,
    required this.syncConfig,
    required this.onOpenUsageSettings,
    required this.onRequestHealthPerms,
    required this.onSaveConfig,
    required this.onTestConnection,
  });

  @override
  State<SetupTab> createState() => _SetupTabState();
}

class _SetupTabState extends State<SetupTab> {
  late TextEditingController _urlCtrl;
  late TextEditingController _tokenCtrl;
  String? _connResult;
  bool _connOk = false;

  @override
  void initState() {
    super.initState();
    _urlCtrl = TextEditingController(text: widget.syncConfig.serverUrl);
    _tokenCtrl = TextEditingController(text: widget.syncConfig.syncToken);
  }

  @override
  void didUpdateWidget(covariant SetupTab oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.syncConfig.serverUrl != widget.syncConfig.serverUrl && _urlCtrl.text.isEmpty) {
      _urlCtrl.text = widget.syncConfig.serverUrl;
    }
  }

  @override
  void dispose() {
    _urlCtrl.dispose();
    _tokenCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final hcAvailable = (widget.healthStatus['available'] ?? false) as bool;
    final hcAll = (widget.healthStatus['granted_all'] ?? false) as bool;
    final hcBg = (widget.healthStatus['background_granted'] ?? false) as bool;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'PERMISSIONS CHECKLIST',
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF6E6E73)),
                ),
                const SizedBox(height: 12),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(
                    widget.hasUsageAccess ? Icons.check_circle : Icons.warning_amber_rounded,
                    color: widget.hasUsageAccess ? const Color(0xFF15803D) : const Color(0xFFD97706),
                  ),
                  title: const Text('UsageStatsManager Access', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                  subtitle: Text(widget.hasUsageAccess ? 'Granted' : 'Required for foreground app sessions'),
                  trailing: OutlinedButton(
                    onPressed: widget.onOpenUsageSettings,
                    child: const Text('Grant'),
                  ),
                ),
                const Divider(),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(
                    hcAll ? Icons.check_circle : Icons.favorite_outline,
                    color: hcAll ? const Color(0xFF15803D) : const Color(0xFF0071E3),
                  ),
                  title: const Text('Health Connect + Background Read', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                  subtitle: Text(
                    !hcAvailable
                        ? 'Health Connect SDK unavailable on this device/test host'
                        : hcAll
                            ? 'All permissions granted (Background: ${hcBg ? "Yes" : "No"})'
                            : 'Tap Grant to enable Steps, Sleep & Calories',
                  ),
                  trailing: OutlinedButton(
                    onPressed: widget.onRequestHealthPerms,
                    child: const Text('Grant'),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'LAPTOP LAN CONNECTION',
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF6E6E73)),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _urlCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Laptop FastAPI URL',
                    hintText: 'http://192.168.1.42:8000',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _tokenCtrl,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'X-MyDay-Token (Optional)',
                    hintText: 'Matches MYDAY_SYNC_TOKEN in .env',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: () async {
                          await widget.onSaveConfig(_urlCtrl.text, _tokenCtrl.text);
                          final (ok, msg) = await widget.onTestConnection(_urlCtrl.text, _tokenCtrl.text);
                          if (!mounted) return;
                          setState(() {
                            _connOk = ok;
                            _connResult = msg;
                          });
                        },
                        child: const Text('Test Connection'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: FilledButton(
                        onPressed: () => widget.onSaveConfig(_urlCtrl.text, _tokenCtrl.text),
                        child: const Text('Save Config'),
                      ),
                    ),
                  ],
                ),
                if (_connResult != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    _connResult!,
                    style: TextStyle(
                      fontSize: 12,
                      color: _connOk ? const Color(0xFF15803D) : const Color(0xFFBE123C),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }
}
