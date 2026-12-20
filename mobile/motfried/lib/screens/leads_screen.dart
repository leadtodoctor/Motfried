import 'dart:async';

import 'package:flutter/material.dart';
import 'shell.dart';
import '../core/api.dart';
import '../core/live.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/cursor_pager.dart';
import '../widgets/motion.dart';
import '../widgets/work_end_banner.dart';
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
  /// The list narrowed as the original app allowed: «لم تتصل بهم», «آخر سحبة», a status, a day of drawing.
  String _filter = 'all';
  String? _statusFilter;
  int? _daysFilter;
  /// The doctor (or the company's word for it) the list is narrowed to; [_toBeChosen] for the leads whose doctor is
  /// picked at booking.
  String? _unitFilter;
  static const _toBeChosen = '';
  /// The doctor a lead belongs to as the filter knows it: its name, [_toBeChosen], or null (none at all).
  static String? _unitOf(Lead l) => l.doctorName ?? (l.needsDoctor ? _toBeChosen : null);
  ClaimStatus? _claim;
  bool _loading = true;
  String? _error;
  /// Back from a lead, the list is where the rep left it, not at its top.
  final _place = ListPlace();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _place.dispose();
    super.dispose();
  }

  Future<void> reload() => _load();

  bool _claimLoading = false;

  /// The pools' counts the server sent: the pull status is asked again only when a pool this rep draws from moved, and
  /// the lead list is not fetched at all (every rep's phone fetched it on every pull anywhere in the company).
  void poolsMoved(LivePools p) {
    final c = _claim;
    if (c == null || _claimLoading) return;
    final moved = c.tiers.any((t) {
      final n = t.campaignId != null ? p.campaigns['${t.campaignId}'] : p.doctors[t.doctorId == null ? 'none' : '${t.doctorId}'];
      return n != null && n != t.available;
    });
    if (moved) _reloadClaim();
  }

  Future<void> _reloadClaim() async {
    _claimLoading = true;
    try {
      final r = await Api.get('/my/claim-status');
      if (mounted) setState(() => _claim = ClaimStatus(r));
    } catch (_) {
    } finally {
      _claimLoading = false;
    }
  }

  /// Leads taken from this rep by someone else: off the list at once, nothing fetched.
  void dropLeads(Set<int> ids) {
    if (!mounted || !_leads.any((l) => ids.contains(l.id))) return;
    setState(() => _leads = _leads.where((l) => !ids.contains(l.id)).toList());
    widget.onLeadCount?.call(_leads.length);
  }

  Future<void> _load() async {
    try {
      final r = await Future.wait([Api.get(Session.newestFirstIn('leads') ? '/leads?order=newest' : '/leads'), Api.get('/my/claim-status')]);
      if (!mounted) return;
      setState(() {
        _leads = ((r[0]['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList();
        Session.saveKnownLeads(_leads.map((l) => l.id));
        // a doctor whose leads are all gone keeps no filter on
        if (_unitFilter != null && !_leads.any((l) => _unitOf(l) == _unitFilter)) _unitFilter = null;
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

  Future<void> _open(Lead l) => _place.open(context, LeadWorkScreen(leadId: l.id, initial: l), reload: _load);

  Future<void> _autoDial(List<Lead> queue) async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    await _place.open(context, AutoDialerScreen(leads: queue), reload: _load);
  }

  /// The list as filtered, worked out once per change of the list, the filter or the search, not on every build (a
  /// refresh of the badge or the pool count rebuilt the screen and ran the whole filter again each time).
  List<Lead>? _visibleCache;
  Object? _visibleFor;

  List<Lead> get _visible {
    final key = (identityHashCode(_leads), identityHashCode(_claim), _filter, _statusFilter, _daysFilter, _unitFilter);
    if (_visibleCache != null && _visibleFor == key) return _visibleCache!;
    _visibleFor = key;
    return _visibleCache = _filterLeads();
  }

  List<Lead> _filterLeads() {
    final c = _claim;
    // sets: a list's contains() for every lead made the filter slow on a long list
    final uncalled = _filter == 'uncalled' ? (c?.uncalledIds ?? const <int>[]).toSet() : const <int>{};
    final batch = _filter == 'batch' ? (c?.lastBatchIds ?? const <int>[]).toSet() : const <int>{};
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    return _leads.where((l) {
      if (_filter == 'uncalled' && !uncalled.contains(l.id)) return false;
      if (_filter == 'batch' && !batch.contains(l.id)) return false;
      if (_statusFilter != null && l.status != _statusFilter) return false;
      if (_unitFilter != null && _unitOf(l) != _unitFilter) return false;
      if (_daysFilter != null) {
        final at = l.claimedAt == null ? null : DateTime.tryParse('${l.claimedAt!.replaceFirst(' ', 'T')}Z')?.toLocal();
        if (at == null) return false;
        final day = DateTime(at.year, at.month, at.day);
        final ago = today.difference(day).inDays;
        if (_daysFilter == 0 && ago != 0) return false;
        if (_daysFilter == 1 && ago != 1) return false;
        if (_daysFilter! > 1 && ago > _daysFilter!) return false;
      }
      return true;
    }).toList();
  }

  /// The filter pills under the search box: who is not called yet, the last pull, each status in the list, the day.
  Widget _filters() {
    final c = _claim;
    final statuses = <String, String>{};
    final units = <String, int>{};
    for (final l in _leads) {
      final u = _unitOf(l);
      if (u != null) units[u] = (units[u] ?? 0) + 1;
    }
    var noAnswer = 0;
    for (final l in _leads) {
      if (l.status == _noAnswer) {
        noAnswer++;
        continue; // its own fixed pill below, never twice
      }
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
          // always there while the rep holds a silent lead, as «مهم» was in the old app: the auto-dial then rings only these
          if (noAnswer > 0)
            pill(Session.terms.outcome(_noAnswer), _statusFilter == _noAnswer,
                () => setState(() => _statusFilter = _statusFilter == _noAnswer ? null : _noAnswer), count: noAnswer),
          if (c != null && c.uncalledIds.isNotEmpty)
            pill('لم تتصل بهم', _filter == 'uncalled', () => setState(() => _filter = _filter == 'uncalled' ? 'all' : 'uncalled'), count: c.uncalledIds.length),
          if (c != null && c.lastBatchIds.isNotEmpty) pill('آخر سحبة', _filter == 'batch', () => setState(() => _filter = _filter == 'batch' ? 'all' : 'batch')),
          if (statuses.length + (noAnswer > 0 ? 1 : 0) > 1)
            for (final e in statuses.entries) pill(e.value, _statusFilter == e.key, () => setState(() => _statusFilter = _statusFilter == e.key ? null : e.key)),
        ]),
      ),
      const SizedBox(height: 6),
      SizedBox(
        height: 34,
        child: ListView(scrollDirection: Axis.horizontal, children: [
          // by doctor (or the company's own word for it), once the leads in hand belong to more than one
          if (units.length > 1) _unitMenu(units),
          SortToggle(page: 'leads', onChanged: _load),
          for (final d in days) pill(d.$2, _daysFilter == d.$1, () => setState(() => _daysFilter = d.$1)),
        ]),
      ),
    ]);
  }

  /// The menu item meaning every doctor (a null value would not reach onSelected).
  static const _allUnits = '*all*';

  String _unitLabel(String u) => u == _toBeChosen ? 'يُحدَّد عند ${Terms.al(Session.terms.booking)}' : u;

  /// «كل الدكاترة ▾»: one pill that opens the doctors with their lead counts, in place of a row of pills.
  Widget _unitMenu(Map<String, int> units) {
    final on = _unitFilter != null;
    final fg = on ? Pal.onPrimary : Pal.text;
    return Padding(
      padding: const EdgeInsetsDirectional.only(end: 8),
      child: PopupMenuButton<String>(
        tooltip: Session.terms.units,
        onSelected: (v) => setState(() => _unitFilter = v == _allUnits ? null : v),
        itemBuilder: (_) => [
          PopupMenuItem(value: _allUnits, child: Text('كل ${Session.terms.units} (${_leads.length})')),
          for (final e in units.entries) PopupMenuItem(value: e.key, child: Text('${_unitLabel(e.key)} (${e.value})')),
        ],
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(
            color: on ? Pal.primaryFill : Pal.card,
            borderRadius: BorderRadius.circular(99),
            border: Border.all(color: on ? Pal.primaryFill : Pal.border),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Text(on ? _unitLabel(_unitFilter!) : 'كل ${Session.terms.units}', style: TextStyle(color: fg, fontWeight: FontWeight.w700, fontSize: 13)),
            Icon(Icons.arrow_drop_down_rounded, color: fg, size: 20),
          ]),
        ),
      ),
    );
  }

  /// The stored status of a silent lead («لم يرد»), which has its own fixed filter.
  static const _noAnswer = 'no_answer';

  /// Only the «لم يرد» filter is on: the auto-dial button says so (it rings those with calls left; the rest are skipped).
  bool get _onlyNoAnswer => _statusFilter == _noAnswer && _filter == 'all' && _daysFilter == null && _unitFilter == null;

  bool get _filtered =>_filter != 'all' || _statusFilter != null || _daysFilter != null || _unitFilter != null;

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
          // only the button ticks each second, not the whole list
          _NoWorkButton(until: c.nextNoWorkAt, done: c.noWorkDone, onPressed: _noWork),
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
    // every doctor (or campaign) the account pulls from, on one line with its count, as the old app's top card had
    final sources = <String, int>{};
    for (final t in c.tiers) {
      final name = t.doctorName ?? t.campaignName ?? Session.terms.campaign;
      sources[name] = (sources[name] ?? 0) + t.available;
    }
    return _panel(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Text('${c.totalAvailable} ${Session.terms.lead} متاح للاستلام', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 17, color: Pal.heading))),
          const SizedBox(width: 8),
          Tooltip(
            message: 'من لم تتصل بهم بعد، من أصل الحد المسموح',
            child: Text('${c.uncalledHeld}/${c.holdLimit}', style: mono.copyWith(fontWeight: FontWeight.w800, fontSize: 15, color: Pal.primary)),
          ),
        ]),
        if (sources.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(sources.entries.map((e) => '${e.key}: ${e.value}').join('  ·  '), style: TextStyle(color: Pal.muted, fontSize: 13, height: 1.6)),
          ),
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
        child: _lazyList(list, [
          ScreenHeader(
            'العمل',
            subtitle: _loading ? null : (_leads.isEmpty ? 'لا توجد ${Session.terms.leads} لديك' : 'لديك ${_leads.length} ${Session.terms.lead}'),
            trailing: Row(mainAxisSize: MainAxisSize.min, children: [
              IconButton.filledTonal(
                tooltip: 'إضافة ${Session.terms.lead} جديد',
                style: IconButton.styleFrom(backgroundColor: Pal.teal, foregroundColor: Pal.onTeal),
                onPressed: () async {
                  // a plain lead comes back as its id: its page opens straight away
                  final added = await Navigator.push<Object>(context, MaterialPageRoute(builder: (_) => const AddLeadScreen()));
                  if (!context.mounted) return;
                  if (added is int) {
                    await _place.open(context, LeadWorkScreen(leadId: added), reload: _load);
                  } else if (added == true) {
                    _load();
                  }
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
          // the countdown to closing time, when the «لم يرد» leads go back to the pool
          const WorkEndBanner(),
          if (_claim != null) Reveal(child: _claimCard(_claim!)),
          if (queue.isNotEmpty) ...[
            const SizedBox(height: 10),
            Reveal(
              delay: staggerDelay(1),
              child: OutlinedButton.icon(
                onPressed: () => _autoDial(queue),
                style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(50), foregroundColor: Pal.teal, side: BorderSide(color: Pal.teal.withValues(alpha: 0.5))),
                icon: const Icon(Icons.phone_forwarded_rounded),
                label: Text(_onlyNoAnswer
                    ? 'اتصال تلقائي على ${Session.terms.outcome(_noAnswer)} (${queue.length})'
                    : _filtered ? 'اتصال تلقائي على هذه القائمة (${queue.length})' : 'اتصال تلقائي (${queue.length})'),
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
          const SizedBox(height: 14),
          if (_leads.isNotEmpty) _filters(),
          const SizedBox(height: 12),
          if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (_error != null) ErrorBox(_error!, _load),
          if (!_loading && _error == null && list.isEmpty) EmptyBox(!_filtered ? 'لا توجد ${Session.terms.leads} لديك الآن. استلم من الأعلى لتبدأ.' : 'لا توجد ${Session.terms.leads} مطابقة'),
        ]),
      ),
    );
  }

  /// The top of the screen, then the lead cards, built only as they scroll into view. The list was built whole
  /// before: every card, each with its own animation, again on every filter tap, letter typed and live refresh, which
  /// froze the screen on a long list.
  Widget _lazyList(List<Lead> list, List<Widget> top) => ListView.builder(
        controller: _place.scroll,
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
        physics: const AlwaysScrollableScrollPhysics(),
        itemCount: top.length + list.length,
        itemBuilder: (context, i) {
          if (i < top.length) return top[i];
          final n = i - top.length;
          final l = list[n];
          final card = Padding(padding: const EdgeInsets.only(bottom: 10), child: _LeadCard(l, onTap: () => _open(l), onClose: () => _closeUnreachable(l), onCounted: _load));
          // only the first cards rise in; the rest just appear as the list scrolls
          return n < 10 ? Reveal(key: ValueKey(l.id), delay: staggerDelay(n), child: card) : KeyedSubtree(key: ValueKey(l.id), child: card);
        },
      );
}

class _LeadCard extends StatelessWidget {
  const _LeadCard(this.l, {required this.onTap, this.onClose, this.onCounted});
  /// The server counted (or refused) a call from this card: the list reads again, so «محاولة n من m» moves at once.
  final VoidCallback? onCounted;
  final Lead l;
  final VoidCallback onTap;
  /// Closing the lead from the card (its reason is asked), as from inside the lead.
  final VoidCallback? onClose;
  @override
  Widget build(BuildContext context) {
    final stripe = statusColor(l.status);
    return Material(
      // every call made and no answer: the card goes grey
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
                        CopyPhone(l.phone),
                        // What the rep needs on the card (the person's rule, 2026-12-19): the doctor (or the company's word for
                        // it), the campaign, its service, and how many calls were made. «آخر متابعة» and the other chips live
                        // inside the lead.
                        const SizedBox(height: 4),
                        _Info(Icons.medical_services_rounded, _cardUnitLabel, l.doctorName ?? (l.needsDoctor ? 'يُحدَّد عند ${Terms.al(Session.terms.booking)}' : '—')),
                        _Info(Icons.campaign_rounded, 'الحملة', l.campaignName ?? '—'),
                        _Info(Icons.local_offer_rounded, 'الخدمة', l.serviceName ?? '—'),
                        _Info(Icons.call_made_rounded, 'عدد المكالمات', l.maxAttempts > 0 ? '${l.attemptsTotal} من ${l.maxAttempts}' : '${l.attemptsTotal}'),
                        // still being called: the count of calls above says it all; otherwise the outcome
                        if (!l.chasing) ...[
                          const SizedBox(height: 6),
                          StatusChip(l.status, label: l.statusLabel),
                        ],
                      ]),
                    ),
                    // The call button is always here, whatever the lead's status (the person's rule): when calling is locked now
                    // (outside working hours only) it stays, greyed, and says why. WhatsApp joins it once the
                    // lead was answered, or its calls are used up.
                    Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      ValueListenableBuilder<int?>(
                        valueListenable: dialingLead,
                        builder: (context, dialing, _) => _RoundAction(
                          icon: Icons.call_rounded,
                          color: l.callBlock == null ? Pal.teal : Pal.muted,
                          tooltip: l.callBlock ?? 'اتصال',
                          busy: dialing == l.id,
                          onTap: () => l.callBlock == null ? dialLead(context, l.id, l.phone, onLead: (_) => onCounted?.call()) : toast(context, l.callBlock!),
                        ),
                      ),
                      if (l.lastStep || !l.chasing || l.nextAction?.action == 'close') const SizedBox(height: 8),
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

/// The card's label for where a lead belongs: «الطبيب» for a clinic, else the company's own word (e.g. «المشروع»).
String get _cardUnitLabel {
  final u = Session.terms.unit;
  return u == 'دكتور' ? 'الطبيب' : Terms.al(u);
}

/// One labelled line of the lead card: a small icon, «label:» and the value.
class _Info extends StatelessWidget {
  const _Info(this.icon, this.label, this.value);
  final IconData icon;
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 3),
        child: Row(children: [
          Icon(icon, size: 15, color: Pal.accent),
          const SizedBox(width: 5),
          Text('$label: ', style: TextStyle(color: Pal.muted, fontSize: 12.5, fontWeight: FontWeight.w600)),
          Flexible(child: Text(value, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.heading, fontSize: 13, fontWeight: FontWeight.w700))),
        ]),
      );
}

class _RoundAction extends StatelessWidget {
  const _RoundAction({required this.icon, required this.color, required this.tooltip, required this.onTap, this.busy = false});
  final bool busy;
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
            child: InkWell(customBorder: const CircleBorder(), onTap: onTap, child: SizedBox(
                width: 42,
                height: 42,
                child: busy
                    ? Padding(padding: const EdgeInsets.all(11), child: CircularProgressIndicator(strokeWidth: 2.2, color: color))
                    : Icon(icon, color: color, size: 21),
              )),
          ),
        ),
      );
}

/// «سجل الليدز»: a search over every lead the rep pulled or called, closed ones too, newest first (two characters at least).
/// Each result says where it is now: in the rep's list (opens it), with a colleague, or with nobody (tap to take it back).
class LeadHistoryScreen extends StatefulWidget {
  const LeadHistoryScreen({super.key});
  @override
  State<LeadHistoryScreen> createState() => _LeadHistoryScreenState();
}

class _LeadHistoryScreenState extends State<LeadHistoryScreen> {
  String _q = '';
  final _debounce = Debouncer();
  /// Back from a lead, the results are where the rep left them.
  final _place = ListPlace();
  /// The results a page at a time (the server's cursor), in the rep's chosen order; more load as the rep scrolls.
  late final _pager = CursorPager<Lead>(_page)..addListener(_changed);
  /// Kept here: the box scrolls out of the lazy list (and is rebuilt) without losing what was typed.
  final _box = TextEditingController();

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _debounce.cancel();
    _pager.dispose();
    _box.dispose();
    _place.dispose();
    super.dispose();
  }

  Future<(List<Lead>, String?)> _page(String cursor) async {
    final t = asciiDigits(_q.trim());
    final order = Session.newestFirstIn('leads-log') ? 'newest' : 'oldest';
    final r = await Api.get('/leads/history?scope=all&pageSize=30&order=$order&cursor=${Uri.encodeQueryComponent(cursor)}&q=${Uri.encodeQueryComponent(t)}');
    var rows = ((r['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList();
    // a server without cursor pages sends everything newest first in one go: put it in the rep's order here
    if (cursor.isEmpty && order == 'oldest' && !r.containsKey('nextCursor')) rows = rows.reversed.toList();
    return (rows, r['nextCursor'] as String?);
  }

  void _typed(String q) {
    _q = q;
    if (q.trim().length < 2) {
      _debounce.cancel();
      _pager.clear();
      return;
    }
    _debounce(() => _search(q));
  }

  Future<void> _search(String q) {
    _q = q;
    if (asciiDigits(q.trim()).length < 2) return Future.value();
    return _pager.reset();
  }

  Future<void> _open(Lead l) async {
    if (!l.mine && l.ownerName != null) {
      toast(context, '${l.displayName} مع ${l.ownerName} الآن');
      return;
    }
    // «إعادة»: the lead goes back to the top of the work list, whatever its status, until a call or a status is recorded on it.
    // Opening a lead never changes it (the person's rule): one in the rep's hands opens as it is, its status kept, and
    // only a lead of nobody's must be brought back first. Bringing it back keeps its status too (never «متابعة لاحقة»).
    if (l.status != 'booked' && l.activeBookingId == null && !l.mine) {
      if (!requireWork(context)) return;
      final back = await confirm(
        context,
        'إرجاع ${l.displayName} إلى قائمة العمل؟',
        'يعود في أعلى قائمة العمل بكل تاريخه وبحالته كما هي، لتتصل به مرة أخرى أو تحدد حالته.',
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
      } else {
        return;
      }
    }
    if (!mounted) return;
    await _place.open(context, LeadWorkScreen(leadId: l.id), reload: () => _search(_q));
  }

  @override
  Widget build(BuildContext context) {
    final short = _q.trim().length < 2;
    final rows = _pager.items;
    final busy = _pager.loading && rows.isEmpty;
    final head = <Widget>[
      Text('كل ${Session.terms.lead} عملت عليه، حتى المغلق.', style: TextStyle(color: Pal.muted, fontSize: 12.5)),
      const SizedBox(height: 10),
      TextField(
        controller: _box,
        autofocus: true,
        onChanged: _typed,
        decoration: const InputDecoration(hintText: 'اكتب الاسم أو الرقم (حرفان على الأقل)', prefixIcon: Icon(Icons.search_rounded)),
      ),
      const SizedBox(height: 12),
      if (busy) const LinearProgressIndicator(),
      if (_pager.error != null && rows.isEmpty) ErrorBox(errorText(_pager.error!, 'تعذّر البحث، حاول مرة أخرى'), () => _search(_q)),
      if (!_pager.loading && _pager.error == null && !short && rows.isEmpty) EmptyBox('لا يوجد ${Session.terms.lead} بهذا الاسم أو الرقم في سجلك'),
    ];
    return Scaffold(
      appBar: AppBar(title: Text('سجل ${Session.terms.leads}'), actions: [SortToggle(page: 'leads-log', onChanged: () => _search(_q))]),
      body: NotificationListener<ScrollNotification>(
        onNotification: _pager.nearEnd,
        child: ListView.builder(
          controller: _place.scroll,
          padding: const EdgeInsets.all(16),
          itemCount: head.length + rows.length + 1,
          itemBuilder: (context, i) {
            if (i < head.length) return head[i];
            if (i == head.length + rows.length) return PagerFooter(_pager, onRetry: _pager.more);
            final l = rows[i - head.length];
            return Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Card(
              child: ListTile(
                onTap: () => _open(l),
                leading: Avatar(l.displayName),
                title: Text(l.displayName, style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  CopyPhone(l.phone),
                  // the doctor the lead belongs to (or that the doctor is chosen at booking), as on the work list
                  if (l.doctorName != null)
                    Padding(padding: const EdgeInsets.only(top: 2), child: _Where(Icons.medical_services_rounded, l.doctorName!))
                  else if (l.needsDoctor)
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: _Where(Icons.medical_services_rounded, '${Terms.al(Session.terms.unit)} يُحدَّد عند ${Terms.al(Session.terms.booking)}'),
                    ),
                  const SizedBox(height: 4),
                  Text(
                    l.mine ? 'في قائمتك — افتحه' : (l.ownerName != null ? 'مع ${l.ownerName} الآن' : 'ليس مع أحد — اضغط لإرجاعه إلى عملك'),
                    style: TextStyle(color: l.mine ? Pal.teal : (l.ownerName != null ? Pal.muted : Pal.primary), fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                ]),
                trailing: StatusChip(l.status, label: l.statusLabel),
              ),
            ),
          );
          },
        ),
      ),
    );
  }
}

/// One line of where a lead belongs (its doctor): a small icon and the name.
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

class TodayLeadsScreen extends StatefulWidget {
  const TodayLeadsScreen({super.key});
  @override
  State<TodayLeadsScreen> createState() => _TodayLeadsScreenState();
}

class _TodayLeadsScreenState extends State<TodayLeadsScreen> {
  String _q = '';
  final _debounce = Debouncer();
  /// Today's called leads a page at a time (the server's cursor), in the rep's chosen order.
  late final _pager = CursorPager<Lead>(_page)..addListener(_changed);
  final _box = TextEditingController();

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void initState() {
    super.initState();
    _search(''); // today's calls, loaded when the screen opens
  }

  @override
  void dispose() {
    _debounce.cancel();
    _pager.dispose();
    _box.dispose();
    super.dispose();
  }

  void _typed(String q) {
    _q = q;
    _debounce(() => _search(q));
  }

  Future<(List<Lead>, String?)> _page(String cursor) async {
    final t = asciiDigits(_q.trim());
    final order = Session.newestFirstIn('leads-today') ? 'newest' : 'oldest';
    final r = await Api.get('/leads/history?pageSize=30&order=$order&cursor=${Uri.encodeQueryComponent(cursor)}${t.isEmpty ? '' : '&q=${Uri.encodeQueryComponent(t)}'}');
    var rows = ((r['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList();
    if (cursor.isEmpty && order == 'oldest' && !r.containsKey('nextCursor')) rows = rows.reversed.toList();
    return (rows, r['nextCursor'] as String?);
  }

  /// The record is today's calls only (number + status); nothing older is kept on the server side for the rep.
  Future<void> _search(String q) async {
    _q = q;
    await _pager.reset();
    if (_pager.error != null && mounted && _pager.items.isEmpty) toast(context, errorText(_pager.error!));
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
      appBar: AppBar(title: Text('${Session.terms.leads} اليوم'), actions: [SortToggle(page: 'leads-today', onChanged: () => _search(_q))]),
      body: Builder(builder: (context) {
        final rows = _pager.items;
        final head = <Widget>[
          TextField(controller: _box, onChanged: _typed, decoration: const InputDecoration(hintText: 'ابحث في مكالمات اليوم (اسم أو رقم)', prefixIcon: Icon(Icons.search))),
          const SizedBox(height: 12),
          if (_pager.loading && rows.isEmpty) const LinearProgressIndicator(),
          if (!_pager.loading && rows.isEmpty)
            Padding(padding: const EdgeInsets.only(top: 24), child: Center(child: Text(_q.trim().isEmpty ? 'لا توجد مكالمات اليوم بعد' : 'لا يوجد في مكالمات اليوم بهذا الاسم أو الرقم'))),
        ];
        return NotificationListener<ScrollNotification>(
          onNotification: _pager.nearEnd,
          child: ListView.builder(
            padding: const EdgeInsets.all(16),
            itemCount: head.length + rows.length + 1,
            itemBuilder: (context, i) {
              if (i < head.length) return head[i];
              if (i == head.length + rows.length) return PagerFooter(_pager, onRetry: _pager.more);
              final l = rows[i - head.length];
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Card(
                  child: ListTile(
                    leading: Avatar(l.displayName),
                    title: Text(l.displayName),
                    subtitle: Row(children: [Flexible(child: CopyPhone(l.phone)), Text(' • ${l.statusLabel}')]),
                    trailing: TextButton(onPressed: () => _reopen(l), child: const Text('إعادته')),
                  ),
                ),
              );
            },
          ),
        );
      }),
    );
  }
}

/// «لا يوجد عمل», with the countdown to the next allowed press. Rebuilds itself each second while it counts down.
class _NoWorkButton extends StatefulWidget {
  const _NoWorkButton({required this.until, required this.done, required this.onPressed});
  final DateTime? until;
  final bool done;
  final VoidCallback onPressed;
  @override
  State<_NoWorkButton> createState() => _NoWorkButtonState();
}

class _NoWorkButtonState extends State<_NoWorkButton> {
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      final until = widget.until;
      if (mounted && until != null && until.isAfter(DateTime.now().subtract(const Duration(seconds: 1)))) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final left = widget.until?.difference(DateTime.now());
    final waiting = left != null && left.inSeconds > 0;
    return OutlinedButton.icon(
      onPressed: widget.done || waiting ? null : widget.onPressed,
      icon: const Icon(Icons.do_not_disturb_on_outlined),
      label: Text(waiting
          ? 'الضغطة التالية بعد ${left.inMinutes.toString().padLeft(2, '0')}:${(left.inSeconds % 60).toString().padLeft(2, '0')}'
          : 'لا يوجد عمل'),
    );
  }
}
