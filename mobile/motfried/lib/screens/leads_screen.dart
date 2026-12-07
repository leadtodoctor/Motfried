import 'dart:async';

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
  /// The list narrowed as the original app allowed: «لم تتصل بهم», «آخر سحبة», a status, a day of drawing.
  String _filter = 'all';
  String? _statusFilter;
  int? _daysFilter;
  Timer? _tick;
  ClaimStatus? _claim;
  bool _loading = true;
  String? _error;
  String _q = '';

  @override
  void initState() {
    super.initState();
    _load();
    // the «لا يوجد عمل» countdown
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      final next = _claim?.nextNoWorkAt;
      if (mounted && next != null && _claim!.noWorkAvailable) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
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
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً لاستلام ${Session.terms.leads}'); return; }
    try {
      final r = await Api.post('/my/claim', {'count': n});
      if (mounted) toast(context, 'تم استلام ${r['claimed'] ?? 0} ${Session.terms.lead}');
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
    final c = _claim;
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    return _leads.where((l) {
      if (_filter == 'uncalled' && !(c?.uncalledIds.contains(l.id) ?? false)) return false;
      if (_filter == 'batch' && !(c?.lastBatchIds.contains(l.id) ?? false)) return false;
      if (_statusFilter != null && l.status != _statusFilter) return false;
      if (_daysFilter != null) {
        final at = l.claimedAt == null ? null : DateTime.tryParse('${l.claimedAt!.replaceFirst(' ', 'T')}Z')?.toLocal();
        if (at == null) return false;
        final day = DateTime(at.year, at.month, at.day);
        final ago = today.difference(day).inDays;
        if (_daysFilter == 0 && ago != 0) return false;
        if (_daysFilter == 1 && ago != 1) return false;
        if (_daysFilter! > 1 && ago > _daysFilter!) return false;
      }
      if (q.isEmpty) return true;
      return l.name.toLowerCase().contains(q) || l.phone.contains(q) || (l.caseName ?? '').toLowerCase().contains(q) || (l.altPhone ?? '').contains(q);
    }).toList();
  }

  /// The filter pills under the search box: who is not called yet, the last pull, each status in the list, the day.
  Widget _filters() {
    final c = _claim;
    final statuses = <String, String>{};
    for (final l in _leads) {
      statuses.putIfAbsent(l.status, () => l.statusLabel);
    }
    Widget pill(String label, bool selected, VoidCallback onTap, {int? count}) => Padding(
          padding: const EdgeInsetsDirectional.only(end: 8),
          child: FilterPill(label: label, count: count, selected: selected, onTap: onTap),
        );
    const days = [(null, 'كل الأوقات'), (0, 'اليوم'), (1, 'أمس'), (7, 'آخر أسبوع'), (30, 'آخر شهر')];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SizedBox(
        height: 38,
        child: ListView(scrollDirection: Axis.horizontal, children: [
          pill('الكل', _filter == 'all' && _statusFilter == null, () => setState(() {
                _filter = 'all';
                _statusFilter = null;
              })),
          if (c != null && c.uncalledIds.isNotEmpty)
            pill('لم تتصل بهم', _filter == 'uncalled', () => setState(() => _filter = _filter == 'uncalled' ? 'all' : 'uncalled'), count: c.uncalledIds.length),
          if (c != null && c.lastBatchIds.isNotEmpty) pill('آخر سحبة', _filter == 'batch', () => setState(() => _filter = _filter == 'batch' ? 'all' : 'batch')),
          if (statuses.length > 1)
            for (final e in statuses.entries) pill(e.value, _statusFilter == e.key, () => setState(() => _statusFilter = _statusFilter == e.key ? null : e.key)),
        ]),
      ),
      const SizedBox(height: 6),
      SizedBox(
        height: 34,
        child: ListView(scrollDirection: Axis.horizontal, children: [
          for (final d in days) pill(d.$2, _daysFilter == d.$1, () => setState(() => _daysFilter = d.$1)),
        ]),
      ),
    ]);
  }

  bool get _filtered => _filter != 'all' || _statusFilter != null || _daysFilter != null || _q.trim().isNotEmpty;

  /// Closes a lead whose chase is over (calls and WhatsApp done) as unreachable, after asking.
  /// Closing from the card, as from inside the lead: the rep gives the reason and it leaves the list.
  Future<void> _closeUnreachable(Lead l) async {
    if (await closeLeadFlow(context, l)) _load();
  }

  /// One line of work waiting elsewhere (when there is nothing new to pull); opens the follow-ups.
  Widget _todoRow(int n, String label) => InkWell(
        onTap: widget.onOpenFollowups,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 2),
              decoration: BoxDecoration(color: Pal.warn.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(99)),
              child: Text('$n', style: mono.copyWith(color: Pal.warn, fontWeight: FontWeight.w800, fontSize: 13)),
            ),
            const SizedBox(width: 10),
            Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13))),
            Text('افتح', style: TextStyle(color: Pal.muted, fontSize: 12)),
            Icon(Icons.chevron_left, color: Pal.muted, size: 18),
          ]),
        ),
      );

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
          Builder(builder: (_) {
            final left = c.nextNoWorkAt?.difference(DateTime.now());
            final waiting = left != null && left.inSeconds > 0;
            return OutlinedButton.icon(
              onPressed: c.noWorkDone || waiting ? null : _noWork,
              icon: const Icon(Icons.do_not_disturb_on_outlined),
              label: Text(waiting
                  ? 'الضغطة التالية بعد ${left.inMinutes.toString().padLeft(2, '0')}:${(left.inSeconds % 60).toString().padLeft(2, '0')}'
                  : 'لا يوجد عمل'),
            );
          }),
          const SizedBox(height: 6),
          Text('تابع الإشعارات: يصلك إشعار فور وصول ${Session.terms.leads} جديدة.', style: TextStyle(color: Pal.muted, fontSize: 11)),
        ]),
      );
    }
    final todo = [
      (c.todoScheduled, '${Session.terms.followups} حان موعدها'),
      (c.todoUntouched, '${Session.terms.leads} لم تتصل بها'),
      (c.todoBookings, '${Session.terms.bookings} تحتاج مكالمة تذكير'),
      (c.todoMessages, 'رسائل تذكير لعملاء أكدوا وموعدهم اليوم'),
      (c.todoAttendance, '${Session.terms.bookings} فات موعدها — سجّل الحضور'),
    ].where((t) => t.$1 > 0).toList();
    if (c.totalAvailable == 0 && todo.isNotEmpty && c.windowOpen) {
      return _panel(
        tint: Pal.warn,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('لا توجد ${Session.terms.leads} جديدة، لكن لديك عمل ينتظرك:', style: TextStyle(color: Pal.warn, fontWeight: FontWeight.w800, fontSize: 14)),
          const SizedBox(height: 6),
          for (final t in todo) _todoRow(t.$1, t.$2),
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
        // why the buttons are locked, said under them
        if (!c.canClaim && c.uncalledHeld > c.holdLimit)
          InkWell(
            onTap: () => setState(() => _filter = 'uncalled'),
            child: Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text('لديك ${c.uncalledHeld} ${Session.terms.lead} لم تتصل بهم — اتصل بهم أولًا. اضغط لعرضهم',
                  style: TextStyle(color: Pal.warn, fontWeight: FontWeight.w700, fontSize: 12.5)),
            ),
          )
        else if (!c.canClaim && c.totalAvailable == 0)
          Padding(padding: const EdgeInsets.only(top: 8), child: Text('لا توجد ${Session.terms.leads} متاحة للسحب الآن', style: TextStyle(color: Pal.muted, fontSize: 12.5))),
        if (c.messagesPending > 0)
          InkWell(
            onTap: widget.onOpenFollowups,
            child: Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text('📨 بقي ${c.messagesPending} رسالة تذكير لعملاء أكدوا وموعدهم اليوم — اضغط لفتح ${Session.terms.bookings}',
                  style: TextStyle(color: Pal.accent, fontWeight: FontWeight.w700, fontSize: 12.5)),
            ),
          ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final list = _visible;
    final queue = AutoDialerScreen.queueFrom(_filtered ? list : _leads);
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
                tooltip: 'سجل ${Session.terms.leads} — ابحث في كل ما عملت عليه حتى المغلق',
                style: IconButton.styleFrom(backgroundColor: Pal.card2, foregroundColor: Pal.text),
                onPressed: () async {
                  await Navigator.push(context, MaterialPageRoute(builder: (_) => const LeadHistoryScreen()));
                  _load();
                },
                icon: const Icon(Icons.manage_search_rounded),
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
                label: Text(_filtered ? 'اتصال تلقائي على هذه القائمة (${queue.length})' : 'اتصال تلقائي (${queue.length})'),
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
          TextField(onChanged: (v) => setState(() => _q = v), decoration: InputDecoration(hintText: 'ابحث بالاسم أو اسم ${Terms.al(Session.terms['case'])} أو الرقم', prefixIcon: Icon(Icons.search_rounded))),
          const SizedBox(height: 10),
          if (_leads.isNotEmpty) _filters(),
          const SizedBox(height: 12),
          if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (_error != null) ErrorBox(_error!, _load),
          if (!_loading && _error == null && list.isEmpty) EmptyBox(!_filtered ? 'لا توجد ${Session.terms.leads} لديك الآن. استلم من الأعلى لتبدأ.' : 'لا توجد ${Session.terms.leads} مطابقة'),
          for (var i = 0; i < list.length; i++)
            Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _LeadCard(list[i], onTap: () => _open(list[i]), onClose: () => _closeUnreachable(list[i])))),
        ]),
      ),
    );
  }
}

class _LeadCard extends StatelessWidget {
  const _LeadCard(this.l, {required this.onTap, this.onClose});
  final Lead l;
  final VoidCallback onTap;
  /// Closing the lead from the card (its reason is asked), as from inside the lead.
  final VoidCallback? onClose;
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
                        if (l.campaignName != null || l.doctorName != null || l.needsDoctor || l.serviceName != null) ...[
                          const SizedBox(height: 4),
                          Wrap(spacing: 10, runSpacing: 2, children: [
                            if (l.campaignName != null) _Where(Icons.campaign_rounded, l.campaignName!),
                            if (l.serviceName != null) _Where(Icons.local_offer_rounded, l.serviceName!),
                            if (l.doctorName != null)
                              _Where(Icons.medical_services_rounded, l.doctorName!)
                            else if (l.needsDoctor)
                              _Where(Icons.medical_services_rounded, '${Terms.al(Session.terms.unit)} يُحدَّد عند ${Terms.al(Session.terms.booking)}'),
                          ]),
                        ],
                        if (l.caseName != null && l.caseName != l.name)
                          Text('اسم ${Terms.al(Session.terms['case'])}: ${l.caseName}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.muted, fontSize: 11.5)),
                        if (l.altPhone != null)
                          Text('رقم آخر: ${[if (l.altName != null) l.altName!, l.altPhone!].join(' — ')}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.muted, fontSize: 11.5)),
                        const SizedBox(height: 6),
                        Wrap(spacing: 6, runSpacing: 4, children: [
                          StatusChip(l.status, label: l.statusLabel),
                          if (l.whatsappCount > 0) Chip2(l.whatsappCount > 1 ? 'واتساب ✓${l.whatsappCount}' : 'واتساب ✓', color: Pal.whatsapp),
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
                      if (!l.lastStep && (!l.chasing || l.nextAction?.action == 'close')) const SizedBox(height: 8),
                      if (l.lastStep || !l.chasing || l.nextAction?.action == 'close')
                        _RoundAction(
                          icon: Icons.chat_rounded,
                          color: Pal.whatsapp,
                          tooltip: l.nextAction?.action == 'close' ? 'واتساب مرة أخرى' : 'واتساب',
                          onTap: () => whatsappByStatus(context, l),
                        ),
                      if (onClose != null && l.activeBookingId == null) ...[
                        const SizedBox(height: 8),
                        _RoundAction(icon: Icons.done_all_rounded, color: Pal.error, tooltip: 'أغلق ${Terms.al(Session.terms.lead)}', onTap: onClose!),
                      ],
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

/// «سجل الليدز»: a search over every lead the Call Center ever worked, closed ones too (three characters at least).
/// Each result says where it is now: in the rep's list (opens it), with a colleague, or with nobody (tap to take it back).
class LeadHistoryScreen extends StatefulWidget {
  const LeadHistoryScreen({super.key});
  @override
  State<LeadHistoryScreen> createState() => _LeadHistoryScreenState();
}

class _LeadHistoryScreenState extends State<LeadHistoryScreen> {
  List<Lead> _rows = [];
  String _q = '';
  bool _busy = false;
  String? _error;

  Future<void> _search(String q) async {
    _q = q;
    final t = q.trim();
    if (t.length < 3) {
      setState(() {
        _rows = [];
        _error = null;
      });
      return;
    }
    setState(() => _busy = true);
    try {
      final r = await Api.get('/leads/history?scope=all&pageSize=100&q=${Uri.encodeQueryComponent(t)}');
      if (_q == q && mounted) {
        setState(() {
          _rows = ((r['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList();
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e, 'تعذّر البحث، حاول مرة أخرى'));
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _open(Lead l) async {
    if (!l.mine && l.ownerName != null) {
      toast(context, '${l.displayName} مع ${l.ownerName} الآن');
      return;
    }
    // «إعادة»: the lead goes back to the top of the work list, whatever its status, until a call or a status is recorded
    // on it. A lead of someone else's, or a closed one, must be brought back to be opened; one still in hand can just be looked at.
    final closed = !l.mine || const ['not_interested', 'unreachable', 'examined', 'no_show', 'won', 'archived'].contains(l.status);
    if (l.status != 'booked' && l.activeBookingId == null) {
      if (closed && !requireWork(context)) return;
      final back = await confirm(
        context,
        'إرجاع ${l.displayName} إلى قائمة العمل؟',
        'يعود في أعلى قائمة العمل بكل تاريخه، لتتصل به مرة أخرى أو تحدد حالته.',
        yes: 'أرجعه',
      );
      if (!mounted) return;
      if (back) {
        try {
          await Api.post('/leads/${l.id}/reopen');
          if (mounted) toast(context, 'عاد إلى قائمة العمل ✓');
        } catch (e) {
          if (mounted) toast(context, errorText(e, 'تعذّر إرجاع ${Terms.al(Session.terms.lead)}'));
          return;
        }
      } else if (closed) {
        return;
      }
    }
    if (!mounted) return;
    await Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: l.id)));
    _search(_q);
  }

  @override
  Widget build(BuildContext context) {
    final short = _q.trim().length < 3;
    return Scaffold(
      appBar: AppBar(title: Text('سجل ${Session.terms.leads}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text('كل ${Session.terms.lead} عملت عليه، حتى المغلق.', style: TextStyle(color: Pal.muted, fontSize: 12.5)),
        const SizedBox(height: 10),
        TextField(
          autofocus: true,
          onChanged: _search,
          decoration: const InputDecoration(hintText: 'اكتب الاسم أو الرقم (3 أحرف على الأقل)', prefixIcon: Icon(Icons.search_rounded)),
        ),
        const SizedBox(height: 12),
        if (_busy) const LinearProgressIndicator(),
        if (_error != null) ErrorBox(_error!, () => _search(_q)),
        if (!_busy && _error == null && !short && _rows.isEmpty) EmptyBox('لا يوجد ${Session.terms.lead} بهذا الاسم أو الرقم في سجلك'),
        for (final l in _rows)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Card(
              child: ListTile(
                onTap: () => _open(l),
                leading: Avatar(l.displayName),
                title: Text(l.displayName, style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(l.phone, textDirection: TextDirection.ltr, style: mono.copyWith(color: Pal.muted, fontSize: 13)),
                  const SizedBox(height: 4),
                  Text(
                    l.mine ? 'في قائمتك — افتحه' : (l.ownerName != null ? 'مع ${l.ownerName} الآن' : 'ليس مع أحد — اضغط لإرجاعه إلى عملك'),
                    style: TextStyle(color: l.mine ? Pal.teal : (l.ownerName != null ? Pal.muted : Pal.primary), fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                ]),
                trailing: StatusChip(l.status, label: l.statusLabel),
              ),
            ),
          ),
      ]),
    );
  }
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
    if (!await confirm(context, 'إرجاع ${Terms.al(Session.terms.lead)}', 'سيعود إلى قائمتك: ${l.displayName}', yes: 'إعادته')) return;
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
