import 'package:flutter/material.dart';
import '../core/device_calls.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'shell.dart';

/// Shown once after the first login: which SIM the daily report and call log are counted from.
class WorkLineScreen extends StatefulWidget {
  const WorkLineScreen({super.key, this.pop = false});
  final bool pop;
  @override
  State<WorkLineScreen> createState() => _WorkLineScreenState();
}

class _WorkLineScreenState extends State<WorkLineScreen> {
  bool _granted = false;
  Map<String, int> _lines = {};
  /// The SIMs the phone reports (id, name), so a line can be chosen before any call was made on it.
  List<(String, String)> _sims = [];
  String? _selected;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _selected = Session.workLine;
    _load();
  }

  Future<void> _load() async {
    final ok = await DeviceCalls.hasPermission();
    final lines = ok ? await DeviceCalls.lines() : <String, int>{};
    final sims = ok ? await DeviceCalls.sims() : <(String, String)>[];
    if (mounted) {
      setState(() {
        _granted = ok;
        _lines = lines;
        _sims = sims;
        // one SIM only: it is the work line
        final ids = {...sims.map((s) => s.$1), ...lines.keys};
        if (_selected == null && ids.length == 1) _selected = ids.first;
        _loading = false;
      });
    }
  }

  Future<void> _grant() async {
    await DeviceCalls.request();
    await _load();
  }

  Future<void> _confirm() async {
    if (_selected == null) return;
    await Session.setWorkLine(_selected);
    if (!mounted) return;
    if (widget.pop) {
      Navigator.pop(context, true);
    } else {
      Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const Shell()), (_) => false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('خط العمل')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text('اختر خط العمل', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text('سيُحتسب عليه تقريرك اليومي وسجل مكالماتك. إذا أخطأت أو غيّرت الشريحة فيمكنك تغييره من صفحة «حسابي».', style: TextStyle(color: Pal.muted)),
          const SizedBox(height: 16),
          if (!_granted && !_loading)
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: Pal.warn.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(12), border: Border.all(color: Pal.warn.withValues(alpha: 0.5))),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('نحتاج إلى إذن قراءة سجل المكالمات لعرض خطوطك', style: TextStyle(color: Pal.warn)),
                const SizedBox(height: 10),
                OutlinedButton(onPressed: _grant, child: const Text('إعطاء الإذن')),
              ]),
            ),
          const SizedBox(height: 12),
          for (final s in _sims)
            _Option(
              title: s.$2,
              sub: '${_lines[s.$1] ?? 0} مكالمة في آخر 30 يومًا',
              selected: _selected == s.$1,
              onTap: () => setState(() => _selected = s.$1),
            ),
          // lines in the call log the phone names differently (some phones use another id there)
          for (final e in _lines.entries.where((e) => !_sims.any((s) => s.$1 == e.key)))
            _Option(
              title: 'خط ${e.key}',
              sub: '${e.value} مكالمة في آخر 30 يومًا',
              selected: _selected == e.key,
              onTap: () => setState(() => _selected = e.key),
            ),
          if (_granted && !_loading && _sims.isEmpty && _lines.isEmpty)
            Text('لم نجد شرائح على الهاتف بعد. اتصل مكالمة واحدة من شريحة العمل ثم ارجع إلى هذه الصفحة.', style: TextStyle(color: Pal.warn, height: 1.5)),
          const SizedBox(height: 8),
          Text('تُحتسب مكالمات شريحة العمل فقط. مكالمات خطك الشخصي لا تُحتسب ولا تُرسل إلى الشركة.', style: TextStyle(color: Pal.muted, fontSize: 12.5, height: 1.5)),
          const SizedBox(height: 20),
          FilledButton(onPressed: _selected == null ? null : _confirm, child: const Text('تأكيد الاختيار')),
        ],
      ),
    );
  }
}

class _Option extends StatelessWidget {
  const _Option({required this.title, required this.sub, required this.selected, required this.onTap});
  final String title, sub;
  final bool selected;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: selected ? Pal.primaryFill.withValues(alpha: 0.14) : Pal.card,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: selected ? Pal.primaryFill : Pal.border, width: selected ? 2 : 1),
            ),
            child: Row(children: [
              Icon(selected ? Icons.radio_button_checked : Icons.radio_button_off, color: selected ? Pal.primary : Pal.muted),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
                Text(sub, style: TextStyle(color: Pal.muted, fontSize: 12)),
              ])),
              if (selected) const Chip2('محدد'),
            ]),
          ),
        ),
      );
}
