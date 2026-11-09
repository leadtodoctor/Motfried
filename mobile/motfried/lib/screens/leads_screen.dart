import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'lead_work_screen.dart';

/// The rep's own leads: claim a batch, search, filter by status, open one to work it.
class LeadsScreen extends StatefulWidget {
  const LeadsScreen({super.key});
  @override
  State<LeadsScreen> createState() => _LeadsScreenState();
}

class _LeadsScreenState extends State<LeadsScreen> {
  List<Lead> _leads = [];
  ClaimStatus? _claim;
  bool _loading = true;
  String? _error;
  String _q = '';
  String? _status;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await Future.wait([Api.get('/leads'), Api.get('/my/claim-status')]);
      if (!mounted) return;
      setState(() {
        _leads = ((r[0]['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList();
        _claim = ClaimStatus(r[1]);
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() {
            _loading = false;
            _error = errorText(e);
          });
    }
  }

  Future<void> _doClaim(int n) async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراك نشط لاستلام ليدز'); return; }
    try {
      final r = await Api.post('/my/claim', {'count': n});
      if (mounted) toast(context, 'استلمت ${r['claimed'] ?? 0} ليد');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    _load();
  }

  Future<void> _noWork() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراك نشط'); return; }
    try {
      await Api.post('/my/no-work');
      if (mounted) toast(context, 'اتسجلت ✓');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    _load();
  }

  Future<void> _open(Lead l) async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: l.id)));
    _load();
  }

  Future<void> _newLead() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراك نشط لإنشاء ليد'); return; }
    final done = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Pal.card,
      builder: (_) => const _NewLeadSheet(),
    );
    if (done == true) _load();
  }

  List<Lead> get _visible {
    final q = _q.trim().toLowerCase();
    return _leads.where((l) {
      if (_status != null && l.status != _status) return false;
      if (q.isEmpty) return true;
      return l.name.toLowerCase().contains(q) || l.phone.contains(q);
    }).toList();
  }

  Widget _claimCard(ClaimStatus c) {
    if (c.noWorkAvailable) {
      return Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('مفيش ليدز متاحة دلوقتي', style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text('ضغطات «مفيش شغل» النهاردة: ${c.noWorkPresses}/${c.noWorkRequired}${c.noWorkDone ? ' — خلصت' : ''}', style: const TextStyle(color: Pal.muted, fontSize: 13)),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: c.noWorkDone ? null : _noWork, child: const Text('مفيش شغل')),
          ]),
        ),
      );
    }
    if (!c.windowOpen) {
      return Card(child: ListTile(leading: const Icon(Icons.schedule, color: Pal.warn), title: Text('استلام الليدز من ${c.windowFrom} لحد ${c.windowTo}')));
    }
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('هات ليدز (المتاح ${c.totalAvailable})', style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text('معاك ${c.uncalledHeld} لسه متكلمش من ${c.holdLimit}', style: const TextStyle(color: Pal.muted, fontSize: 13)),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final n in c.batchSizes) FilledButton(onPressed: c.canClaim ? () => _doClaim(n) : null, style: FilledButton.styleFrom(minimumSize: const Size(90, 44)), child: Text('هات $n')),
          ]),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final list = _visible;
    return SafeArea(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        floatingActionButton: Session.canWork
            ? FloatingActionButton.extended(onPressed: _newLead, icon: const Icon(Icons.person_add_alt), label: const Text('ليد جديد'), backgroundColor: Pal.primaryFill, foregroundColor: Pal.onPrimary)
            : null,
        body: RefreshIndicator(
          onRefresh: _load,
          child: ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 90), children: [
            Row(children: [
              const Expanded(child: Text('الليدز', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800))),
              IconButton(
                tooltip: 'سجل الليدز',
                onPressed: () async {
                  await Navigator.push(context, MaterialPageRoute(builder: (_) => const _HistoryScreen()));
                  _load();
                },
                icon: const Icon(Icons.history),
              ),
            ]),
            if (_claim != null) _claimCard(_claim!),
            const SizedBox(height: 12),
            TextField(onChanged: (v) => setState(() => _q = v), decoration: const InputDecoration(hintText: 'ابحث بالاسم أو الرقم', prefixIcon: Icon(Icons.search))),
            const SizedBox(height: 10),
            SizedBox(
              height: 38,
              child: ListView(scrollDirection: Axis.horizontal, children: [
                for (final e in <String?, String>{null: 'الكل', ...statusLabels}.entries)
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 8),
                    child: ChoiceChip(label: Text(e.value), selected: _status == e.key, onSelected: (_) => setState(() => _status = e.key)),
                  ),
              ]),
            ),
            const SizedBox(height: 12),
            if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
            if (_error != null) ErrorBox(_error!, _load),
            if (!_loading && _error == null && list.isEmpty) const EmptyBox('مفيش ليدز هنا'),
            for (final l in list) Padding(padding: const EdgeInsets.only(bottom: 10), child: _LeadCard(l, onTap: () => _open(l))),
          ]),
        ),
      ),
    );
  }
}

class _LeadCard extends StatelessWidget {
  const _LeadCard(this.l, {required this.onTap});
  final Lead l;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(children: [
            Avatar(l.displayName),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(l.displayName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                Text(l.phone, style: mono.copyWith(color: Pal.muted, fontSize: 13)),
                const SizedBox(height: 6),
                Wrap(spacing: 6, runSpacing: 4, children: [
                  StatusChip(l.status),
                  if (l.nextAction != null && l.nextAction!.label.isNotEmpty) Chip2(l.nextAction!.label, color: Pal.warn),
                ]),
              ]),
            ),
            IconButton(onPressed: () => dial(context, l.phone), icon: const Icon(Icons.call, color: Pal.teal)),
            IconButton(onPressed: () => openWhatsapp(context, l.messagingPhone), icon: const Icon(Icons.chat, color: Pal.whatsapp)),
          ]),
        ),
      ),
    );
  }
}

class _NewLeadSheet extends StatefulWidget {
  const _NewLeadSheet();
  @override
  State<_NewLeadSheet> createState() => _NewLeadSheetState();
}

class _NewLeadSheetState extends State<_NewLeadSheet> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  List<Map<String, dynamic>> _doctors = [];
  int? _doctor;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    Api.get('/my/doctors').then((r) {
      final d = ((r['doctors'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
      if (mounted) setState(() {
            _doctors = d;
            if (d.isNotEmpty) _doctor = (d.first['id'] as num).toInt();
          });
    }).catchError((_) {});
  }

  Future<void> _save() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await Api.post('/leads', {'name': _name.text.trim(), 'phone': _phone.text.trim(), if (_doctor != null) 'doctorId': _doctor});
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      setState(() {
        _busy = false;
        _error = errorText(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(context).viewInsets.bottom + 16),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Text('ليد جديد', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
        const SizedBox(height: 12),
        TextField(controller: _name, decoration: const InputDecoration(labelText: 'الاسم')),
        const SizedBox(height: 10),
        TextField(controller: _phone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'رقم التليفون')),
        if (_doctors.isNotEmpty) ...[
          const SizedBox(height: 10),
          DropdownButtonFormField<int>(
            value: _doctor,
            decoration: const InputDecoration(labelText: 'الدكتور'),
            items: [for (final d in _doctors) DropdownMenuItem(value: (d['id'] as num).toInt(), child: Text('${d['name']}'))],
            onChanged: (v) => setState(() => _doctor = v),
          ),
        ],
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(_error!, style: const TextStyle(color: Pal.error))),
        const SizedBox(height: 14),
        FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'بيتحفظ…' : 'حفظ')),
      ]),
    );
  }
}

class _HistoryScreen extends StatefulWidget {
  const _HistoryScreen();
  @override
  State<_HistoryScreen> createState() => _HistoryScreenState();
}

class _HistoryScreenState extends State<_HistoryScreen> {
  List<Lead> _rows = [];
  String _q = '';
  bool _busy = false;

  Future<void> _search(String q) async {
    _q = q;
    if (q.trim().length < 3) {
      setState(() => _rows = []);
      return;
    }
    setState(() => _busy = true);
    try {
      final r = await Api.get('/leads/history?q=${Uri.encodeQueryComponent(q.trim())}');
      if (_q == q && mounted) setState(() => _rows = ((r['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList());
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _reopen(Lead l) async {
    if (!await confirm(context, 'إرجاع الليد', 'هيرجع لقايمتك: ${l.displayName}', yes: 'رجّعه')) return;
    try {
      await Api.post('/leads/${l.id}/reopen');
      if (mounted) {
        toast(context, 'رجع لقايمتك ✓');
        _search(_q);
      }
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('سجل الليدز')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        TextField(onChanged: _search, decoration: const InputDecoration(hintText: 'اكتب ٣ حروف أو أرقام على الأقل', prefixIcon: Icon(Icons.search))),
        const SizedBox(height: 12),
        if (_busy) const LinearProgressIndicator(),
        for (final l in _rows)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Card(
              child: ListTile(
                leading: Avatar(l.displayName),
                title: Text(l.displayName),
                subtitle: Text('${l.phone} • ${l.statusLabel}'),
                trailing: TextButton(onPressed: () => _reopen(l), child: const Text('رجّعه')),
              ),
            ),
          ),
      ]),
    );
  }
}
