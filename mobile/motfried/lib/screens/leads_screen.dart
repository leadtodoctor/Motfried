import 'package:flutter/material.dart';
import 'shell.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';
import 'add_lead_screen.dart';
import 'auto_dialer_screen.dart';
import 'lead_work_screen.dart';

/// The rep's work in hand: draw a batch («ابدأ الشغل»), call each one, record what happened. Only leads that still need
/// the rep are listed; today's finished calls are in the history screen.
class LeadsScreen extends StatefulWidget {
  const LeadsScreen({super.key, this.onLeadCount, this.followups = 0, this.onOpenFollowups});
  final ValueChanged<int>? onLeadCount;
  /// Follow-ups waiting (from the shell's badge), shown as a shortcut so the whole day's work starts here.
  final int followups;
  final VoidCallback? onOpenFollowups;
  @override
  State<LeadsScreen> createState() => LeadsScreenState();
}

class LeadsScreenState extends State<LeadsScreen> {
  List<Lead> _leads = [];
  int _drafts = 0;
  ClaimStatus? _claim;
  bool _loading = true;
  String? _error;
  String _q = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> reload() => _load();

  Future<void> _load() async {
    try {
      final r = await Future.wait([Api.get('/leads'), Api.get('/my/claim-status')]);
      if (!mounted) return;
      setState(() {
        _leads = ((r[0]['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList();
        Session.saveKnownLeads(_leads.map((l) => l.id));
        _drafts = (r[0]['draftCount'] as num?)?.toInt() ?? 0;
        _claim = ClaimStatus(r[1]);
        Session.setCallWindow(r[0]['callWindow']);
        _loading = false;
        _error = null;
      });
      widget.onLeadCount?.call(_leads.length);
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

  Widget _panel({required Widget child, Color? tint}) => _panelOf(child, tint ?? Pal.primaryFill);

  Widget _panelOf(Widget child, Color tint) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(24),
          border: Border.all(color: tint.withValues(alpha: 0.35)),
          gradient: LinearGradient(begin: AlignmentDirectional.topStart, end: AlignmentDirectional.bottomEnd, colors: [tint.withValues(alpha: 0.14), Pal.card]),
        ),
        child: child,
      );

  Widget _claimCard(ClaimStatus c) {
    if (c.noWorkAvailable) {
      final p = c.noWorkRequired == 0 ? 0.0 : (c.noWorkPresses / c.noWorkRequired).clamp(0.0, 1.0);
      return _panel(
        tint: Pal.accent,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(Icons.inbox_outlined, color: Pal.accent),
            const SizedBox(width: 10),
            Expanded(child: Text('لا توجد ${Session.terms.leads} متاحة حاليًا', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
          ]),
          const SizedBox(height: 10),
          ClipRRect(
            borderRadius: BorderRadius.circular(99),
            child: LinearProgressIndicator(value: p, minHeight: 6, color: c.noWorkDone ? Pal.teal : Pal.accent),
          ),
          const SizedBox(height: 6),
          Text('ضغطات «لا يوجد عمل» اليوم: ${c.noWorkPresses} من ${c.noWorkRequired}${c.noWorkDone ? ' (اكتملت)' : ''}', style: TextStyle(color: Pal.muted, fontSize: 12)),
          const SizedBox(height: 12),
          OutlinedButton.icon(onPressed: c.noWorkDone ? null : _noWork, icon: const Icon(Icons.do_not_disturb_on_outlined), label: const Text('لا يوجد عمل')),
        ]),
      );
    }
    if (!c.windowOpen) {
      return _panel(
        tint: Pal.warn,
        child: Row(children: [
          Icon(Icons.schedule_rounded, color: Pal.warn),
          const SizedBox(width: 12),
          Expanded(child: Text('الاستلام متاح من ${c.windowFrom} حتى ${c.windowTo}', style: const TextStyle(fontWeight: FontWeight.w700))),
        ]),
      );
    }
    final held = c.holdLimit == 0 ? 0.0 : (c.uncalledHeld / c.holdLimit).clamp(0.0, 1.0);
    return _panel(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('استلام ${Session.terms.leads}', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 17, color: Pal.heading)),
              Text('المتاح حاليًا: ${c.totalAvailable}', style: TextStyle(color: Pal.muted, fontSize: 12)),
            ]),
          ),
          Text('${c.uncalledHeld}/${c.holdLimit}', style: mono.copyWith(fontWeight: FontWeight.w800, fontSize: 16, color: Pal.primary)),
        ]),
        if (c.tiers.isNotEmpty) ...[
          const SizedBox(height: 12),
          for (final t in c.tiers) _SourceRow(t),
          const SizedBox(height: 4),
        ],
        const SizedBox(height: 8),
        ClipRRect(borderRadius: BorderRadius.circular(99), child: LinearProgressIndicator(value: held, minHeight: 5)),
        const SizedBox(height: 4),
        Text('من لم تتصل بهم بعد، من أصل الحد المسموح', style: TextStyle(color: Pal.muted, fontSize: 11)),
        const SizedBox(height: 12),
        Row(children: [
          for (var i = 0; i < c.batchSizes.length; i++) ...[
            if (i > 0) const SizedBox(width: 8),
            Expanded(
              child: PressScale(
                child: FilledButton(
                  onPressed: c.canClaim ? () => _doClaim(c.batchSizes[i]) : null,
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 50), padding: EdgeInsets.zero),
                  child: Text('+${c.batchSizes[i]}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                ),
              ),
            ),
          ],
        ]),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final list = _visible;
    final queue = AutoDialerScreen.queueFrom(_leads);
    return SafeArea(
      child: RefreshIndicator(
        onRefresh: () async {
          // also pick up any word the company renamed in its dashboard
          context.findAncestorStateOfType<ShellState>()?.refreshCompany();
          await _load();
        },
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 24), children: [
          ScreenHeader(
            'العمل',
            subtitle: _loading ? null : (_leads.isEmpty ? 'لا توجد ${Session.terms.leads} لديك' : 'لديك ${_leads.length} ${Session.terms.lead}'),
            trailing: Row(mainAxisSize: MainAxisSize.min, children: [
              IconButton.filledTonal(
                tooltip: 'إضافة ${Session.terms.lead} جديد',
                style: IconButton.styleFrom(backgroundColor: Pal.teal, foregroundColor: Pal.onTeal),
                onPressed: () async {
                  final added = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => const AddLeadScreen()));
                  if (added == true) _load();
                },
                icon: const Icon(Icons.person_add_alt_1_rounded),
              ),
              const SizedBox(width: 8),
              IconButton.filledTonal(
                tooltip: '${Session.terms.leads} اليوم وإرجاع ${Session.terms.lead}',
                style: IconButton.styleFrom(backgroundColor: Pal.card2, foregroundColor: Pal.text),
                onPressed: () async {
                  await Navigator.push(context, MaterialPageRoute(builder: (_) => const TodayLeadsScreen()));
                  _load();
                },
                icon: const Icon(Icons.restore_rounded),
              ),
            ]),
          ),
          if (_claim != null) Reveal(child: _claimCard(_claim!)),
          if (queue.isNotEmpty) ...[
            const SizedBox(height: 10),
            Reveal(
              delay: staggerDelay(1),
              child: OutlinedButton.icon(
                onPressed: () => _autoDial(queue),
                style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(50), foregroundColor: Pal.teal, side: BorderSide(color: Pal.teal.withValues(alpha: 0.5))),
                icon: const Icon(Icons.phone_forwarded_rounded),
                label: Text('اتصال تلقائي (${queue.length})'),
              ),
            ),
          ],
          if (widget.followups > 0 && widget.onOpenFollowups != null) ...[
            const SizedBox(height: 10),
            Material(
              color: Pal.card,
              borderRadius: BorderRadius.circular(18),
              child: InkWell(
                borderRadius: BorderRadius.circular(18),
                onTap: widget.onOpenFollowups,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  child: Row(children: [
                    Icon(Icons.event_note_rounded, color: Pal.warn),
                    const SizedBox(width: 10),
                    Expanded(child: Text('لديك ${widget.followups} في ${Session.terms.followups}', style: const TextStyle(fontWeight: FontWeight.w700))),
                    Icon(Icons.chevron_left, color: Pal.muted),
                  ]),
                ),
              ),
            ),
          ],
          if (_drafts > 0) ...[
            const SizedBox(height: 10),
            Material(
              color: Pal.card,
              borderRadius: BorderRadius.circular(18),
              child: InkWell(
                borderRadius: BorderRadius.circular(18),
                onTap: () async {
                  await Navigator.push(context, MaterialPageRoute(builder: (_) => const DraftsScreen()));
                  _load();
                },
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  child: Row(children: [
                    Icon(Icons.edit_note_rounded, color: Pal.accent),
                    const SizedBox(width: 10),
                    Expanded(child: Text('لديك $_drafts في المسودة', style: const TextStyle(fontWeight: FontWeight.w700))),
                    Icon(Icons.chevron_left, color: Pal.muted),
                  ]),
                ),
              ),
            ),
          ],
          const SizedBox(height: 14),
          TextField(onChanged: (v) => setState(() => _q = v), decoration: const InputDecoration(hintText: 'ابحث بالاسم أو الرقم', prefixIcon: Icon(Icons.search_rounded))),
          const SizedBox(height: 12),
          if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (_error != null) ErrorBox(_error!, _load),
          if (!_loading && _error == null && list.isEmpty) EmptyBox(_q.trim().isEmpty ? 'لا توجد ${Session.terms.leads} لديك الآن. استلم من الأعلى لتبدأ.' : 'لا توجد نتائج لهذا البحث'),
          for (var i = 0; i < list.length; i++)
            Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _LeadCard(list[i], onTap: () => _open(list[i])))),
        ]),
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
    final stripe = statusColor(l.status);
    return Material(
      color: Pal.card,
      borderRadius: BorderRadius.circular(20),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: Pal.border),
          ),
          child: Stack(children: [
              PositionedDirectional(start: 0, top: 0, bottom: 0, child: Container(width: 5, color: stripe)),
              Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(17, 12, 10, 12),
                  child: Row(children: [
                    Avatar(l.displayName, size: 42),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(l.displayName, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: Pal.heading)),
                        Text(l.phone, textDirection: TextDirection.ltr, style: mono.copyWith(color: Pal.muted, fontSize: 13)),
                        // where the lead belongs: its campaign and its doctor (or that the doctor is chosen at booking)
                        if (l.campaignName != null || l.doctorName != null || l.needsDoctor) ...[
                          const SizedBox(height: 4),
                          Wrap(spacing: 10, runSpacing: 2, children: [
                            if (l.campaignName != null) _Where(Icons.campaign_rounded, l.campaignName!),
                            if (l.doctorName != null)
                              _Where(Icons.medical_services_rounded, l.doctorName!)
                            else if (l.needsDoctor)
                              _Where(Icons.medical_services_rounded, '${Terms.al(Session.terms.unit)} يُحدَّد عند ${Terms.al(Session.terms.booking)}'),
                          ]),
                        ],
                        const SizedBox(height: 6),
                        Wrap(spacing: 6, runSpacing: 4, children: [
                          StatusChip(l.status, label: l.statusLabel),
                          if (l.chasing) Chip2(l.attemptsLabel, color: Pal.muted),
                          if (l.nextAction != null && l.nextAction!.label.isNotEmpty) Chip2(l.nextAction!.label, color: l.lastStep ? Pal.whatsapp : Pal.warn),
                        ]),
                      ]),
                    ),
                    // A lead still being chased gets calls; once its calls are used up the last try is a WhatsApp message.
                    Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      if (!l.lastStep)
                        _RoundAction(
                          icon: Icons.call_rounded,
                          color: l.callBlock == null ? Pal.teal : Pal.muted,
                          tooltip: l.callBlock ?? 'اتصال',
                          onTap: () => l.callBlock == null ? dial(context, l.phone) : toast(context, l.callBlock!),
                        ),
                      if (!l.lastStep && !l.chasing) const SizedBox(height: 8),
                      if (l.lastStep || !l.chasing)
                        _RoundAction(icon: Icons.chat_rounded, color: Pal.whatsapp, tooltip: 'واتساب', onTap: () => messageOnWhatsapp(context, l)),
                    ]),
                  ]),
              ),
          ]),
        ),
      ),
    );
  }
}

/// One line of where a lead belongs (its campaign, its doctor): a small icon and the name.
class _Where extends StatelessWidget {
  const _Where(this.icon, this.text);
  final IconData icon;
  final String text;
  @override
  Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 14, color: Pal.accent),
        const SizedBox(width: 4),
        ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 190),
          child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.text, fontSize: 12, fontWeight: FontWeight.w600)),
        ),
      ]);
}

/// One campaign or doctor the account pulls from, with how many leads wait there now.
class _SourceRow extends StatelessWidget {
  const _SourceRow(this.t);
  final ClaimTier t;
  @override
  Widget build(BuildContext context) {
    final title = t.campaignName ?? t.doctorName ?? Session.terms.campaign;
    final sub = t.campaignName == null ? 'كل ${Terms.al(Session.terms['campaigns'])}' : (t.doctorName ?? 'أكثر من ${Session.terms.unit}');
    final empty = t.available == 0;
    return Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
      decoration: BoxDecoration(color: Pal.card.withValues(alpha: 0.7), borderRadius: BorderRadius.circular(14)),
      child: Row(children: [
        Icon(t.campaignName != null ? Icons.campaign_rounded : Icons.medical_services_rounded, size: 18, color: Pal.accent),
        const SizedBox(width: 8),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: Pal.heading)),
            if (sub != null)
              Row(children: [
                if (t.campaignName != null) ...[Icon(Icons.medical_services_rounded, size: 12, color: Pal.muted), const SizedBox(width: 3)],
                Flexible(child: Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.muted, fontSize: 11.5))),
              ]),
          ]),
        ),
        const SizedBox(width: 8),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
          decoration: BoxDecoration(color: (empty ? Pal.muted : Pal.primary).withValues(alpha: 0.14), borderRadius: BorderRadius.circular(99)),
          child: Text('${t.available} ${Session.terms.lead}',
              style: mono.copyWith(fontWeight: FontWeight.w800, fontSize: 12, color: empty ? Pal.muted : Pal.primary)),
        ),
      ]),
    );
  }
}

class _RoundAction extends StatelessWidget {
  const _RoundAction({required this.icon, required this.color, required this.tooltip, required this.onTap});
  final IconData icon;
  final Color color;
  final String tooltip;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Tooltip(
        message: tooltip,
        child: PressScale(
          scale: 0.9,
          child: Material(
            color: color.withValues(alpha: 0.15),
            shape: const CircleBorder(),
            child: InkWell(customBorder: const CircleBorder(), onTap: onTap, child: SizedBox(width: 42, height: 42, child: Icon(icon, color: color, size: 21))),
          ),
        ),
      );
}

/// The drafts: leads the Call Center holds and has worked on but not finished (one that answered, a silent one waiting
/// for its next call under the company's call policy), each with its status. A lead goes back to the work tab by itself
/// when the policy asks for its next call.
class DraftsScreen extends StatefulWidget {
  const DraftsScreen({super.key});
  @override
  State<DraftsScreen> createState() => _DraftsScreenState();
}

class _DraftsScreenState extends State<DraftsScreen> {
  List<Lead> _rows = [];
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
      final r = await Api.get('/leads/drafts');
      if (!mounted) return;
      setState(() {
        _rows = ((r['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList();
        Session.setCallWindow(r['callWindow']);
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

  @override
  Widget build(BuildContext context) {
    final q = _q.trim().toLowerCase();
    final list = q.isEmpty ? _rows : _rows.where((l) => l.name.toLowerCase().contains(q) || l.phone.contains(q)).toList();
    return Scaffold(
      appBar: AppBar(title: Text(_loading ? 'المسودة' : 'المسودة (${_rows.length})')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView.builder(
          padding: const EdgeInsets.all(16),
          itemCount: list.length + 1,
          itemBuilder: (context, i) {
            if (i == 0) {
              return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${Session.terms.leads} التي عملت عليها ولم تنتهِ بعد. يعود ${Session.terms.lead} إلى صفحة العمل وحده عندما يحين موعد مكالمته التالية حسب سياسة المكالمات.',
                    style: TextStyle(color: Pal.muted, fontSize: 12.5, height: 1.5)),
                const SizedBox(height: 12),
                TextField(onChanged: (v) => setState(() => _q = v), decoration: const InputDecoration(hintText: 'ابحث بالاسم أو الرقم', prefixIcon: Icon(Icons.search_rounded))),
                const SizedBox(height: 12),
                if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
                if (_error != null) ErrorBox(_error!, _load),
                if (!_loading && _error == null && list.isEmpty) EmptyBox(q.isEmpty ? 'لا توجد ${Session.terms.leads} في المسودة' : 'لا توجد نتائج لهذا البحث'),
              ]);
            }
            final l = list[i - 1];
            return Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: _LeadCard(l, onTap: () async {
                await Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: l.id)));
                _load();
              }),
            );
          },
        ),
      ),
    );
  }
}

/// Today's finished leads (number + status), with a way to put one back in the list by mistake.
class TodayLeadsScreen extends StatefulWidget {
  const TodayLeadsScreen({super.key});
  @override
  State<TodayLeadsScreen> createState() => _TodayLeadsScreenState();
}

class _TodayLeadsScreenState extends State<TodayLeadsScreen> {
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
      appBar: AppBar(title: Text('${Session.terms.leads} اليوم')),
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
