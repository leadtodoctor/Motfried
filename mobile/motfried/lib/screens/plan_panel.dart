import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/device_calls.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';
import 'lead_work_screen.dart';

/// One note written on a case, with a call's result or on its own.
class PlanNote {
  PlanNote(Map<String, dynamic> j)
      : text = '${j['note'] ?? ''}',
        byName = j['byName'] as String?,
        day = j['day'] as String?,
        outcomeLabel = j['outcomeLabel'] as String?;
  final String text;
  final String? byName;
  final String? day;
  final String? outcomeLabel;

  /// «أمس · سيبدأ», and who wrote it when it was not this rep.
  String get meta => [if (day != null) _day(day), if (outcomeLabel != null) outcomeLabel!, if (byName != null && byName != Session.name) byName!].join(' · ');
}

/// One examined client the Call Center follows up until the treatment plan starts (or will not).
class PlanCase {
  PlanCase(Map<String, dynamic> j)
      : id = (j['caseId'] as num?)?.toInt() ?? 0,
        caseName = j['caseName'] as String?,
        phones = ((j['phones'] as List?) ?? const []).map((e) => '$e').where((e) => e.isNotEmpty).toList(),
        phone = j['phone'] as String?,
        clinicName = j['clinicName'] as String?,
        serviceName = j['serviceName'] as String?,
        visitDay = '${j['visitDay'] ?? ''}',
        daysSinceVisit = (j['daysSinceVisit'] as num?)?.toInt(),
        state = '${j['state'] ?? 'pending'}',
        nextOn = j['nextOn'] as String?,
        due = j['due'] == true,
        tries = (j['tries'] as num?)?.toInt() ?? 0,
        maxTries = (j['maxTries'] as num?)?.toInt() ?? 0,
        lastOutcomeLabel = j['lastOutcomeLabel'] as String?,
        lastNote = j['lastNote'] as String?,
        notes = ((j['notes'] as List?) ?? const []).map((e) => PlanNote(Map<String, dynamic>.from(e as Map))).toList().reversed.toList(),
        daysSinceContact = (j['daysSinceContact'] as num?)?.toInt(),
        stale = j['stale'] == true,
        leadId = (j['leadId'] as num?)?.toInt(),
        planStartedOn = j['planStartedOn'] as String?,
        closedReasonLabel = j['closedReasonLabel'] as String?;

  final int id;
  final String? caseName;
  final List<String> phones;
  final String? phone;
  final String? clinicName;
  /// What was booked («تقويم», «زراعة»…), shown on the card so the lead need not be opened.
  final String? serviceName;
  final String visitDay;
  final int? daysSinceVisit;
  final String state;
  final String? nextOn;
  final bool due;
  final int tries;
  final int maxTries;
  final String? lastOutcomeLabel;
  final String? lastNote;
  /// Every note on the case, the oldest first: a new one goes under those before it.
  final List<PlanNote> notes;
  /// Days since the last call, note or the visit; [stale] from a week on (the dashboard sees it too).
  final int? daysSinceContact;
  final bool stale;
  final int? leadId;
  final String? planStartedOn;
  final String? closedReasonLabel;

  /// Still waiting for its first call: no outcome recorded on it yet (a note alone does not count). Its card is
  /// marked; its place is the chosen order's, like every other.
  bool get fresh => state == 'pending' && lastOutcomeLabel == null;

  String get title => (caseName ?? '').trim().isEmpty ? '${Session.terms['case']} بدون اسم' : caseName!.trim();
  String? get mainPhone => phone ?? (phones.isEmpty ? null : phones.first);
}

List<(String, String)> get _closeReasons => [
  ('price', 'السعر'),
  ('other_clinic', 'ذهب إلى ${Session.terms['place']} أخرى'),
  ('not_needed', 'لا يحتاج الآن'),
  ('other', 'سبب آخر (اكتبه)'),
];

Map<String, String> get _doneText => {
  'will_start': 'سُجّل: سيبدأ — تجدها في «مؤجلة» حتى موعدها ✓',
  'undecided': 'سُجّل: لم يقرر بعد — تجدها في «مؤجلة» حتى موعد المتابعة ✓',
  'no_answer': 'سُجّل: لم يرد — تعود إليك بعد يومين ✓',
  'started': 'سُجّل: بدأ ${Session.terms['plan']} ✓',
  'not_continuing': 'سُجّل: لن يستمر — أُغلقت ${Terms.al(Session.terms['case'])} ✓',
};

String _day(String? ymd) {
  final d = ymd == null ? null : DateTime.tryParse(ymd);
  if (d == null) return ymd ?? '';
  final now = DateTime.now();
  final diff = DateTime(d.year, d.month, d.day).difference(DateTime(now.year, now.month, now.day)).inDays;
  if (diff == 0) return 'اليوم';
  if (diff == 1) return 'غدًا';
  if (diff == -1) return 'أمس';
  return '${d.day}/${d.month}/${d.year}';
}

String _ymd(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// Said when the lead whose place is asked for is in none of the rep's lists.
String get notInExamined => _notInList('examined');
String get notInScheduled => _notInList('follow_up');
String _notInList(String outcome) => 'لا يوجد هذا ${Terms.al(Session.terms.lead)} في قائمة «${Session.terms.outcome(outcome)}» لديك';

/// Brings the card marked with [key] into view once it is laid out, near the top of the list.
void scrollToKey(GlobalKey key) => WidgetsBinding.instance.addPostFrameCallback((_) {
      final c = key.currentContext;
      if (c != null) Scrollable.ensureVisible(c, alignment: 0.1, duration: const Duration(milliseconds: 350), curve: kEaseOut);
    });

/// The frame around the card the rep was brought to.
class FoundFrame extends StatelessWidget {
  const FoundFrame({super.key, required this.on, required this.child});
  final bool on;
  final Widget child;
  @override
  Widget build(BuildContext context) => Container(
        foregroundDecoration: on ? BoxDecoration(borderRadius: BorderRadius.circular(18), border: Border.all(color: Pal.primary, width: 2.5)) : null,
        child: child,
      );
}

/// The follow-up after the visit: examined clients who have not started their treatment plan yet, the ones who did,
/// and the closed ones, with a search over all of them. Shown in the follow-ups' examined tab; when the company does
/// not follow plans, [fallback] (the examined visits list) is shown instead.
class PlanPanel extends StatefulWidget {
  const PlanPanel({super.key, required this.fallback, this.onChanged, this.startOnly = false, this.place, this.focus, this.onFocusFallback});
  final List<Widget> fallback;
  final VoidCallback? onChanged;
  /// The list the panel sits in: back from a client's lead, it is where the rep left it.
  final ListPlace? place;
  /// A lead to be brought to: the panel looks for its case in each tab, opens the one it is in and scrolls to it.
  final ValueNotifier<CaseFocus?>? focus;
  /// The lead is asked for while [fallback] is what shows: the screen that owns those rows finds it.
  final void Function(CaseFocus focus)? onFocusFallback;
  /// The «الخطة العلاجية» tab: a search over every examined client and one switch on each (started / back to not
  /// started). No outcomes, no dates, no state pills: the examined tab beside it is where the chasing happens.
  final bool startOnly;
  @override
  State<PlanPanel> createState() => _PlanPanelState();
}

class _PlanPanelState extends State<PlanPanel> {
  String _tab = 'pending';
  String _q = '';
  /// How long ago the visit was: any time, the last week, the last two weeks.
  int? _since;
  /// The doctor (or the company's word for it) the list is narrowed to.
  String? _unit;
  /// The doctors the filter offers: those of the tab's whole list, plus any a search turned up, so a search that
  /// finds one doctor's cases only (or none) keeps the filter and the doctor chosen in it.
  final Set<String> _knownUnits = {};
  /// While searching: the results narrowed to one state (لم يبدأ / بدأ / أُغلقت), all of them when null. The search
  /// itself runs over every state, so the tab pills filter its results here instead of asking the server again.
  String? _inState;
  /// In «لم يبدأ»: all of them, only the ones whose day has come («due»), or only the ones put off to a later day
  /// («later»), so a client given «متابعة لاحقًا» is always one tap away until her day comes.
  String? _when;
  /// Each of «لم يبدأ» / «بدأ» / «أُغلقت» keeps its own filters (the visit's age, the doctor, «حان موعدها»): a filter
  /// picked on one is not carried to the others, and is there again on coming back to it.
  final Map<String, (int?, String?, String?)> _tabFilters = {};
  /// The order kept for the list in view: under «تم الكشف» each of its tabs has its own, newest first until turned.
  String get _sortPage => widget.startOnly ? 'plan-start' : 'examined-$_tab';
  /// Cards the rep just recorded something on: they stay where they are, under any filter, until the list is loaded
  /// again, so the card does not jump away the moment its next day moves.
  final Set<int> _touched = {};
  /// Cards whose result is being sent, with what the rep is waiting for: their buttons give way to this line, so a press
  /// is seen at once even while the server waits for the phone's call log (up to some seconds).
  final Map<int, String> _busy = {};

  void _setBusy(PlanCase c, String? text) {
    if (!mounted) return;
    setState(() {
      if (text == null) {
        _busy.remove(c.id);
      } else {
        _busy[c.id] = text;
      }
    });
  }
  List<PlanCase> _cases = [];
  Map<String, int> _counts = const {};
  bool _loading = true;
  bool _enabled = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    widget.focus?.addListener(_onFocus);
    _load();
  }

  final _qBox = TextEditingController();
  /// The case the rep was brought to, framed until the list is loaded again.
  int? _found;
  final _foundKey = GlobalKey();

  /// A lead's place is asked for: the search and the filters go, so nothing hides it, and the tabs are looked through
  /// from «لم يبدأ» on.
  void _onFocus() {
    if (widget.focus?.value == null || !mounted) return;
    _debounce.cancel();
    setState(() {
      _tabFilters[_tab] = (_since, _unit, _when);
      _q = '';
      _qBox.clear();
      _since = null;
      _unit = null;
      _when = null;
      _inState = null;
      _found = null;
      _tab = _states.first;
      _loading = true;
    });
    _load();
  }

  static const _states = ['pending', 'started', 'closed'];

  final _debounce = Debouncer();
  /// Only the answer to the last query is shown: an older, slower one is dropped.
  int _seq = 0;

  @override
  void dispose() {
    _debounce.cancel();
    widget.focus?.removeListener(_onFocus);
    _qBox.dispose();
    super.dispose();
  }

  /// A key typed in a search box: the list waits until the rep stops typing.
  void _typed(String v) {
    _q = v;
    widget.focus?.value = null;
    final q = v.trim();
    if (q.isEmpty) _inState = null;
    if (widget.startOnly && q.length < 2) {
      _debounce.cancel();
      _load();
      return;
    }
    if (!widget.startOnly && q.length == 1) return; // one letter finds everything; wait for the second
    setState(() => _loading = true);
    _debounce(_load);
  }

  Future<void> _load() async {
    final q = asciiDigits(_q.trim());
    final seq = ++_seq;
    if (widget.startOnly && q.length < 2) {
      if (mounted) setState(() {
            _cases = [];
            _loading = false;
            _error = null;
          });
      return;
    }
    try {
      final r = await Api.get('/my/plan-followups?tab=$_tab${q.isEmpty ? '' : '&q=${Uri.encodeQueryComponent(q)}'}');
      if (!mounted || seq != _seq) return;
      final counts = <String, int>{};
      (r['counts'] as Map?)?.forEach((k, v) => counts['$k'] = (v as num?)?.toInt() ?? 0);
      final got = ((r['cases'] as List?) ?? const []).map((e) => PlanCase(Map<String, dynamic>.from(e as Map))).toList();
      // «pending» comes oldest visit first; the other tabs and the search come newest first: the app shows them oldest first
      final cases = Session.inOrder(_sortPage, q.isEmpty && _tab == 'pending' ? got : got.reversed);
      final want = widget.focus?.value;
      PlanCase? hit;
      if (want != null) {
        for (final c in cases) {
          // a client examined more than once: the latest visit
          if (want.matches(c.leadId, [c.phone, ...c.phones]) && (hit == null || c.visitDay.compareTo(hit.visitDay) > 0)) hit = c;
        }
        final any = counts.values.any((v) => v > 0);
        if (hit == null && any) {
          final next = _states.indexOf(_tab) + 1;
          if (next >= _states.length) {
            widget.focus!.value = null;
            toast(context, notInExamined);
          }
          _tab = _states[next % _states.length];
          return await _load();
        }
        widget.focus!.value = null;
        if (hit != null) {
          scrollToKey(_foundKey);
        } else {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) widget.onFocusFallback?.call(want);
          });
        }
      }
      setState(() {
        _cases = cases;
        _found = hit?.id;
        _touched.clear();
        _counts = counts;
        final units = cases.map((c) => c.clinicName).whereType<String>().where((u) => u.trim().isNotEmpty);
        if (q.isEmpty) {
          _knownUnits
            ..clear()
            ..addAll(units);
          // a doctor with no case left in the list keeps no filter on; a search keeps it, to narrow its results
          if (_unit != null && !_knownUnits.contains(_unit)) _unit = null;
        } else {
          _knownUnits.addAll(units);
        }
        // A company that does not follow treatment plans answers with nothing at all.
        _enabled = q.isNotEmpty || cases.isNotEmpty || counts.values.any((v) => v > 0);
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (mounted && seq == _seq) setState(() {
            _loading = false;
            _error = errorText(e);
          });
    }
  }

  /// Sends one outcome; when the server asks for a real call first, offers to record that the client wrote instead.
  Future<void> _send(PlanCase c, Map<String, dynamic> body) async {
    if (!requireWork(context)) return;
    if (_busy.containsKey(c.id)) return;
    _setBusy(c, 'جارٍ التسجيل…');
    Map<String, dynamic>? after;
    try {
      after = await _post(c, body);
      if (mounted) toast(context, _doneText[body['outcome']] ?? 'تم التسجيل ✓');
    } on ApiException catch (e) {
      if (e.code == 'NEEDS_REAL_CALL' && mounted) {
        _setBusy(c, null);
        final w = await askWrittenContact(context, c.title);
        if (w == null) return;
        _setBusy(c, 'جارٍ التسجيل…');
        try {
          after = await Api.post('/my/plan-followups/${c.id}/outcome', {...body, 'contactedVia': w.$1, 'contactNote': w.$2});
          if (mounted) toast(context, _doneText[body['outcome']] ?? 'تم التسجيل ✓');
        } catch (e2) {
          if (mounted) toast(context, errorText(e2));
        }
      } else if (mounted) {
        toast(context, e.message);
      }
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    } finally {
      _setBusy(c, null);
    }
    widget.onChanged?.call();
    if (!_keepInPlace(after)) _load();
  }

  /// Posts the outcome at once. When the server has not seen the call yet (the phone uploads its call log a few seconds
  /// after a call ends), the log is uploaded here once, the outcome is sent again at once, and once more after two
  /// seconds; only then is the rep asked whether the client wrote instead. It used to upload the log up to four times
  /// over about twelve seconds, which kept the card waiting and weighed on the phone. Only this card waits: the rest of
  /// the screen stays free meanwhile.
  Future<Map<String, dynamic>> _post(PlanCase c, Map<String, dynamic> body) async {
    Future<Map<String, dynamic>> send() async => await Api.post('/my/plan-followups/${c.id}/outcome', body);
    bool needsCall(Object e) => e is ApiException && e.code == 'NEEDS_REAL_CALL';
    try {
      return await send();
    } catch (e) {
      if (!needsCall(e)) rethrow;
    }
    _setBusy(c, 'جارٍ التحقق من مكالمتك مع ${c.title}…');
    try {
      await DeviceCalls.sync().timeout(const Duration(seconds: 6));
    } catch (_) {}
    try {
      return await send();
    } catch (e) {
      if (!needsCall(e)) rethrow;
    }
    await Future.delayed(const Duration(seconds: 2));
    return await send();
  }

  /// The card the server sent back after an outcome, put where the old one was: the list is not re-sorted (a later
  /// day would carry the card to the bottom, out of sight) until it is loaded again.
  bool _keepInPlace(Map<String, dynamic>? after) {
    final raw = after?['case'];
    if (!mounted || raw is! Map) return false;
    final updated = PlanCase(Map<String, dynamic>.from(raw));
    final i = _cases.indexWhere((x) => x.id == updated.id);
    if (i < 0) return false;
    final counts = <String, int>{..._counts};
    (after?['counts'] as Map?)?.forEach((k, v) => counts['$k'] = (v as num?)?.toInt() ?? 0);
    setState(() {
      _cases = [..._cases]..[i] = updated;
      _touched.add(updated.id);
      _counts = counts;
    });
    return true;
  }

  /// «سيبدأ» or «متابعة لاحقًا»: when to ring again (a week by default) and what the client said.
  Future<void> _dated(PlanCase c, String outcome) async {
    var on = DateTime.now().add(const Duration(days: 7));
    final note = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => StatefulBuilder(
        builder: (d, set) => AlertDialog(
          backgroundColor: Pal.high,
          title: Text(outcome == 'will_start' ? 'سيبدأ — متى تتصل به مرة أخرى؟' : 'لم يقرر بعد — متى تتصل به مرة أخرى؟'),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('المتابعة القادمة: ${_day(_ymd(on))}', style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text('هذا تذكير فقط، ويمكنك الاتصال به قبله في أي وقت.', style: TextStyle(color: Pal.muted, fontSize: 12)),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              icon: const Icon(Icons.event),
              label: const Text('اختر يومًا آخر'),
              onPressed: () async {
                final now = DateTime.now();
                final p = await showDatePicker(context: d, initialDate: on, firstDate: now, lastDate: now.add(const Duration(days: 120)));
                if (p != null) set(() => on = p);
              },
            ),
            const SizedBox(height: 8),
            TextField(controller: note, maxLines: 2, decoration: const InputDecoration(labelText: 'ماذا قال؟ (اختياري)')),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('رجوع')),
            TextButton(onPressed: () => Navigator.pop(d, true), child: const Text('تسجيل')),
          ],
        ),
      ),
    );
    final text = note.text.trim();
    note.dispose();
    if (ok != true) return;
    await _send(c, {'outcome': outcome, 'nextOn': _ymd(on), if (text.isNotEmpty) 'note': text});
  }

  Future<void> _started(PlanCase c) async {
    if (!await confirm(context, '${c.title} بدأ ${Session.terms['plan']}؟', 'يُسجّل باسمك ويُحتسب في حساب ${Terms.al(Session.terms['place'])} وفي مكافأتك. إذا سُجّل بالخطأ فالتراجع من لوحة التحكم فقط.', yes: 'نعم، بدأ ${Session.terms['plan']}')) return;
    await _send(c, {'outcome': 'started'});
  }

  Future<void> _notContinuing(PlanCase c) async {
    String? reason;
    final note = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => StatefulBuilder(
        builder: (d, set) {
          final ready = reason != null && (reason != 'other' || note.text.trim().isNotEmpty);
          return AlertDialog(
            backgroundColor: Pal.high,
            title: const Text('لن يستمر — ما السبب؟'),
            content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              for (final r in _closeReasons)
                RadioListTile<String>(
                  value: r.$1,
                  groupValue: reason,
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  title: Text(r.$2),
                  onChanged: (v) => set(() => reason = v),
                ),
              TextField(
                controller: note,
                maxLines: 2,
                onChanged: (_) => set(() {}),
                decoration: InputDecoration(labelText: reason == 'other' ? 'اكتب السبب' : 'ملاحظة (اختياري)'),
              ),
              const SizedBox(height: 6),
              Text('تُغلق ${Terms.al(Session.terms['case'])} ولن تظهر لك في المتابعة مرة أخرى.', style: TextStyle(color: Pal.muted, fontSize: 12)),
            ]),
            actions: [
              TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('رجوع')),
              TextButton(onPressed: ready ? () => Navigator.pop(d, true) : null, child: Text('أغلق ${Terms.al(Session.terms['case'])}', style: TextStyle(color: ready ? Pal.error : Pal.muted))),
            ],
          );
        },
      ),
    );
    final text = note.text.trim();
    note.dispose();
    if (ok != true || reason == null) return;
    await _send(c, {'outcome': 'not_continuing', 'reason': reason, if (text.isNotEmpty) 'note': text});
  }

  /// A note on the case after talking to the client (or about them): it reaches the dashboard's «الملاحظات» column,
  /// spends no try and moves no date.
  Future<void> _note(PlanCase c) async {
    if (!requireWork(context)) return;
    final note = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => StatefulBuilder(
        builder: (d, set) => AlertDialog(
          backgroundColor: Pal.high,
          title: Text('ملاحظة على ${c.title}'),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            TextField(
              controller: note,
              autofocus: true,
              maxLines: 4,
              maxLength: 300,
              onChanged: (_) => set(() {}),
              decoration: const InputDecoration(labelText: 'ماذا قال؟ ماذا تحتاج الإدارة أن تعرف؟'),
            ),
            Text('تظهر للإدارة في جدول ${Terms.al(Session.terms['plan'])}، ولا تُحتسب محاولة.', style: TextStyle(color: Pal.muted, fontSize: 12)),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('رجوع')),
            TextButton(onPressed: note.text.trim().isEmpty ? null : () => Navigator.pop(d, true), child: const Text('إرسال')),
          ],
        ),
      ),
    );
    final text = note.text.trim();
    note.dispose();
    if (ok != true || text.isEmpty) return;
    try {
      await Api.post('/my/plan-followups/${c.id}/note', {'note': text});
      if (mounted) toast(context, 'أُرسلت الملاحظة ✓');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    widget.onChanged?.call();
    _load();
  }

  /// Puts a case back to «لم يبدأ» (or marks it started) without a call: the plan tab's switch.
  Future<void> _flip(PlanCase c, bool started) async {
    if (!requireWork(context)) return;
    final ok = await confirm(
      context,
      started ? 'بدأت ${Session.terms['plan']}؟' : 'إرجاعها إلى «لم يبدأ»؟',
      started
          ? '${c.title}${c.clinicName == null ? '' : ' — ${c.clinicName}'}\nتُحتسب حالةً بدأت الخطة من اليوم، وتُحتسب مكافأتها.'
          : '${c.title} تعود إلى «لم يبدأ» وتُلغى مكافأتها، وتعود للمتابعة.',
      yes: started ? 'نعم، بدأت' : 'نعم، أرجعها',
    );
    if (!ok || _busy.containsKey(c.id)) return;
    _setBusy(c, 'جارٍ التسجيل…');
    try {
      await Api.post('/my/plan-cases/${c.id}/started', {'started': started});
      if (mounted) toast(context, started ? 'سُجّل أن ${c.title} بدأت ${Session.terms['plan']} ✓' : 'أُرجعت ${c.title} إلى «لم يبدأ»');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    } finally {
      _setBusy(c, null);
    }
    widget.onChanged?.call();
    _load();
  }

  Widget _pill(String key, String label) {
    // while searching, the pill narrows the results in hand (counted among them) and keeps the search
    if (_q.trim().isNotEmpty) {
      return Padding(
        padding: const EdgeInsetsDirectional.only(end: 8),
        child: FilterPill(
          label: label,
          count: _byUnitAndAge(_cases).where((c) => c.state == key).length,
          selected: _inState == key,
          onTap: () => setState(() => _inState = _inState == key ? null : key),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsetsDirectional.only(end: 8),
      child: FilterPill(
        label: label,
        count: _counts[key],
        selected: _tab == key,
        onTap: () {
          widget.focus?.value = null;
          setState(() {
            _tabFilters[_tab] = (_since, _unit, _when);
            final f = _tabFilters[key];
            _since = f?.$1;
            _unit = f?.$2;
            _when = f?.$3;
            _tab = key;
            _loading = true;
          });
          _load();
        },
      ),
    );
  }

  Widget _card(PlanCase c) {
    final main = c.mainPhone;
    final nums = contactNumbers([(main, 'الرقم الأساسي', Icons.phone_rounded), for (final p in c.phones) (p, 'رقم آخر', Icons.contact_phone_rounded)]);
    final fresh = !widget.startOnly && c.fresh;
    // orange once its call is due, as everywhere in the follow-ups; blue while a new case still waits for its day
    final frame = c.state == 'pending' && c.due ? Pal.warn : fresh ? Pal.accent : null;
    return Card(
      color: frame == null ? null : Color.alphaBlend(frame.withValues(alpha: 0.13), Pal.card),
      shape: frame == null ? null : RoundedRectangleBorder(borderRadius: BorderRadius.circular(18), side: BorderSide(color: frame.withValues(alpha: 0.7), width: 1.5)),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          InkWell(
            onTap: c.leadId == null
                ? null
                : () async {
                    final place = widget.place;
                    if (place != null) {
                      await place.open(context, LeadWorkScreen(leadId: c.leadId!), reload: _load);
                    } else {
                      await Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: c.leadId!)));
                      _load();
                    }
                  },
            child: Row(children: [
              Avatar(c.title),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(c.title, style: const TextStyle(fontWeight: FontWeight.w700)),
                  if (main != null) Text(main, textDirection: TextDirection.ltr, style: mono.copyWith(color: Pal.muted, fontSize: 13)),
                  if (c.serviceName != null)
                    Text('${Session.terms.booking}: ${c.serviceName}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  Text(
                    [if (c.clinicName != null) c.clinicName!, '${Session.terms.visit} ${_day(c.visitDay)}${c.daysSinceVisit == null ? '' : ' (منذ ${c.daysSinceVisit} يوم)'}'].join(' — '),
                    style: TextStyle(color: Pal.muted, fontSize: 12),
                  ),
                ]),
              ),
              if (main != null)
                IconButton.filledTonal(
                  style: IconButton.styleFrom(backgroundColor: (Session.callOpen ? Pal.teal : Pal.muted).withValues(alpha: 0.15)),
                  onPressed: () async {
                    if (!Session.callOpen) return toast(context, Session.closedHoursText);
                    final to = await pickNumber(context, nums);
                    if (to != null && mounted) dial(context, to);
                  },
                  icon: Icon(Icons.call_rounded, color: Session.callOpen ? Pal.teal : Pal.muted),
                ),
              if (main != null)
                IconButton.filledTonal(
                  style: IconButton.styleFrom(backgroundColor: Pal.whatsapp.withValues(alpha: 0.15)),
                  onPressed: () => whatsappClient(context, nums),
                  icon: const Icon(Icons.chat_rounded, color: Pal.whatsapp),
                ),
            ]),
          ),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 4, children: [
            if (fresh) Chip2('لم يُتصل به بعد', color: Pal.accent),
            if (c.state == 'started') Chip2('بدأ ${_day(c.planStartedOn)}', color: Pal.teal),
            if (c.state == 'closed') Chip2(c.closedReasonLabel ?? 'أُغلقت', color: Pal.error),
            if (c.state == 'pending') Chip2(c.due ? 'حان موعد الاتصال' : 'المتابعة ${_day(c.nextOn)}', color: c.due ? Pal.warn : Pal.muted),
            if (c.state == 'pending' && c.maxTries > 0) Chip2('المحاولة ${c.tries + 1} من ${c.maxTries}', color: Pal.muted),
            if (c.state == 'pending' && c.stale) Chip2('لم يُكلَّم منذ ${c.daysSinceContact} يومًا', color: Pal.error),
          ]),
          if (c.lastOutcomeLabel != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('آخر نتيجة: ${c.lastOutcomeLabel}', style: TextStyle(color: Pal.muted, fontSize: 13)),
            ),
          if (c.notes.isNotEmpty) ...[
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('الملاحظات:', style: TextStyle(color: Pal.muted, fontSize: 13, fontWeight: FontWeight.w700)),
            ),
            for (final n in c.notes)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (n.meta.isNotEmpty) Text(n.meta, style: TextStyle(color: Pal.muted, fontSize: 11)),
                  Text(n.text, style: const TextStyle(fontSize: 13)),
                ]),
              ),
          ] else if (c.lastNote != null)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text('آخر ملاحظة: ${c.lastNote}', style: TextStyle(color: Pal.muted, fontSize: 13)),
            ),
          const SizedBox(height: 6),
          if (_busy[c.id] != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Row(children: [
                const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                const SizedBox(width: 10),
                Expanded(child: Text(_busy[c.id]!, style: TextStyle(color: Pal.muted, fontSize: 13))),
              ]),
            )
          else if (widget.startOnly && c.state == 'pending')
            FilledButton.icon(onPressed: () => _flip(c, true), icon: const Icon(Icons.check_rounded, size: 18), label: Text('بدأ ${Session.terms['plan']}'))
          else if (c.state == 'pending')
            Wrap(spacing: 8, runSpacing: 8, children: [
              OutlinedButton(onPressed: () => _dated(c, 'will_start'), child: const Text('سيبدأ')),
              OutlinedButton(onPressed: () => _dated(c, 'undecided'), child: const Text('متابعة لاحقًا')),
              OutlinedButton(onPressed: () => _send(c, {'outcome': 'no_answer'}), child: const Text('لم يرد')),
              FilledButton(onPressed: () => _started(c), child: Text('بدأ ${Session.terms['plan']} ✓')),
              TextButton(onPressed: () => _notContinuing(c), child: Text('لن يستمر', style: TextStyle(color: Pal.error))),
              TextButton.icon(onPressed: () => _note(c), icon: const Icon(Icons.edit_note_rounded, size: 18), label: const Text('ملاحظة')),
            ]),
          if (_busy[c.id] == null && c.state == 'started')
            OutlinedButton(onPressed: () => _flip(c, false), child: Text('أرجعها إلى «لم يبدأ»', style: TextStyle(color: Pal.error))),
        ]),
      ),
    );
  }

  Widget _sincePill(int? days, String label) {
    final inUnit = _inUnit;
    final n = days == null ? inUnit.length : inUnit.where((c) => c.daysSinceVisit != null && c.daysSinceVisit! <= days).length;
    return Padding(
      padding: const EdgeInsetsDirectional.only(end: 8),
      child: FilterPill(label: label, count: n, selected: _since == days, onTap: () => setState(() => _since = days)),
    );
  }

  /// The «الخطة العلاجية» tab: search, then one switch per result.
  Widget _startOnly() {
    final q = _q.trim();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(
        onChanged: _typed,
        decoration: InputDecoration(hintText: 'اسم ${Terms.al(Session.terms['case'])} أو اسم ${Terms.al(Session.terms.client)} أو الرقم', prefixIcon: Icon(Icons.search_rounded)),
      ),
      Padding(
        padding: const EdgeInsets.fromLTRB(4, 8, 4, 10),
        child: Text('كل ${Session.terms['case']} أجرت ${Terms.al(Session.terms.visit)} تبقى «لم تبدأ» حتى تسجّل هنا أنها بدأت ${Terms.al(Session.terms['plan'])}. لا مكالمة ولا موعد — ابحث وسجّل فقط.',
            style: TextStyle(color: Pal.muted, fontSize: 12, height: 1.5)),
      ),
      if (_loading && q.length >= 2) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
      if (_error != null) ErrorBox(_error!, _load),
      if (_error == null && q.length >= 2) _unitFilter(),
      if (!_loading && _error == null && _inUnit.isEmpty)
        EmptyBox(q.length < 2
            ? 'اكتب حرفين على الأقل من الاسم، أو الرقم'
            : _cases.isNotEmpty && _unit != null ? 'لا توجد نتائج لدى $_unit — اختر «كل ${Session.terms.units}» لرؤيتها' : 'لا توجد ${Session.terms['case']} بهذا الاسم أو الرقم'),
      for (final (i, c) in _inUnit.indexed) Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(c))),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    if (widget.startOnly) return _startOnly();
    if (!_loading && _error == null && !_enabled) return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: widget.fallback);
    final searching = _q.trim().isNotEmpty;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SizedBox(
        height: 40,
        child: ListView(scrollDirection: Axis.horizontal, children: [
          if (searching)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: 8),
              child: FilterPill(label: 'كل النتائج', count: _byUnitAndAge(_cases).length, selected: _inState == null, onTap: () => setState(() => _inState = null)),
            ),
          _pill('pending', 'لم يبدأ'),
          _pill('started', 'بدأ ${Session.terms['plan']}'),
          _pill('closed', 'أُغلقت'),
          SortToggle(page: _sortPage, onChanged: () => setState(() => _cases = _cases.reversed.toList())),
        ]),
      ),
      const SizedBox(height: 10),
      TextField(
        controller: _qBox,
        onChanged: _typed,
        decoration: InputDecoration(hintText: 'ابحث بالاسم أو الرقم أو ${Terms.al(Session.terms['place'])} — في كل ${Terms.al(Session.terms['cases'])}', prefixIcon: Icon(Icons.search_rounded)),
      ),
      const SizedBox(height: 10),
      SizedBox(
        height: 40,
        child: ListView(scrollDirection: Axis.horizontal, children: [
          _sincePill(null, 'أي وقت'),
          _sincePill(7, 'آخر أسبوع'),
          _sincePill(14, 'آخر أسبوعين'),
        ]),
      ),
      if (!searching && _tab == 'pending')
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: SizedBox(
            height: 40,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              _whenPill(null, 'الكل'),
              _whenPill('due', 'حان موعدها'),
              _whenPill('later', 'مؤجلة'),
            ]),
          ),
        ),
      if (_error == null) _unitFilter(),
      const SizedBox(height: 8),
      if (!searching && _tab == 'pending' && _when != 'later' && (_counts['due'] ?? 0) > 0)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Text('${_counts['due']} منهم حان موعد متابعتهم — اتصل بهم واعرف متى سيبدؤون', style: TextStyle(color: Pal.warn, fontWeight: FontWeight.w700, fontSize: 13)),
        ),
      if (!_loading && _error == null && _shown.any((c) => c.fresh))
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Text('${_shown.where((c) => c.fresh).length} لم يُتصل بهم بعد — بطاقاتهم بإطار ملوّن', style: TextStyle(color: Pal.accent, fontWeight: FontWeight.w700, fontSize: 13)),
        ),
      if (searching && !_loading) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text('${_shown.length} نتيجة من كل ${Terms.al(Session.terms['cases'])}', style: TextStyle(color: Pal.muted, fontSize: 12))),
      if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
      if (_error != null) ErrorBox(_error!, _load),
      if (!_loading && _error == null && _shown.isEmpty)
        EmptyBox(searching
            ? (_cases.isNotEmpty && _unit != null ? 'لا توجد نتائج لدى $_unit — اختر «كل ${Session.terms.units}» لرؤيتها' : 'لا توجد ${Session.terms['case']} بهذا الاسم أو الرقم')
            : switch (_tab) { 'pending' => 'لا توجد ${Session.terms['cases']} لم تبدأ بعد', 'started' => 'لا توجد ${Session.terms['cases']} بدأت ${Session.terms['plan']} بعد', _ => 'لا توجد ${Session.terms['cases']} مغلقة' }),
      for (final (i, c) in _shown.indexed)
        Reveal(
          key: c.id == _found ? _foundKey : null,
          delay: staggerDelay(i),
          child: Padding(padding: const EdgeInsets.only(bottom: 10), child: FoundFrame(on: c.id == _found, child: _card(c))),
        ),
    ]);
  }

  /// The cases of the chosen doctor (all of them when none is chosen), and while searching of the chosen state.
  List<PlanCase> get _inUnit => _cases.where((c) => (_unit == null || c.clinicName == _unit) && _stateOk(c)).toList();

  bool _stateOk(PlanCase c) => _inState == null || _q.trim().isEmpty || c.state == _inState;

  bool _ageOk(PlanCase c) => _since == null || (c.daysSinceVisit != null && c.daysSinceVisit! <= _since!);

  /// «حان موعدها» / «مؤجلة» in «لم يبدأ»; a card just recorded on stays whatever its new day.
  bool _whenOk(PlanCase c) {
    if (_when == null || _tab != 'pending' || _q.trim().isNotEmpty || _touched.contains(c.id)) return true;
    return _when == 'due' ? c.due : !c.due;
  }

  Widget _whenPill(String? key, String label) {
    final inUnit = _inUnit.where(_ageOk);
    final n = key == null ? inUnit.length : inUnit.where((c) => c.state == 'pending' && (key == 'due' ? c.due : !c.due)).length;
    return Padding(
      padding: const EdgeInsetsDirectional.only(end: 8),
      child: FilterPill(label: label, count: n, selected: _when == key, onTap: () => setState(() => _when = key)),
    );
  }

  /// The cases under the doctor and visit-age filters, whatever their state (the search's state pills count these).
  List<PlanCase> _byUnitAndAge(List<PlanCase> cases) => cases.where((c) => (_unit == null || c.clinicName == _unit) && _ageOk(c)).toList();

  /// The cases under the doctor, state and visit-age filters, all of them in the chosen order: the ones nobody has
  /// called yet used to come first whatever the order, which hid the oldest visits behind the recent ones.
  List<PlanCase> get _shown => _inUnit.where((c) => _ageOk(c) && _whenOk(c)).toList();

  /// By doctor (or the company's own word for it), once the cases belong to more than one. It stays through a search
  /// and narrows its results; each doctor counts the cases in hand (the results while searching).
  Widget _unitFilter() {
    final units = <String, int>{for (final u in _knownUnits) u: 0};
    for (final c in _cases) {
      final u = c.clinicName;
      if (u != null && u.trim().isNotEmpty) units[u] = (units[u] ?? 0) + 1;
    }
    if (_unit != null) units.putIfAbsent(_unit!, () => 0);
    if (units.length < 2) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: SizedBox(
        height: 40,
        child: ListView(scrollDirection: Axis.horizontal, children: [
          Padding(
            padding: const EdgeInsetsDirectional.only(end: 8),
            child: FilterPill(label: 'كل ${Session.terms.units}', selected: _unit == null, onTap: () => setState(() => _unit = null)),
          ),
          for (final e in units.entries)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: 8),
              child: FilterPill(label: e.key, count: e.value, selected: _unit == e.key, onTap: () => setState(() => _unit = _unit == e.key ? null : e.key)),
            ),
        ]),
      ),
    );
  }
}
