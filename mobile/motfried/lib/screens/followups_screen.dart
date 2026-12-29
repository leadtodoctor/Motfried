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
import '../core/phone_setup.dart';
import 'lead_work_screen.dart';
import 'plan_panel.dart';
import '../core/device_calls.dart';

/// The tabs, in the company's own words. «الخطة العلاجية» is the app's own: a search and a switch, nothing to count.
List<(String, String)> get _tabs => [
      ('scheduled', Session.terms.outcome('follow_up')),
      ('bookings', Session.terms.bookings),
      ('reminders', 'التذكيرات'),
      ('untouched', 'لم يتم التواصل معها'),
      ('examined', Session.terms.outcome('examined')),
      ('plan', Session.terms['plan']),
    ];

/// The lists the server keeps (the plan tab reads its own).
const _serverKinds = ['scheduled', 'bookings', 'reminders', 'untouched', 'examined'];

/// What each tab says when it has nothing.
String _emptyText(String kind) => switch (kind) {
      'scheduled' => 'لا توجد ${Session.terms.followups} في هذه المدة',
      'bookings' => 'لا توجد ${Session.terms.bookings} في هذه المدة',
      'reminders' => 'لا توجد ${Session.terms.bookings} قادمة في هذه المدة',
      'untouched' => 'تمام — لا توجد ${Session.terms.leads} مسحوبة تنتظر أول مكالمة',
      _ => 'لا يوجد شيء هنا',
    };

const _tabIcons = {
  'scheduled': Icons.event_repeat_rounded,
  'bookings': Icons.event_available_rounded,
  'reminders': Icons.notifications_active_rounded,
  'untouched': Icons.phone_disabled_rounded,
  'examined': Icons.medical_services_rounded,
};

/// Everything the rep promised to do: reminders, booked visits to confirm, untouched leads, examined patients.
class FollowUpsScreen extends StatefulWidget {
  const FollowUpsScreen({super.key, this.onChanged, this.onOpenRecent});
  final VoidCallback? onChanged;
  /// «الأحدث»: the rep's own recent calls (the call history tab).
  final VoidCallback? onOpenRecent;
  @override
  State<FollowUpsScreen> createState() => FollowUpsScreenState();
}

class _Row {
  _Row(this.raw) : f = FollowUp(raw);
  final Map<String, dynamic> raw;
  final FollowUp f;
  int? get reminderId => raw['reminderId'] is num ? (raw['reminderId'] as num).toInt() : null;
}

class FollowUpsScreenState extends State<FollowUpsScreen> with WidgetsBindingObserver {
  /// Back from a lead, the open list is where the rep left it, not at its top.
  final _place = ListPlace();
  /// The open list; null is the summary page («تذكيرات المكالمات») the tab opens on.
  String? _kind;
  /// Whether the phone lets the app read its call log: without it a result that needs a real call cannot be recorded.
  bool _callLogOk = true;
  List<_Row> _rows = [];
  FollowUpCounts _counts = FollowUpCounts.empty();
  bool _loading = true;
  /// The open list has come from the server at least once: a later refresh that fails leaves it as it is.
  bool _loaded = false;
  String? _error;
  /// The passed visits / overdue follow-ups at the bottom: folded until opened, so today's work comes first.
  bool _showPast = false;
  /// The original app's filters: a search, the day it is due, the day a booking was made, what is due now only, and
  /// the bookings whose reminder went unanswered.
  String _q = '';
  /// The search box's text, kept here: the box scrolls out of the lazy list (and is rebuilt) without losing it.
  final _qBox = TextEditingController();
  String _when = 'all';
  DateTime? _onDay;
  String _booked = 'any';
  /// «حُجز يوم»: the day picked; the server then sends the bookings made on it, whatever became of them since.
  DateTime? _bookedDay;
  bool _dueOnly = false;
  /// The bookings and the reminders tab read the same bookings: the reminders tab keeps the visits still ahead.
  bool get _bk => _kind == 'bookings' || _kind == 'reminders';
  /// The time filter's label: on the bookings tab it keeps the visits whose time has gone by.
  String get _dueLabel => _kind == 'bookings' ? 'معاده فات' : 'ما حان وقته فقط';
  /// The bookings tab's groups: all of them, the ones with no result for the reminder call yet («لم يتم التذكير»), the
  /// ones whose client answered it («رد»), the ones who did not («لم يرد»), the ones booked today, the visits gone past.
  String _sub = 'all';

  void _resetFilters() {
    _q = '';
    _qBox.clear();
    _when = 'all';
    _onDay = null;
    _booked = 'any';
    _bookedDay = null;
    _dueOnly = false;
    _sub = 'all';
  }

  /// The lead whose place in «تم الكشف» is asked for, until the list has found it.
  final _focus = ValueNotifier<CaseFocus?>(null);
  /// The lead whose place in «متابعة لاحقة» is asked for, until the list has come from the server.
  CaseFocus? _wanted;
  /// The lead found: in «متابعة لاحقة», or in the visits list a company without treatment plans sees in «تم الكشف».
  int? _foundLead;
  final _foundKey = GlobalKey();

  /// Opens «تم الكشف» at [focus]'s place (the «تم الكشف» button on a lead's page).
  void openExamined(CaseFocus focus) {
    _place.forget();
    if (_kind != 'examined') _open('examined');
    _focus.value = focus;
  }

  /// Opens «متابعة لاحقة» at [focus]'s place (the «متابعة لاحقة» button on a lead's page). The list is read afresh with
  /// no search or filter on, so nothing hides the lead.
  void openScheduled(CaseFocus focus) {
    _place.forget();
    _open('scheduled', want: focus);
  }

  /// The list has come: marks the wanted lead's card and scrolls to it, unfolding the late ones when it is among them.
  void _showScheduled(CaseFocus focus) {
    _wanted = null;
    final hit = _rows.where((r) => focus.matches(r.f.leadId, const [])).firstOrNull;
    if (hit == null) {
      toast(context, notInScheduled);
      return;
    }
    setState(() {
      _foundLead = hit.f.leadId;
      if (_atOf(hit)?.isBefore(_dayOf(DateTime.now())) ?? false) _showPast = true;
    });
    scrollToKey(_foundKey);
  }

  /// A card of «متابعة لاحقة», framed when it is the one the rep was brought to.
  Widget _framed(_Row r) => Padding(
        key: r == _foundRow ? _foundKey : null,
        padding: const EdgeInsets.only(bottom: 10),
        child: FoundFrame(on: r == _foundRow, child: _card(r)),
      );

  _Row? get _foundRow => _foundLead == null ? null : _rows.where((r) => r.f.leadId == _foundLead).firstOrNull;

  void _showVisit(CaseFocus focus) {
    final hit = _rows.where((r) => focus.matches(r.f.leadId, const [])).firstOrNull;
    setState(() => _foundLead = hit?.f.leadId);
    if (hit == null) {
      toast(context, notInExamined);
    } else {
      scrollToKey(_foundKey);
    }
  }

  void _open(String? kind, {CaseFocus? want}) {
    _focus.value = null;
    _wanted = want;
    _foundLead = null;
    setState(() {
      _kind = kind;
      _resetFilters();
      _showPast = false;
      _loading = kind != null && _serverKinds.contains(kind);
      _loaded = false;
      _error = null;
      _rows = [];
    });
    reload();
  }

  Future<void> _checkCallLog() async {
    final ok = await DeviceCalls.hasPermission();
    if (mounted && ok != _callLogOk) setState(() => _callLogOk = ok);
  }

  Future<void> _grantCallLog() async {
    final ok = await DeviceCalls.request();
    if (mounted) setState(() => _callLogOk = ok);
    if (!ok && mounted) toast(context, 'لم يُمنح الإذن — يمكنك منحه من إعدادات الهاتف ← التطبيقات ← الأذونات');
  }

  /// The subtitle under the title: the period in force on a dated tab, what the list is on the others.
  String get _subtitle {
    if (_kind == 'plan') return 'ابحث عن ${Terms.al(Session.terms['case'])} وسجّل هل بدأت أم لا';
    if (_kind != 'scheduled' && !_bk) return 'ما ينتظرك الآن';
    if (_dueOnly) return _dueLabel;
    return switch (_when) {
      'today' => 'اليوم',
      'tomorrow' => 'غدًا',
      'week' => 'هذا الأسبوع',
      'day' => _onDay == null ? 'يوم معيّن' : '${_weekdays[_onDay!.weekday - 1]} ${_onDay!.day}/${_onDay!.month}',
      _ => 'الكل',
    };
  }

  static DateTime _dayOf(DateTime d) => DateTime(d.year, d.month, d.day);

  bool _due(_Row r) {
    final f = r.f, now = DateTime.now();
    if (_kind == 'scheduled') return !(_atOf(r)?.isAfter(now) ?? false);
    // «معاده فات»: the visit time has gone by
    if (_bk) return f.visitPassed || !(_atOf(r)?.isAfter(now) ?? true);
    return true;
  }

  /// The client answered the reminder call: whatever he said (أكّد، أجّل، ألغى).
  static bool _answered(FollowUp f) => const ['reminder_confirmed', 'reminder_rescheduled', 'reminder_cancelled'].contains(f.reminderOutcome);
  static bool _noAnswer(FollowUp f) => f.unreachedPending || f.reminderOutcome == 'reminder_no_answer';
  /// Still booked, with no result for the reminder call: in neither «رد» nor «لم يرد».
  static bool _notReminded(FollowUp f) => (f.bookingStatus ?? 'scheduled') == 'scheduled' && !_answered(f) && !_noAnswer(f);

  DateTime? _bookedOn(FollowUp f) => f.bookedAt == null ? null : DateTime.tryParse('${f.bookedAt!.replaceFirst(' ', 'T').replaceAll('Z', '')}Z')?.toLocal();

  /// Whether a booking belongs to one of the bookings tab's groups.
  bool _inSub(String sub, FollowUp f) => switch (sub) {
        'notReminded' => _notReminded(f),
        'answered' => _answered(f),
        'unreached' => _noAnswer(f),
        'bookedToday' => (() {
            final b = _bookedOn(f);
            return b != null && _dayOf(b) == _dayOf(DateTime.now());
          })(),
        'passed' => f.visitPassed,
        _ => true,
      };

  /// Whether a row passes the search and the filters set above the list; [anySub] leaves the group out, to count each.
  bool _passes(_Row r, {bool anySub = false}) {
    final f = r.f;
    if (!searchMatches(_q, [f.leadName, f.altName, f.caseName, f.doctorName, f.bookedByName], [f.leadPhone, f.altPhone, f.whatsappPhone])) return false;
    if (_kind != 'scheduled' && !_bk) return true;
    final at = _atOf(r);
    final today = _dayOf(DateTime.now());
    if (_when != 'all') {
      if (at == null) return false;
      final d = _dayOf(at);
      if (_when == 'today' && d != today) return false;
      if (_when == 'tomorrow' && d != today.add(const Duration(days: 1))) return false;
      if (_when == 'week' && (d.isBefore(today) || !d.isBefore(today.add(const Duration(days: 7))))) return false;
      if (_when == 'day' && _onDay != null && d != _dayOf(_onDay!)) return false;
    }
    if (_kind == 'reminders' && !(at?.isAfter(DateTime.now()) ?? false)) return false;
    if (_kind == 'bookings') {
      if (!anySub && !_inSub(_sub, f)) return false;
    }
    if (_bk) {
      if (_booked != 'any' && _booked != 'day') {
        final b = _bookedOn(f);
        if (b == null) return false;
        final ago = today.difference(_dayOf(b)).inDays;
        if (_booked == 'today' && ago != 0) return false;
        if (_booked == 'yesterday' && ago != 1) return false;
        if (_booked == 'week' && ago > 6) return false;
      }
    }
    if (_dueOnly && !_due(r)) return false;
    return true;
  }

  Widget _fpill(String label, bool selected, VoidCallback onTap, {int? count}) => Padding(
        padding: const EdgeInsetsDirectional.only(end: 8),
        child: FilterPill(label: label, count: count, selected: selected, onTap: onTap),
      );

  Widget _row(List<Widget> pills, {String? title}) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (title != null)
            Padding(
              padding: const EdgeInsetsDirectional.only(start: 4, bottom: 4),
              child: Text(title, style: TextStyle(color: Pal.muted, fontSize: 12, fontWeight: FontWeight.w700)),
            ),
          SizedBox(height: 38, child: ListView(scrollDirection: Axis.horizontal, children: pills)),
        ]),
      );

  /// The filter rows above the list, per tab.
  List<Widget> _filterBar() {
    final out = <Widget>[];
    if (_kind == 'scheduled' || _bk || (_kind == 'untouched' && _rows.isNotEmpty)) {
      out.add(Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: TextField(
          controller: _qBox,
          onChanged: (v) => setState(() => _q = v),
          decoration: InputDecoration(hintText: 'ابحث بالاسم أو الرقم أو اسم ${Terms.al(Session.terms['case'])} أو ${Terms.al(Session.terms.unit)}', prefixIcon: Icon(Icons.search_rounded)),
        ),
      ));
    }
    if (_kind == 'bookings') {
      // each group counts the bookings left by the other filters (e.g. «غدًا»), so the numbers match the list it opens
      final shown = _rows.where((r) => _passes(r, anySub: true)).toList();
      Widget sub(String key, String label) => _fpill(label, _sub == key, () => setState(() => _sub = key), count: shown.where((r) => _inSub(key, r.f)).length);
      out.add(_row(title: 'حالة الحجز', [
        sub('all', 'الكل'),
        sub('notReminded', 'لم يتم التذكير'),
        sub('answered', 'رد'),
        sub('unreached', 'لم يرد'),
        sub('bookedToday', 'حُجز اليوم'),
        sub('passed', 'فات موعدها'),
      ]));
    }
    if (_kind == 'scheduled' || _bk) {
      final dayLabel = _onDay == null ? 'يوم معيّن' : '${_onDay!.day}/${_onDay!.month}';
      out.add(_row(title: _bk ? 'موعد الزيارة' : null, [
        _fpill('الكل', _when == 'all', () => setState(() => _when = 'all')),
        _fpill('اليوم', _when == 'today', () => setState(() => _when = 'today')),
        _fpill('غدًا', _when == 'tomorrow', () => setState(() => _when = 'tomorrow')),
        _fpill('هذا الأسبوع', _when == 'week', () => setState(() => _when = 'week')),
        _fpill(dayLabel, _when == 'day', () async {
          final now = DateTime.now();
          final d = await showDatePicker(context: context, initialDate: _onDay ?? now, firstDate: now.subtract(const Duration(days: 60)), lastDate: now.add(const Duration(days: 180)));
          if (d != null && mounted) setState(() {
                _onDay = d;
                _when = 'day';
              });
        }),
        if (_kind != 'reminders') _fpill(_dueLabel, _dueOnly, () => setState(() => _dueOnly = !_dueOnly)),
      ]));
    }
    if (_bk) {
      out.add(_row(title: 'تاريخ الحجز', [
        _fpill('كل ${Session.terms.bookings}', _booked == 'any', () => _setBooked('any')),
        // on the bookings tab «حُجز اليوم» is one of the groups above
        if (_kind != 'bookings') _fpill('حُجز اليوم', _booked == 'today', () => _setBooked('today')),
        _fpill('حُجز أمس', _booked == 'yesterday', () => _setBooked('yesterday')),
        _fpill('حُجز هذا الأسبوع', _booked == 'week', () => _setBooked('week')),
        if (_kind == 'bookings')
          _fpill(_booked == 'day' && _bookedDay != null ? 'حُجز يوم ${_bookedDay!.day}/${_bookedDay!.month}/${_bookedDay!.year}' : 'حُجز يوم…', _booked == 'day', () async {
            final now = DateTime.now();
            final d = await showDatePicker(context: context, helpText: 'اليوم الذي حُجز فيه', initialDate: _bookedDay ?? now, firstDate: DateTime(now.year - 3), lastDate: now);
            if (d == null || !mounted) return;
            setState(() {
              _booked = 'day';
              _bookedDay = d;
              _sub = 'all';
              _loading = true;
              _loaded = false;
              _rows = [];
            });
            reload();
          }),
      ]));
    }
    return out;
  }

  /// Leaving «حُجز يوم» brings the bookings tab back to the bookings still waiting, so the list is asked for again.
  void _setBooked(String v) {
    final wasDay = _booked == 'day';
    setState(() {
      _booked = v;
      _bookedDay = null;
      if (wasDay) {
        _loading = true;
        _loaded = false;
        _rows = [];
      }
    });
    if (wasDay) reload();
  }

  /// A follow-up's time comes as a UTC stamp, a booking's as the clinic's wall time.
  DateTime? _atOf(_Row r) {
    final s = r.f.at;
    if (s.isEmpty) return null;
    if (_kind == 'scheduled') return DateTime.tryParse('${s.replaceFirst(' ', 'T').replaceAll('Z', '')}Z')?.toLocal();
    return parseWall(s.replaceAll('Z', ''));
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _checkCallLog();
    reload();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _dueTimer?.cancel();
    _place.dispose();
    _focus.dispose();
    _qBox.dispose();
    super.dispose();
  }

  /// Reads the counts and the open list again. The live line and the slow poll call it on their own, also in the middle of
  /// a call, when the phone often has no data: once the list is on screen, such a failure changes nothing on it. (It used
  /// to put the error in place of «تم الكشف»'s plan panel with the bare visits under it, and the panel came back later
  /// from its top, its tab, search and filters lost.) [pulled]: the rep asked for it, so a failure is said.
  Future<void> reload({bool pulled = false}) async {
    _checkCallLog();
    final kind = _kind;
    final withRows = kind != null && _serverKinds.contains(kind);
    // an answer asked for before the lead was wanted may be from before it was postponed
    final want = _wanted;
    try {
      final r = await Future.wait([Api.get('/my/followups/counts'), if (withRows) Api.get('/my/followups?kind=${kind == 'reminders' ? 'bookings' : kind}${kind == 'bookings' && _booked == 'day' && _bookedDay != null ? '&bookedOn=${_ymd(_bookedDay!)}' : ''}${kind == 'scheduled' ? '&limit=500' : ''}')]);
      if (!mounted || kind != _kind) return;
      setState(() {
        if (withRows) {
          final rows = ((r[1]['items'] as List?) ?? const []).map((e) => _Row(Map<String, dynamic>.from(e as Map))).toList();
          // the server sends them by time, earliest first (the visits done, the most recent first); the app shows them
          // in the rep's chosen order
          _rows = Session.inOrder('followups-$kind', kind == 'examined' ? rows.reversed : rows);
          _loaded = true;
        }
        _counts = FollowUpCounts(r[0]);
        _loading = false;
        _error = null;
      });
      if (want != null && identical(want, _wanted)) _showScheduled(want);
      _watchNextDue();
      widget.onChanged?.call();
    } catch (e) {
      if (!mounted || kind != _kind) return;
      if (_loaded || !withRows) {
        if (pulled) toast(context, errorText(e));
        return;
      }
      setState(() {
        _loading = false;
        _error = errorText(e);
      });
    }
  }

  /// Fires when the next follow-up's time comes, so its card changes colour while the list is open.
  Timer? _dueTimer;

  void _watchNextDue() {
    _dueTimer?.cancel();
    _dueTimer = null;
    if (_kind != 'scheduled') return;
    final now = DateTime.now();
    DateTime? next;
    for (final r in _rows) {
      final at = _atOf(r);
      if (at != null && at.isAfter(now) && (next == null || at.isBefore(next))) next = at;
    }
    // a later day is read again when the list is next opened or refreshed
    if (next == null || next.difference(now) > const Duration(days: 1)) return;
    _dueTimer = Timer(next.difference(now) + const Duration(seconds: 1), () {
      if (!mounted) return;
      setState(() {});
      _watchNextDue();
    });
  }

  static String _ymd(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  int? _count(String k) => switch (k) { 'scheduled' => _counts.scheduled, 'bookings' => _counts.bookings, 'untouched' => _counts.untouched, 'reminders' => _counts.reminders, 'examined' => _counts.examined, _ => null };

  Future<void> _run(Future<dynamic> Function() f, String ok) async {
    try {
      await f();
      if (mounted) toast(context, ok);
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    reload();
  }

  /// The reminder call's outcome (أكّد / لم يرد / أجّل / ألغى). When the server asks for a real call first, the rep can
  /// record that the client answered in writing.
  /// A postponement, once saved, opens the lead's page.
  Future<void> _reminderOutcome(FollowUp f, String outcome) async {
    if (!requireWork(context) || f.bookingId == null) return;
    String? resched;
    if (outcome == 'reminder_rescheduled') {
      final at = await pickSlot(context, title: 'الموعد الجديد', leadId: f.leadId);
      if (at == null || !mounted) return;
      resched = wall(at);
    }
    if (outcome == 'reminder_cancelled') {
      final name = f.caseName ?? f.leadName;
      if (!await confirm(context, 'ألغى ${Terms.al(Session.terms.booking)}؟', '${Session.terms.booking} $name سيُلغى من النظام ويختفي من ${Session.terms.bookings}. لا يمكن التراجع عن هذه الخطوة.', yes: 'ألغى ${Terms.al(Session.terms.booking)}')) return;
    }
    final body = {'outcome': outcome, if (resched != null) 'rescheduledTo': resched};
    var saved = false;
    try {
      await Api.post('/bookings/${f.bookingId}/reminder-call', body);
      saved = true;
      if (mounted) toast(context, _reminderDone[outcome] ?? 'تم التسجيل ✓');
    } on ApiException catch (e) {
      if (e.code == 'NEEDS_REAL_CALL' && mounted) {
        final w = await askWrittenContact(context, f.caseName ?? f.leadName);
        if (w != null) {
          try {
            await Api.post('/bookings/${f.bookingId}/reminder-call', {...body, 'contactedVia': w.$1, 'contactNote': w.$2});
            saved = true;
            if (mounted) toast(context, _reminderDone[outcome] ?? 'تم التسجيل ✓');
          } catch (e2) {
            if (mounted) toast(context, errorText(e2));
          }
        }
      } else if (mounted) {
        toast(context, e.message);
      }
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    reload();
    // once the new time is saved, the lead's page opens so the rep goes on with it from there
    if (saved && resched != null && mounted) await _openLead(f);
  }

  Future<void> _openLead(FollowUp f) => _place.open(context, LeadWorkScreen(leadId: f.leadId), reload: reload);

  static Map<String, String> get _reminderDone => {
    'reminder_confirmed': 'سُجّل: أكّد الحضور ✓',
    'reminder_no_answer': 'سُجّل: لم يرد ✓ — تجده في «لم يرد»',
    'reminder_cancelled': 'سُجّل: ألغى ${Terms.al(Session.terms.booking)} ✓',
    'reminder_rescheduled': 'سُجّل: تأجّل الموعد ✓',
  };

  static Map<String, String> get _reminderSettled => {
    'reminder_confirmed': 'أكّد الموعد',
    'reminder_no_answer': 'لم يرد — اتصل به مرة أخرى',
    'reminder_cancelled': 'ألغى الموعد',
    'reminder_rescheduled': 'أجّل الموعد',
  };

  /// The reminder call's result in one word, for a visit whose time has passed.
  String _reminderWord(FollowUp f) => switch (f.reminderOutcome) {
        'reminder_confirmed' => 'أكّد الحضور',
        'reminder_rescheduled' => 'أجّل الموعد',
        'reminder_cancelled' => 'ألغى',
        'reminder_no_answer' => f.noAnswerCount >= 2 ? 'لم يرد (${f.noAnswerCount} مرات)' : 'لم يرد',
        _ => 'لم تتم',
      };

  Color _reminderColor(FollowUp f) => switch (f.reminderOutcome) {
        'reminder_confirmed' => Pal.teal,
        'reminder_rescheduled' => Pal.accent,
        'reminder_cancelled' => Pal.error,
        'reminder_no_answer' => Pal.warn,
        _ => Pal.muted,
      };

  /// «تم الكشف» / «بدأ الخطة العلاجية» on a follow-up: the client came without a booking. The rep picks the day it
  /// happened (today or earlier) and the visit is saved as examined on that day; with the plan, the plan is started on it too.
  Future<void> _visitFromFollowUp(FollowUp f, {required bool plan}) async {
    if (!requireWork(context)) return;
    final now = DateTime.now();
    final name = f.caseName ?? (f.leadName.isEmpty ? Session.terms.client : f.leadName);
    final day = await showDatePicker(
      context: context,
      helpText: plan ? 'يوم ${Terms.al(Session.terms.visit)} الذي بدأ فيه ${Session.terms['plan']}' : 'اليوم الذي تم فيه ${Terms.al(Session.terms.visit)}',
      initialDate: now,
      firstDate: DateTime(now.year - 3, now.month, now.day + 1),
      lastDate: now,
    );
    if (day == null || !mounted) return;
    final today = day.year == now.year && day.month == now.month && day.day == now.day;
    // a day only: noon for a day gone by, a minute ago for today (the server takes no time ahead of now)
    final at = today ? now.subtract(const Duration(minutes: 1)) : DateTime(day.year, day.month, day.day, 12);
    final dayText = '${day.day}/${day.month}/${day.year}';
    final ok = await confirm(
      context,
      plan ? 'بدأ ${Session.terms['plan']}؟' : '${Session.terms['attended']}؟',
      plan
          ? 'يعني أن $name حضر إلى ${Terms.al(Session.terms['place'])} يوم $dayText وبدأ ${Session.terms['plan']}. يُسجّل باسمك ويُحتسب في حساب ${Terms.al(Session.terms['place'])}، ولا يمكن التراجع عنه من التطبيق.'
          : 'يعني أن $name حضر إلى ${Terms.al(Session.terms['place'])} يوم $dayText وتم ${Terms.al(Session.terms.visit)} عليه. يُسجّل باسمك ولا يمكن التراجع عنه من التطبيق.',
      yes: plan ? 'نعم، بدأ ${Session.terms['plan']}' : 'نعم، ${Session.terms['attended']}',
    );
    if (!ok || !mounted) return;
    int? doctorId;
    for (var round = 0; round < 2; round++) {
      try {
        final r = await Api.post('/bookings/past-visit', {
          'leadId': f.leadId,
          'visitedAt': wall(at),
          if (doctorId != null) 'doctorId': doctorId,
          if (plan) 'planStarted': true,
        });
        if (!mounted) return;
        final planError = r['planError'];
        if (plan && r['planStarted'] != true) {
          toast(context, 'سُجّل ${Terms.al(Session.terms.visit)} يوم $dayText ✓ — لكن لم يُسجَّل بدء ${Terms.al(Session.terms['plan'])}${planError == null ? '' : ': $planError'}');
        } else {
          toast(context, plan ? 'سُجّل ${Terms.al(Session.terms.visit)} وبدء ${Terms.al(Session.terms['plan'])} يوم $dayText ✓' : 'سُجّل ${Terms.al(Session.terms.visit)} يوم $dayText ✓');
        }
        break;
      } catch (e) {
        // a lead of a several-doctor campaign: the doctor (branch) is asked once, then the visit is sent again
        if (round == 0 && e is ApiException && e.code == 'DOCTOR_REQUIRED' && mounted) {
          doctorId = await _pickDoctor(f.leadId);
          if (doctorId != null) continue;
          return;
        }
        if (mounted) toast(context, errorText(e));
        break;
      }
    }
    reload();
    widget.onChanged?.call();
  }

  Future<int?> _pickDoctor(int leadId) async {
    try {
      final r = await Api.get('/leads/$leadId/booking-doctors');
      final docs = ((r['doctors'] as List?) ?? const []).map((e) => Service(Map<String, dynamic>.from(e as Map))).toList();
      if (!mounted || docs.isEmpty) return null;
      if (docs.length == 1) return docs.first.id;
      return await showDialog<int>(
        context: context,
        builder: (d) => SimpleDialog(
          title: const Text('عند أي طبيب تم؟'),
          children: [for (final doc in docs) SimpleDialogOption(onPressed: () => Navigator.pop(d, doc.id), child: Text(doc.name))],
        ),
      );
    } catch (e) {
      if (mounted) toast(context, errorText(e));
      return null;
    }
  }

  Future<void> _attendance(FollowUp f, bool attended) async {
    if (!requireWork(context)) return;
    final name = f.caseName ?? f.leadName;
    final ok = await confirm(
      context,
      attended ? '${Session.terms['attended']}؟' : 'لم يحضر؟',
      attended
          ? 'يعني أن $name حضر إلى ${Terms.al(Session.terms['place'])} وتم ${Terms.al(Session.terms.visit)} عليه. يُسجّل باسمك ويظهر في صفحة ${Terms.al(Session.terms['place'])} ولوحة التحكم، ولا يمكن التراجع عنه من التطبيق.'
          : 'يعني أن $name لم يحضر في موعده. يُسجّل باسمك ويظهر في صفحة ${Terms.al(Session.terms['place'])} ولوحة التحكم، ولا يمكن التراجع عنه من التطبيق.',
      yes: attended ? 'نعم، ${Session.terms['attended']}' : 'نعم، لم يحضر',
    );
    if (!ok) return;
    return _run(() => Api.post('/bookings/${f.bookingId}/attendance', {'attended': attended}), attended ? 'سُجّل ${Terms.al(Session.terms.visit)} ✓ — ستراه ${Terms.al(Session.terms['place'])}' : 'سُجّل أن ${Terms.al(Session.terms.client)} لم يحضر');
  }

  Future<void> _rename(FollowUp f) async {
    if (!requireWork(context)) return;
    final c = TextEditingController(text: f.caseName ?? '');
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        backgroundColor: Pal.high,
        title: Text('اسم ${Terms.al(Session.terms['case'])}'),
        content: TextField(controller: c, decoration: const InputDecoration(labelText: 'اسم من سيُكشف عليه')),
        actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('إلغاء')), TextButton(onPressed: () => Navigator.pop(d, true), child: const Text('حفظ'))],
      ),
    );
    if (ok == true) await _run(() => Api.patch('/bookings/${f.bookingId}/case-name', {'caseName': c.text.trim()}), 'عُدّل اسم ${Terms.al(Session.terms['case'])} ✓');
  }

  /// The company's «نص مكالمة التذكير», filled for this booking, to the clipboard.
  Future<void> _copyReminderText(FollowUp f) async {
    try {
      final r = await Api.get('/leads/${f.leadId}/message/reminder_call_script');
      final text = '${r['text'] ?? ''}'.trim();
      if (!mounted) return;
      if (text.isEmpty) {
        toast(context, 'لا يوجد نص للتذكير — راجع قالب «نص مكالمة التذكير» في لوحة التحكم');
      } else {
        await copy(context, text);
      }
    } catch (e) {
      if (mounted) toast(context, 'لا يوجد نص للتذكير — راجع قالب «نص مكالمة التذكير» في لوحة التحكم');
    }
  }

  /// WhatsApp with the doctor's ready reminder message written in (an empty chat when there is none). Opening it marks
  /// the reminder message as sent («أُرسلت رسالة التذكير ✓», logged on the booking), as the card's own link does.
  Future<void> _whatsappReminder(FollowUp f) async {
    final nums = followUpNumbers(f, whatsapp: true);
    final to = await pickNumber(context, nums, whatsapp: true);
    if (to == null || !mounted) return;
    String? text;
    try {
      final r = await Api.get('/leads/${f.leadId}/doctor-messages');
      final msgs = ((r['messages'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
      final m = msgs.where((m) => '${m['title']}'.contains('تذكير')).firstOrNull ?? msgs.where((m) => '${m['text']}'.contains('نذكّر')).firstOrNull;
      text = m == null ? null : '${m['text'] ?? ''}';
    } catch (_) {}
    if (!mounted) return;
    if (text == null) toast(context, 'لا توجد رسالة تذكير جاهزة لهذا ${Session.terms.unit} — فُتحت المحادثة فارغة');
    await openWhatsapp(context, to, text: text);
    if (f.reminderMessageAt == null && f.bookingId != null && Session.canWork && mounted) {
      await _run(() => Api.post('/bookings/${f.bookingId}/reminder-message'), 'سُجّل أن رسالة التذكير أُرسلت ✓');
    }
  }

  Widget _pill(String label, VoidCallback onTap, {Color? color, bool filled = false}) => filled
      ? FilledButton(onPressed: Session.canWork ? onTap : null, style: FilledButton.styleFrom(minimumSize: const Size(0, 40), padding: const EdgeInsets.symmetric(horizontal: 14)), child: Text(label))
      : OutlinedButton(
          onPressed: Session.canWork ? onTap : null,
          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 40), padding: const EdgeInsets.symmetric(horizontal: 14)),
          child: Text(label, style: color == null ? null : TextStyle(color: color)),
        );

  String _stampText(String? s) {
    if (s == null || s.isEmpty) return '';
    final utc = DateTime.tryParse('${s.replaceFirst(' ', 'T').replaceAll('Z', '')}Z');
    return utc == null ? s : prettyDate(utc.toLocal());
  }

  static const _noShowColor = Color(0xFFB794F6);

  /// A booking's state as a color and a word: the whole card wears it, so the list reads at a glance. One with no result
  /// for the reminder call wears none, its call due or its visit gone past alike: it looked like «لم يرد».
  (Color, String)? _bookingLook(FollowUp f) {
    if (f.bookingId == null) return null;
    switch (f.bookingStatus ?? f.status) {
      case 'cancelled':
        return (Pal.error, 'لغى');
      case 'no_show':
        return (_noShowColor, 'لم يحضر');
      case 'examined':
        return (Pal.teal, '${Session.terms['attended']}');
    }
    if (_notReminded(f)) return null;
    if (f.visitPassed) return (Pal.primary, 'فات الموعد — سجّل الحضور');
    return switch (f.reminderOutcome) {
      'reminder_confirmed' => (Pal.teal, 'أكّد'),
      'reminder_rescheduled' => (Pal.accent, 'آجل'),
      'reminder_no_answer' => (Pal.warn, 'لم يرد'),
      'reminder_cancelled' => (Pal.error, 'لغى'),
      _ => null,
    };
  }

  /// A postponed client's frame: the rep owes them a call. One colour while its time is still ahead, a stronger one
  /// once it has come. The server keeps the booked and the examined off this list; one that is still here because its
  /// booking is with another rep owes no call, unless the system itself set the reminder.
  (Color, String)? _followUpLook(_Row r) {
    if (_atOf(r) == null) return null;
    const settled = ['booked', 'examined', 'not_interested', 'unreachable', 'won'];
    if (settled.contains(r.f.status) && r.f.reminderReasonLabel == null) return null;
    return _due(r) ? (Pal.warn, 'حان موعد الاتصال') : (Pal.accent, 'لم يحن موعد الاتصال بعد');
  }

  /// What each card color means, above the bookings.
  Widget _colorLegend() {
    Widget dot(Color c, String label) => Row(mainAxisSize: MainAxisSize.min, children: [
          Container(width: 10, height: 10, decoration: BoxDecoration(color: c, shape: BoxShape.circle)),
          const SizedBox(width: 4),
          Text(label, style: TextStyle(color: Pal.muted, fontSize: 12)),
        ]);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Wrap(spacing: 12, runSpacing: 6, children: [
        dot(Pal.teal, 'أكّد'),
        dot(Pal.accent, 'آجل'),
        dot(Pal.warn, 'لم يرد'),
        dot(Pal.error, 'لغى'),
        dot(_noShowColor, 'لم يحضر'),
        dot(Pal.primary, 'فات الموعد'),
      ]),
    );
  }

  Widget _card(_Row row) {
    final f = row.f;
    final look = _bk
        ? _bookingLook(f)
        : switch (_kind) {
            'scheduled' => _followUpLook(row),
            // pulled before today and never called: the first call is owed now
            'untouched' => (Pal.warn, 'حان موعد الاتصال'),
            _ => null,
          };
    final at = _atOf(row);
    final isBooking = f.bookingId != null;
    // a booking examined, missed or cancelled since (only «حُجز يوم» lists those): shown, with nothing left to record on it
    final closed = isBooking && f.bookingStatus != null && f.bookingStatus != 'scheduled';
    final callable = Session.callOpen;
    Future<void> call() async {
      if (!callable) {
        toast(context, Session.closedHoursText);
        return;
      }
      // the rep picks the number when the client has more than one; no sheet after the call: the rep presses the result
      // on the card themselves
      final to = await pickNumber(context, followUpNumbers(f));
      if (to != null && mounted) dial(context, to);
    }
    final settled = f.reminderOutcome == null ? null : _reminderSettled[f.reminderOutcome];
    return Card(
      color: look == null ? null : Color.alphaBlend(look.$1.withValues(alpha: 0.13), Pal.card),
      shape: look == null ? null : RoundedRectangleBorder(borderRadius: BorderRadius.circular(18), side: BorderSide(color: look.$1.withValues(alpha: 0.7), width: 1.5)),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (look != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Chip2(look.$2, color: look.$1)),
          InkWell(
            onTap: () => _openLead(f),
            child: Row(children: [
              Avatar(f.caseName ?? f.leadName),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(f.caseName ?? (f.leadName.isEmpty ? 'بدون اسم' : f.leadName), style: const TextStyle(fontWeight: FontWeight.w700)),
                  CopyPhone(f.leadPhone),
                  if (at != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Row(children: [
                        Icon(Icons.schedule_rounded, size: 14, color: Pal.primary),
                        const SizedBox(width: 4),
                        Flexible(child: Text(prettyDate(at), style: TextStyle(color: Pal.primary, fontSize: 13, fontWeight: FontWeight.w700))),
                      ]),
                    ),
                ]),
              ),
              IconButton.filledTonal(
                style: IconButton.styleFrom(backgroundColor: (callable ? Pal.teal : Pal.muted).withValues(alpha: 0.15)),
                onPressed: call,
                icon: Icon(Icons.call_rounded, color: callable ? Pal.teal : Pal.muted),
              ),
              IconButton.filledTonal(
                style: IconButton.styleFrom(backgroundColor: Pal.whatsapp.withValues(alpha: 0.15)),
                onPressed: () => isBooking && !closed && _bk && !f.visitPassed ? _whatsappReminder(f) : whatsappClient(context, followUpNumbers(f, whatsapp: true)),
                icon: const Icon(Icons.chat_rounded, color: Pal.whatsapp),
              ),
            ]),
          ),
          const SizedBox(height: 6),
          Wrap(spacing: 6, runSpacing: 4, children: [
            // the doctor and the service on every card, booking or not, so the lead need not be opened to know them
            if ([f.doctorName, f.serviceName].any((x) => x != null)) Chip2([f.doctorName, f.serviceName].whereType<String>().join(' — ')),
            if (f.reminderReasonLabel != null) Chip2(f.reminderReasonLabel!, color: Pal.warn),
            if (f.bookedByName != null) Chip2('محوّل من ${f.bookedByName}', color: Pal.accent),
            if (_kind == 'untouched' && f.callsLeftToday != null) Chip2(f.callsLeftToday! > 0 ? 'بقي ${f.callsLeftToday} مكالمة اليوم' : 'انتهت مكالمات اليوم', color: Pal.muted),
          ]),
          if (f.notes != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(f.notes!, style: TextStyle(color: Pal.muted, fontSize: 13))),
          if (isBooking && !closed && _bk) ...[
            const SizedBox(height: 6),
            // what was booked, beside «تم الكشف», so the lead's history need not be opened to know it
            if ((f.bookingServiceName ?? f.serviceName) != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text('${Session.terms.booking}: ${f.bookingServiceName ?? f.serviceName}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
              ),
            if (f.visitPassed) ...[
              Text(f.resultOverdue ? 'فات الموعد ولم يُسجَّل الحضور' : 'اليوم — سجّله حين تعرف من ${Terms.al(Session.terms['place'])}', style: TextStyle(color: Pal.warn, fontSize: 12, fontWeight: FontWeight.w600)),
              // what the reminder call before the visit came to, so the rep knows who they are calling now
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  'مكالمة التذكير: ${_reminderWord(f)}${f.reminderCallAt == null || f.reminderOutcome == null ? '' : ' · ${_stampText(f.reminderCallAt)}'}',
                  style: TextStyle(color: _reminderColor(f), fontSize: 12, fontWeight: FontWeight.w700),
                ),
              ),
              const SizedBox(height: 6),
              Wrap(spacing: 8, runSpacing: 8, children: [
                _pill('${Session.terms['attended']}', () => _attendance(f, true), color: Pal.teal),
                _pill('لم يحضر', () => _attendance(f, false), color: Pal.warn),
                _pill('تأجيل الموعد', () => _reminderOutcome(f, 'reminder_rescheduled'), color: Pal.accent),
                _pill('إلغاء', () => _reminderOutcome(f, 'reminder_cancelled'), color: Pal.error),
              ]),
            ] else ...[
              if (f.reminderDueAt != null && settled == null)
                Text(f.reminderLate ? '⚠ مكالمة التذكير تأخرت — كانت ${prettyDate(parseWall(f.reminderDueAt!) ?? DateTime.now())}' : 'مكالمة التذكير: ${prettyDate(parseWall(f.reminderDueAt!) ?? DateTime.now())}',
                    style: TextStyle(color: f.reminderLate ? Pal.error : Pal.muted, fontSize: 12, fontWeight: FontWeight.w600)),
              if (settled != null)
                Text('$settled ✓${f.reminderCallAt == null ? '' : ' · ${_stampText(f.reminderCallAt)}'}', style: TextStyle(color: Pal.teal, fontSize: 12, fontWeight: FontWeight.w600)),
              if (f.unreachedPending)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'لم يرد — المحاولة الثانية: ${f.noAnswerCount >= 2 ? 'الرنّة ✓' : 'اتصل به مرة أخرى واضغط «لم يرد» إن لم يرد'} · ${f.unreachedMessageSent ? 'الواتساب ✓' : 'أرسل له واتساب'}',
                    style: TextStyle(color: Pal.warn, fontSize: 12),
                  ),
                ),
              const SizedBox(height: 6),
              Wrap(spacing: 8, runSpacing: 8, children: [
                // people turn up early: «تم الكشف» is there before the visit's time as well
                _pill('${Session.terms['attended']}', () => _attendance(f, true), color: Pal.teal),
                _pill('أكّد', () => _reminderOutcome(f, 'reminder_confirmed'), color: Pal.teal),
                _pill('لم يرد', () => _reminderOutcome(f, 'reminder_no_answer')),
                _pill('أجّل', () => _reminderOutcome(f, 'reminder_rescheduled')),
                _pill('ألغى', () => _reminderOutcome(f, 'reminder_cancelled'), color: Pal.error),
              ]),
              const SizedBox(height: 6),
              Wrap(spacing: 4, runSpacing: 0, crossAxisAlignment: WrapCrossAlignment.center, children: [
                TextButton.icon(onPressed: () => _copyReminderText(f), icon: const Icon(Icons.copy_rounded, size: 16), label: const Text('نسخ نص التذكير')),
                if (f.reminderMessageAt != null)
                  Padding(padding: const EdgeInsets.symmetric(horizontal: 8), child: Text('📨 أُرسلت رسالة التذكير ✓', style: TextStyle(color: Pal.teal, fontSize: 12, fontWeight: FontWeight.w600)))
                else
                  TextButton(
                    onPressed: Session.canWork ? () => _run(() => Api.post('/bookings/${f.bookingId}/reminder-message'), 'سُجّل أن رسالة التذكير أُرسلت ✓') : null,
                    child: const Text('📨 أرسلت رسالة التذكير؟ علّم هنا'),
                  ),
                TextButton(onPressed: Session.canWork ? () => _rename(f) : null, child: Text('اسم ${Terms.al(Session.terms['case'])}')),
              ]),
            ],
          ],
          if (_kind == 'scheduled' && !isBooking) ...[
            const SizedBox(height: 8),
            // the client came without a booking: the day is picked from a calendar, today or earlier
            Wrap(spacing: 8, runSpacing: 8, children: [
              _pill('${Session.terms['attended']}', () => _visitFromFollowUp(f, plan: false), color: Pal.teal),
              if (Session.planFollowup) _pill('بدأ ${Session.terms['plan']}', () => _visitFromFollowUp(f, plan: true), color: Pal.accent),
            ]),
          ],
          if (_kind == 'scheduled' && row.reminderId != null)
            Align(
              alignment: AlignmentDirectional.centerEnd,
              child: TextButton(
                onPressed: Session.canWork
                    ? () async {
                        if (!await confirm(context, 'إلغاء التذكير؟', 'تذكير ${f.leadName} سيُحذف من النظام ولن يرن على الهاتف. يمكنك إنشاء تذكير جديد في أي وقت.', yes: 'إلغاء التذكير')) return;
                        await _run(() async {
                          final r = await Api.delete('/reminders/${row.reminderId}');
                          PhoneSetup.refreshAlarms();
                          return r;
                        }, 'أُلغي التذكير ✓');
                      }
                    : null,
                child: Text('إلغاء التذكير', style: TextStyle(color: Pal.error)),
              ),
            ),
        ]),
      ),
    );
  }

  static const _weekdays = ['الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'];
  static const _monthNames = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  String _dayLabel(DateTime d, DateTime today) {
    final diff = DateTime(d.year, d.month, d.day).difference(today).inDays;
    final date = '${_weekdays[d.weekday - 1]} ${d.day} ${_monthNames[d.month - 1]}';
    if (diff == 0) return 'اليوم — $date';
    if (diff == 1) return 'غدًا — $date';
    return date;
  }

  /// Bookings and follow-ups in order: upcoming ones by day (today, tomorrow, then each date), earliest first; the ones
  /// whose time has passed in their own folded section at the end (visits waiting for attendance, late follow-ups).
  /// «لم يتم التذكير» and «فات موعدها» fold nothing: each shows all it counts.
  List<Widget> _byDay() {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final dated = [
      for (final r in _rows)
        if (_passes(r)) (r, _atOf(r)),
    ];
    final past = <(_Row, DateTime?)>[];
    final upcoming = <(_Row, DateTime?)>[];
    for (final x in dated) {
      final passed = _bk ? (_sub != 'passed' && _sub != 'notReminded' && !_dueOnly) && (x.$1.f.visitPassed || (x.$2 != null && x.$2!.isBefore(now))) : (x.$2 != null && x.$2!.isBefore(today));
      (passed ? past : upcoming).add(x);
    }
    int byTime((_Row, DateTime?) a, (_Row, DateTime?) b) => (a.$2 ?? DateTime(9999)).compareTo(b.$2 ?? DateTime(9999));
    // by time in the rep's chosen order: oldest first (the default) puts the nearest appointment ahead at the top
    int order((_Row, DateTime?) a, (_Row, DateTime?) b) => Session.newestFirstIn('followups-$_kind') ? byTime(b, a) : byTime(a, b);
    upcoming.sort(order);
    past.sort(order);
    final out = <Widget>[];
    var i = 0;
    String? day;
    for (final (r, at) in upcoming) {
      final label = at == null ? 'بدون موعد' : _dayLabel(at, today);
      if (label != day) {
        day = label;
        out.add(SectionTitle(label));
      }
      out.add(Reveal(delay: staggerDelay(i++), child: _framed(r)));
    }
    if (dated.isEmpty && _rows.isNotEmpty) {
      out.add(EmptyBox(_sub == 'notReminded' ? 'كل ${Session.terms.bookings} هنا سُجّلت نتيجة تذكيرها ✓' : _sub == 'unreached' ? 'لا توجد ${Session.terms.bookings} لم يرد أصحابها' : _sub == 'answered' ? 'لا توجد ${Session.terms.bookings} رد أصحابها' : _sub == 'bookedToday' ? 'لم يُحجز اليوم شيء' : _sub == 'passed' ? 'لا توجد ${Session.terms.bookings} فات موعدها دون تسجيل ✓' : 'لا توجد نتائج مطابقة'));
      return out;
    }
    if (upcoming.isEmpty && past.isNotEmpty) out.add(EmptyBox(_bk ? 'لا توجد ${Session.terms.bookings} قادمة' : 'لا توجد مهام قادمة'));
    if (past.isNotEmpty) {
      out.add(Padding(
        padding: const EdgeInsets.only(top: 14),
        child: Material(
          color: Pal.card,
          borderRadius: BorderRadius.circular(16),
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () => setState(() => _showPast = !_showPast),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              child: Row(children: [
                Icon(Icons.history_rounded, color: Pal.warn, size: 20),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    _bk ? 'مواعيد فاتت وتحتاج تسجيل الحضور (${past.length})' : 'متأخرة عن موعدها (${past.length})',
                    style: TextStyle(fontWeight: FontWeight.w700, color: Pal.heading),
                  ),
                ),
                Icon(_showPast ? Icons.expand_less_rounded : Icons.expand_more_rounded, color: Pal.muted),
              ]),
            ),
          ),
        ),
      ));
      // nothing ahead: the past ones are the whole list, so they show without a tap
      if (_showPast || upcoming.isEmpty) {
        out.add(const SizedBox(height: 10));
        for (final (r, _) in past) out.add(_framed(r));
      }
    }
    return out;
  }

  /// The summary the tab opens on: each list with how many are in it, and «الأحدث» beside it.
  List<Widget> _hub() => [
        ScreenHeader('تذكيرات المكالمات', subtitle: 'كل ما ينتظرك'),
        _Segmented(left: 'تذكيرات', right: 'الأحدث', onRight: widget.onOpenRecent),
        const SizedBox(height: 16),
        for (final (i, t) in _tabs.where((t) => _serverKinds.contains(t.$1)).indexed)
          Reveal(
            delay: staggerDelay(i),
            child: Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: _HubRow(icon: _tabIcons[t.$1]!, label: t.$2, count: _count(t.$1) ?? 0, onTap: () => _open(t.$1)),
            ),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 6, 4, 0),
          child: Text('كل رقم هو عدد ما ستجده عند فتح القائمة — ما فات وما هو قادم.', style: TextStyle(color: Pal.muted, fontSize: 12)),
        ),
      ];

  /// The notice shown while the phone does not let the app read its call log.
  Widget _callLogNotice() => Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(color: Pal.warn.withValues(alpha: 0.10), borderRadius: BorderRadius.circular(18), border: Border.all(color: Pal.warn.withValues(alpha: 0.35))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(Icons.phonelink_lock_rounded, color: Pal.warn, size: 22),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'لتسجيل «مهتم» أو «غير مهتم» أو «متابعة» أو ${Session.terms.booking}، يتحقق النظام من أنك اتصلت ب${Terms.al(Session.terms.client)} فعلًا، وهذا يحتاج إذن قراءة سجل المكالمات.',
                style: TextStyle(color: Pal.heading, height: 1.5),
              ),
            ),
          ]),
          const SizedBox(height: 12),
          Align(alignment: AlignmentDirectional.centerStart, child: FilledButton(onPressed: _grantCallLog, child: const Text('إعطاء الإذن'))),
        ]),
      );

  /// One open list: its title with a way back, the tabs, the filters and the rows.
  List<Widget> _list() {
    final kind = _kind!;
    final dated = kind == 'scheduled' || kind == 'bookings' || kind == 'reminders';
    return [
      Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Row(children: [
          IconButton.filledTonal(onPressed: () => _open(null), icon: const Icon(Icons.arrow_back_rounded), tooltip: 'رجوع'),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(Session.terms.followups, style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800, color: Pal.heading, height: 1.15)),
              AnimatedSwitcher(
                duration: const Duration(milliseconds: 200),
                child: Text(_subtitle, key: ValueKey(_subtitle), style: TextStyle(color: Pal.muted, fontSize: 13)),
              ),
            ]),
          ),
        ]),
      ),
      SizedBox(
        height: 44,
        child: ListView(scrollDirection: Axis.horizontal, children: [
          for (final t in _tabs)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: 8),
              child: FilterPill(label: t.$2, count: _count(t.$1), selected: kind == t.$1, onTap: () {
                  if (kind != t.$1) _open(t.$1);
                }),
            ),
        ]),
      ),
      const SizedBox(height: 12),
      // always one place in the list, shown or not: a place that comes and goes would move the plan panel below to another
      // index, and the lazy list would build it again from its top
      _callLogOk ? const SizedBox.shrink() : _callLogNotice(),
      if (kind == 'plan')
        PlanPanel(key: const ValueKey('plan-start'), startOnly: true, onChanged: reload, fallback: const [], place: _place)
      else ...[
        if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
        if (_error != null) ErrorBox(_error!, reload),
        if (!_loading && _error == null) ..._filterBar(),
        // «تم الكشف» sorts inside its plan panel: this one would turn a list that is not shown
        if (!_loading && _error == null && _rows.isNotEmpty && kind != 'examined')
          Align(alignment: AlignmentDirectional.centerStart, child: SortToggle(page: 'followups-$kind', onChanged: () => setState(() => _rows = _rows.reversed.toList()))),
        if (!_loading && _error == null && _rows.isNotEmpty && _bk) _colorLegend(),
        if (!_loading && _error == null && _rows.isEmpty && kind != 'examined') EmptyBox(_emptyText(kind)),
        // the lazy list builds only the cards near the screen: a card to scroll to needs all of them laid out
        if (dated && _foundLead != null)
          Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _byDay())
        else if (dated)
          ..._byDay()
        else if (kind == 'examined' && !_loading && _error == null)
          // the follow-up after the visit: has the client started the treatment plan? (the visits list when the
          // company does not follow plans)
          PlanPanel(
            key: const ValueKey('plan-chase'),
            onChanged: reload,
            place: _place,
            focus: _focus,
            onFocusFallback: _showVisit,
            fallback: [
              if (_rows.isEmpty) const EmptyBox('لا يوجد شيء هنا'),
              // a company without treatment plans sees the visits list here, with its own sort
              if (_rows.isNotEmpty)
                Align(alignment: AlignmentDirectional.centerStart, child: SortToggle(page: 'followups-$kind', onChanged: () => setState(() => _rows = _rows.reversed.toList()))),
              for (final (i, r) in _rows.indexed)
                Reveal(
                  key: r == _foundRow ? _foundKey : null,
                  delay: staggerDelay(i),
                  child: Padding(padding: const EdgeInsets.only(bottom: 10), child: FoundFrame(on: r == _foundRow, child: _card(r))),
                ),
            ],
          )
        else
          for (final (i, r) in _rows.where(_passes).indexed) Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(r))),
      ],
    ];
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      // the phone's back button closes an open list before it leaves the tab
      canPop: _kind == null,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _kind != null) _open(null);
      },
      child: SafeArea(
        child: RefreshIndicator(
          onRefresh: () async {
            // also pick up any word the company renamed in its dashboard
            context.findAncestorStateOfType<ShellState>()?.refreshCompany();
            await reload(pulled: true);
          },
          child: AnimatedSwitcher(
            duration: MediaQuery.of(context).disableAnimations ? Duration.zero : const Duration(milliseconds: 220),
            child: Builder(builder: (context) {
              final children = _kind == null ? _hub() : _list();
              // built as they scroll into view: a long list of cases no longer lays out every card at once
              return ListView.builder(
                key: ValueKey(_kind == null ? 'hub' : 'list'),
                // only the open list keeps its place (the hub and the list are both on screen while one fades into the other)
                controller: _kind == null ? null : _place.scroll,
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
                itemCount: children.length,
                itemBuilder: (context, i) => children[i],
              );
            }),
          ),
        ),
      ),
    );
  }
}

/// A two-part switch; the right part leaves for another screen.
class _Segmented extends StatelessWidget {
  const _Segmented({required this.left, required this.right, this.onRight});
  final String left, right;
  final VoidCallback? onRight;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(5),
        decoration: BoxDecoration(color: Pal.primary.withValues(alpha: 0.07), borderRadius: BorderRadius.circular(18)),
        child: Row(children: [
          Expanded(
            child: Container(
              height: 46,
              alignment: Alignment.center,
              decoration: BoxDecoration(color: Pal.card, borderRadius: BorderRadius.circular(14), boxShadow: [BoxShadow(color: Pal.primary.withValues(alpha: 0.08), blurRadius: 8, offset: const Offset(0, 2))]),
              child: Text(left, style: TextStyle(color: Pal.primary, fontWeight: FontWeight.w800)),
            ),
          ),
          Expanded(
            child: InkWell(
              borderRadius: BorderRadius.circular(14),
              onTap: onRight,
              child: SizedBox(height: 46, child: Center(child: Text(right, style: TextStyle(color: Pal.muted, fontWeight: FontWeight.w700)))),
            ),
          ),
        ]),
      );
}

/// One list on the summary page: its name and how many are in it.
class _HubRow extends StatelessWidget {
  const _HubRow({required this.icon, required this.label, required this.count, required this.onTap});
  final IconData icon;
  final String label;
  final int count;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final busy = count > 0;
    return Material(
      color: Pal.card,
      borderRadius: BorderRadius.circular(18),
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
          child: Row(children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(color: (busy ? Pal.primary : Pal.muted).withValues(alpha: 0.12), borderRadius: BorderRadius.circular(12)),
              child: Icon(icon, color: busy ? Pal.primary : Pal.muted, size: 21),
            ),
            const SizedBox(width: 12),
            Expanded(child: Text(label, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: Pal.heading))),
            Container(
              constraints: const BoxConstraints(minWidth: 40),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(color: busy ? Pal.primary : Pal.muted.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(99)),
              child: Text('$count', textAlign: TextAlign.center, style: TextStyle(color: busy ? Pal.onPrimary : Pal.muted, fontWeight: FontWeight.w800)),
            ),
            const SizedBox(width: 6),
            Icon(Icons.chevron_left_rounded, color: Pal.muted),
          ]),
        ),
      ),
    );
  }
}
