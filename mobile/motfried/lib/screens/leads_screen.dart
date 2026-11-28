import 'package:flutter/material.dart';
import 'shell.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';
import 'auto_dialer_screen.dart';
import 'lead_work_screen.dart';

/// The rep's work in hand: draw a batch («ابدأ الشغل»), call each one, record what happened. Only leads that still need
/// the rep are listed; today's finished calls are in the history screen.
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
        Session.saveKnownLeads(_leads.map((l) => l.id));
        _claim = ClaimStatus(r[1]);
        Session.setCallWindow(r[0]['callWindow']);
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
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً لاستلام ليدز'); return; }
    try {
      final r = await Api.post('/my/claim', {'count': n});
      if (mounted) toast(context, 'تم استلام ${r['claimed'] ?? 0} ليد');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    _load();
  }

  Future<void> _noWork() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    try {
      await Api.post('/my/no-work');
      if (mounted) toast(context, 'تم التسجيل ✓');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    _load();
  }

  Future<void> _open(Lead l) async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: l.id)));
    _load();
  }

  Future<void> _autoDial(List<Lead> queue) async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    await Navigator.push(context, MaterialPageRoute(builder: (_) => AutoDialerScreen(leads: queue)));
    _load();
  }

  List<Lead> get _visible {
    final q = _q.trim().toLowerCase();
    return _leads.where((l) {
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
            const Text('لا توجد ليدز متاحة حالياً', style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text('ضغطات «لا يوجد عمل» اليوم: ${c.noWorkPresses}/${c.noWorkRequired}${c.noWorkDone ? ' — اكتمل' : ''}', style: const TextStyle(color: Pal.muted, fontSize: 13)),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: c.noWorkDone ? null : _noWork, child: const Text('لا يوجد عمل')),
          ]),
        ),
      );
    }
    if (!c.windowOpen) {
      return Card(child: ListTile(leading: const Icon(Icons.schedule, color: Pal.warn), title: Text('استلام الليدز من ${c.windowFrom} حتى ${c.windowTo}')));
    }
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('ابدأ العمل: اسحب ليدز (المتاح ${c.totalAvailable})', style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text('لديك ${c.uncalledHeld} لم يُتصل بهم بعد من أصل ${c.holdLimit}', style: const TextStyle(color: Pal.muted, fontSize: 13)),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final n in c.batchSizes) FilledButton(onPressed: c.canClaim ? () => _doClaim(n) : null, style: FilledButton.styleFrom(minimumSize: const Size(90, 44)), child: Text('اسحب $n')),
          ]),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final list = _visible;
    final queue = AutoDialerScreen.queueFrom(_leads);
    return SafeArea(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        body: RefreshIndicator(
          onRefresh: () async {
          // also pick up any word the company renamed in its dashboard
          context.findAncestorStateOfType<ShellState>()?.refreshCompany();
          await _load();
        },
          child: ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 24), children: [
            Row(children: [
              const Expanded(child: Text('مهامي', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800))),
              IconButton(
                tooltip: 'سجل مكالمات اليوم',
                onPressed: () async {
                  await Navigator.push(context, MaterialPageRoute(builder: (_) => const _HistoryScreen()));
                  _load();
                },
                icon: const Icon(Icons.history),
              ),
            ]),
            if (_claim != null) _claimCard(_claim!),
            if (queue.isNotEmpty) ...[
              const SizedBox(height: 12),
              FilledButton.icon(
                onPressed: () => _autoDial(queue),
                icon: const Icon(Icons.phone_forwarded),
                label: Text('اتصال تلقائي (${queue.length})'),
              ),
            ],
            const SizedBox(height: 12),
            TextField(onChanged: (v) => setState(() => _q = v), decoration: const InputDecoration(hintText: 'ابحث بالاسم أو الرقم', prefixIcon: Icon(Icons.search))),
            const SizedBox(height: 12),
            if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
            if (_error != null) ErrorBox(_error!, _load),
            if (!_loading && _error == null && list.isEmpty) const EmptyBox('لا توجد ليدز معك الآن؛ اضغط «اسحب» للبدء'),
            for (final l in list)
              Reveal(delay: staggerDelay(list.indexOf(l)), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _LeadCard(l, onTap: () => _open(l)))),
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
                  StatusChip(l.status, label: l.statusLabel),
                  if (l.chasing) Chip2(l.attemptsLabel, color: Pal.muted),
                  if (l.nextAction != null && l.nextAction!.label.isNotEmpty) Chip2(l.nextAction!.label, color: l.lastStep ? Pal.whatsapp : Pal.warn),
                ]),
              ]),
            ),
            // A lead still being chased gets calls; once its calls are used up the last try is a WhatsApp message.
            if (!l.lastStep)
              IconButton(
                tooltip: l.callBlock ?? 'اتصال',
                onPressed: () => l.callBlock == null ? dial(context, l.phone) : toast(context, l.callBlock!),
                icon: Icon(Icons.call, color: l.callBlock == null ? Pal.teal : Pal.muted),
              ),
            if (l.lastStep || !l.chasing)
              IconButton(tooltip: 'واتساب', onPressed: () => messageOnWhatsapp(context, l), icon: const Icon(Icons.chat, color: Pal.whatsapp)),
          ]),
        ),
      ),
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

  @override
  void initState() {
    super.initState();
    _search(''); // today's calls, loaded when the screen opens
  }

  /// The record is today's calls only (number + status); nothing older is kept on the server side for the rep.
  Future<void> _search(String q) async {
    _q = q;
    setState(() => _busy = true);
    try {
      final r = await Api.get(q.trim().isEmpty ? '/leads/history' : '/leads/history?q=${Uri.encodeQueryComponent(q.trim())}');
      if (_q == q && mounted) setState(() => _rows = ((r['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList());
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _reopen(Lead l) async {
    if (!await confirm(context, 'إرجاع الليد', 'سيعود إلى قائمتك: ${l.displayName}', yes: 'إعادته')) return;
    try {
      await Api.post('/leads/${l.id}/reopen');
      if (mounted) {
        toast(context, 'عاد إلى قائمتك ✓');
        _search(_q);
      }
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('مكالمات اليوم')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        TextField(onChanged: _search, decoration: const InputDecoration(hintText: 'ابحث في مكالمات اليوم (اسم أو رقم)', prefixIcon: Icon(Icons.search))),
        const SizedBox(height: 12),
        if (_busy) const LinearProgressIndicator(),
        if (!_busy && _rows.isEmpty) const Padding(padding: EdgeInsets.only(top: 24), child: Center(child: Text('لا توجد مكالمات اليوم بعد'))),
        for (final l in _rows)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Card(
              child: ListTile(
                leading: Avatar(l.displayName),
                title: Text(l.displayName),
                subtitle: Text('${l.phone} • ${l.statusLabel}'),
                trailing: TextButton(onPressed: () => _reopen(l), child: const Text('إعادته')),
              ),
            ),
          ),
      ]),
    );
  }
}
