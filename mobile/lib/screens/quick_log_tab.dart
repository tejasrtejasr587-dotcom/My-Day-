import 'package:flutter/material.dart';

class QuickLogTab extends StatefulWidget {
  final Future<(bool, String)> Function(String text) onSubmitQuickLog;

  const QuickLogTab({super.key, required this.onSubmitQuickLog});

  @override
  State<QuickLogTab> createState() => _QuickLogTabState();
}

class _QuickLogTabState extends State<QuickLogTab> {
  final TextEditingController _ctrl = TextEditingController();
  bool _sending = false;
  String? _status;
  bool _ok = true;

  static const List<String> _presets = [
    'Woke up 6:40, ate 2 masala dosa, sambar, 1 boiled egg, 45m push workout',
    '1 scoop whey protein with 250ml toned milk and 1 banana',
    'Ran 30 min, studied 90 min',
  ];

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final txt = _ctrl.text.trim();
    if (txt.isEmpty || _sending) return;
    setState(() {
      _sending = true;
      _status = null;
    });
    final (ok, msg) = await widget.onSubmitQuickLog(txt);
    if (!mounted) return;
    setState(() {
      _sending = false;
      _ok = ok;
      _status = msg;
      if (ok) _ctrl.clear();
    });
  }

  @override
  Widget build(BuildContext context) {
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
                  '5-SECOND QUICK-LOG',
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF6E6E73)),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _ctrl,
                  maxLines: 3,
                  decoration: const InputDecoration(
                    hintText: 'e.g., Woke up 6:40, ate 2 masala dosa, sambar, 1 boiled egg, 45m push workout',
                    border: OutlineInputBorder(),
                    filled: true,
                    fillColor: Color(0xFFFBFBFD),
                  ),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: _sending ? null : _submit,
                    icon: const Icon(Icons.bolt, size: 18),
                    label: Text(_sending ? 'Sending...' : 'Log to My-Day'),
                  ),
                ),
                if (_status != null) ...[
                  const SizedBox(height: 10),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: _ok ? const Color(0xFFECFDF5) : const Color(0xFFFFF1F2),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      _status!,
                      style: TextStyle(
                        fontSize: 12,
                        color: _ok ? const Color(0xFF15803D) : const Color(0xFFBE123C),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        const Text(
          'QUICK EXAMPLES',
          style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF6E6E73)),
        ),
        const SizedBox(height: 8),
        ..._presets.map(
          (p) => Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: ActionChip(
              label: Text(p, maxLines: 2, overflow: TextOverflow.ellipsis),
              onPressed: () => setState(() => _ctrl.text = p),
            ),
          ),
        ),
      ],
    );
  }
}
