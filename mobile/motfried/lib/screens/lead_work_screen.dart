import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/terms.dart';
import '../core/api.dart';
import '../core/device_calls.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/phone_setup.dart';
import '../core/result_outbox.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/booking_slot_picker.dart';
import '../widgets/common.dart';
import '../widgets/outcome_grid.dart';
import '../widgets/recording_sheet.dart';
import 'booking_screen.dart';
import 'lead_messages_screen.dart';
import 'shell.dart';

/// Working one lead: call, message, record the outcome (with call-log evidence), notes, follow-up, close, booking.
///
/// «تم» records the result and stays on the lead, so the rep can still close it, message the client or call again.
/// «التالي» then leaves with `true` (back to the list, or on to the next lead in an auto-dial session ([autoDial]),
/// where the call is placed as soon as the lead loads). The ready WhatsApp messages ([LeadMessagesScreen]) open from
/// the lead, the one that fits the recorded result first.
class LeadWorkScreen extends StatefulWidget {
  const LeadWorkScreen({super.key, required this.leadId, this.autoDial = false, this.position, this.initial});
  final int leadId;
  /// The lead as the list that opened it already has it: shown at once, while the screen reads it fresh.
  final Lead? initial;
  final bool autoDial;
  /// "3 / 12" in an auto-dial session.
  final String? position;
  @override
  State<LeadWorkScreen> createState() => _LeadWorkScreenState();
}

class _LeadWorkScreenState extends State<LeadWorkScreen> with WidgetsBindingObserver {
  Lead? _lead;
  List<LeadEvent> _events = [];
  List<LeadPhoneCall> _phoneCalls = [];
  List<Map<String, dynamic>> _messages = [];
  String? _error;
  String? _outcome;
  /// The outcome button chosen (a company status or the booking).
  Outcome? get _picked {
    for (final o in callOutcomes) {
      if (o.key == _outcome) return o;
    }
    return null;
  }

  DateTime? _remindAt;
  bool _busy = false;
  bool _closing = false;
  DateTime _openedAt = DateTime.now();
  final _notes = TextEditingController();
  /// The client's name, editable right on the lead: whatever the rep types goes to the system with the result.
  final _name = TextEditingController();
  String _nameSaved = '';
  /// The notes save themselves a moment after the rep stops typing, as in the original app.
  Timer? _notesTimer;
  String _notesSaved = '';
  String _notesState = '';
  /// A call was placed from this screen and no result has been recorded for it yet.
  bool _callPlaced = false;
  bool _recorded = false;
  /// A result was recorded on this lead while it was open: leaving then returns `true`, and «التالي» shows.
  bool _hasResult = false;
  /// The last result recorded here (what the system calls it, and the company's name for it).
  String? _resultKind;
  String? _resultLabel;
  bool _autoDialed = false;
  /// The number last called (the main one or the second contact) and what the phone's log says about that call.
  String? _lastDialed;
  LastCall? _lastCall;
  bool _checkingCall = false;
  /// «اتصل» was pressed and the phone is not ringing yet: the button spins and further presses are ignored.
  bool _dialing = false;
  /// This screen's id for the result it submits: a retry, or a result queued offline, is stored once on the server.
  String? _requestId;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final first = widget.initial;
    if (first != null && first.id == widget.leadId) {
      _lead = first;
      _notes.text = first.notes ?? '';
      _notesSaved = _notes.text;
      _name.text = first.unnamed ? '' : first.name;
      _nameSaved = _name.text;
    }
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    PhoneSetup.callScreenClosed(widget.leadId);
    // typed and not saved yet: saved on the way out
    if (_notesTimer?.isActive ?? false) {
      _notesTimer!.cancel();
      if (Session.canWork && _notes.text != _notesSaved) Api.patch('/leads/${widget.leadId}', {'notes': _notes.text}).catchError((_) => <String, dynamic>{});
    }
    if (Session.canWork && _nameDirty) Api.patch('/leads/${widget.leadId}', {'name': _name.text.trim()}).catchError((_) => <String, dynamic>{});
    _notes.dispose();
    _name.dispose();
    super.dispose();
  }

  /// Back from the call: read the phone's log to tell an unanswered call (offer to ring again) from an answered one.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _callPlaced && !_recorded) _checkCall();
  }

  Future<void> _checkCall() async {
    final number = _lastDialed ?? _lead?.phone;
    if (number == null || _checkingCall) return;
    setState(() => _checkingCall = true);
    final c = await DeviceCalls.lastCallTo(number, _openedAt).catchError((_) => null);
    if (!mounted) return;
    setState(() {
      _checkingCall = false;
      if (c != null) _lastCall = c;
      // an unanswered call: «لم يرد» is chosen for the rep, who can still pick another result or ring again
      if (c != null && c.outgoing && !c.answered && _outcome == null) {
        for (final o in callOutcomes) {
          if (o.kind == 'no_answer') {
            _outcome = o.key;
            break;
          }
        }
      }
    });
  }

  Future<void> _load() async {
    try {
      final r = await Api.get('/leads/${widget.leadId}');
      Session.setCallWindow(r['callWindow']);
      final lead = Lead(Map<String, dynamic>.from(r['lead'] as Map));
      if (!mounted) return;
      setState(() {
        _lead = lead;
        _error = null;
        if (_notes.text.isEmpty) {
          _notes.text = lead.notes ?? '';
          _notesSaved = _notes.text;
        }
        // the name on record, unless the rep has typed a new one that is not saved yet
        if (!_nameDirty) {
          _name.text = lead.unnamed ? '' : lead.name;
          _nameSaved = _name.text;
        }
      });
      if (widget.autoDial && !_autoDialed && lead.callBlock == null) {
        _autoDialed = true;
        _callAsk();
      }
      Api.get('/leads/${widget.leadId}/activity').then((a) {
        if (mounted) {
          setState(() {
            _events = ((a['events'] as List?) ?? const []).map((e) => LeadEvent(Map<String, dynamic>.from(e as Map))).toList(); // oldest first from the server
            _events = Session.inOrder('lead-log', _events);
            _phoneCalls = ((a['phoneCalls'] as List?) ?? const []).map((e) => LeadPhoneCall(Map<String, dynamic>.from(e as Map))).toList();
          });
        }
      }).catchError((_) {});
      Api.get('/leads/${widget.leadId}/doctor-messages').then((m) {
        if (mounted) setState(() => _messages = ((m['messages'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList());
      }).catchError((_) {});
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  /// «اتصل», «إعادة الاتصال» and the auto dialer: one number rings at once; with more, the rep picks which one to ring.
  Future<void> _callAsk() async {
    final l = _lead;
    if (l == null || _dialing) return;
    if (l.callBlock != null) {
      toast(context, l.callBlock!);
      return;
    }
    final to = await pickNumber(context, leadNumbers(l), last: _lastDialed);
    if (to == null || !mounted) return;
    await _call(to);
  }

  Future<void> _call(String phone) async {
    final block = _lead?.callBlock;
    if (block != null) {
      toast(context, block);
      return;
    }
    if (_dialing) return;
    HapticFeedback.lightImpact();
    setState(() => _dialing = true);
    try {
      await _callNow(phone);
    } finally {
      if (mounted) setState(() => _dialing = false);
    }
  }

  Future<void> _callNow(String phone) async {
    // the server counts the try first (and refuses one past today's allowance), so «محاولة n من m» moves before the ring
    try {
      final fresh = await startLeadCall(widget.leadId, phone);
      if (fresh != null && mounted) setState(() => _lead = fresh);
    } on CallRefused catch (e) {
      if (!mounted) return;
      if (e.lead != null) setState(() => _lead = e.lead);
      toast(context, e.message);
      return;
    }
    if (!mounted) return;
    _openedAt = DateTime.now();
    setState(() {
      _callPlaced = true;
      // a new call after a recorded result needs its own result
      _recorded = false;
      _lastDialed = phone;
      _lastCall = null;
    });
    await PhoneSetup.callStarted(widget.leadId);
    if (!mounted) return;
    await dial(context, phone);
  }

  /// Leaving after a call with nothing recorded loses that call (the old app's rule): ask first.
  Future<bool> _leaveUnrecorded() => confirm(context, 'لم تُسجَّل نتيجة المكالمة', 'اتصلت بهذا ${Terms.al(Session.terms.client)} ولم تسجّل نتيجة المكالمة. هل تريد الخروج دون تسجيل؟', yes: 'خروج');

  Future<void> _confirmLeave() async {
    if (await _leaveUnrecorded() && mounted) Navigator.pop(context, _hasResult ? true : null);
  }

  /// «تم الكشف» or «متابعة لاحقة» on the lead: straight to its place in the list of that name.
  Future<void> _openInList(Lead l) async {
    if (_callPlaced && !_recorded && !await _leaveUnrecorded()) return;
    if (!mounted) return;
    final focus = CaseFocus(l.id, l.phone);
    if (l.status == 'follow_up') {
      ShellState.current?.openScheduled(focus);
    } else {
      ShellState.current?.openExamined(focus);
    }
  }

  /// The lead's status; an examined or a postponed one is a button to its place in the list (not in an auto-dial
  /// session, which it would end).
  Widget _statusChip(Lead l) {
    final chip = StatusChip(l.status, label: l.statusLabel);
    if (!const ['examined', 'follow_up'].contains(l.status) || widget.autoDial) return chip;
    return InkWell(
      borderRadius: BorderRadius.circular(99),
      onTap: () => _openInList(l),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(mainAxisSize: MainAxisSize.min, children: [chip, Icon(Icons.chevron_right_rounded, size: 20, color: statusColor(l.status))]),
      ),
    );
  }

  /// «التالي» (and back): done with this lead. A call placed since the last result asks first.
  void _next() {
    if (_callPlaced && !_recorded) {
      _confirmLeave();
      return;
    }
    Navigator.pop(context, _hasResult ? true : null);
  }

  /// Speaks the note instead of typing it: the phone's recogniser writes it out and it is added to the notes.
  Future<void> _dictate() async {
    final said = await PhoneSetup.dictate();
    if (!mounted) return;
    if (said == null || said.trim().isEmpty) {
      toast(context, 'لم يُلتقط كلام؛ تأكد من وجود خدمة التعرّف على الصوت في هاتفك');
      return;
    }
    final now = _notes.text.trim();
    _notes.text = now.isEmpty ? said.trim() : '$now\n${said.trim()}';
  }

  void _notesChanged(String _) {
    _notesTimer?.cancel();
    if (!Session.canWork) return;
    setState(() => _notesState = _notes.text == _notesSaved ? 'الملاحظات محفوظة ✓' : 'تُحفظ تلقائيًا');
    _notesTimer = Timer(const Duration(milliseconds: 1500), _saveNotes);
  }

  bool get _nameDirty => _name.text.trim().isNotEmpty && _name.text.trim() != _nameSaved.trim();

  /// Sends the new name before the result, the booking or the close, so the system has it with them. A name that
  /// cannot be saved now (no internet) does not hold the result back; it is tried again on the way out.
  Future<void> _saveName() async {
    if (!Session.canWork || !_nameDirty) return;
    final name = _name.text.trim();
    try {
      await Api.patch('/leads/${widget.leadId}', {'name': name});
      _nameSaved = name;
      // read back, so the title, the booking form and the messages use the new name
      if (mounted) await _load();
    } catch (e) {
      if (mounted) toast(context, errorText(e, 'تعذّر حفظ الاسم الجديد'));
    }
  }

  Future<void> _saveNotes() async {
    _notesTimer?.cancel();
    if (!Session.canWork) return;
    final text = _notes.text;
    if (text == _notesSaved) return;
    if (mounted) setState(() => _notesState = 'جارٍ الحفظ…');
    try {
      await Api.patch('/leads/${widget.leadId}', {'notes': text});
      _notesSaved = text;
      if (mounted) setState(() => _notesState = _notes.text == text ? 'الملاحظات محفوظة ✓' : 'تُحفظ تلقائيًا');
    } catch (e) {
      if (mounted) setState(() => _notesState = 'تعذّر حفظ الملاحظات — تُرسل مع النتيجة');
    }
  }

  /// The visit has passed: did the client come? Recorded from the lead itself, as on the follow-ups' booking card.
  Future<void> _attendance(bool attended) async {
    final l = _lead!;
    if (!requireWork(context) || l.activeBookingId == null) return;
    final ok = await confirm(
      context,
      attended ? '${Session.terms['attended']}؟' : 'لم يحضر؟',
      attended
          ? 'يعني أن ${l.displayName} حضر وتم ${Terms.al(Session.terms.visit)} عليه. يُسجّل باسمك ويظهر في صفحة ${Terms.al(Session.terms['place'])}.'
          : 'يعني أن ${l.displayName} لم يحضر في موعده. يُسجّل باسمك ويظهر في صفحة ${Terms.al(Session.terms['place'])}.',
      yes: attended ? 'نعم، ${Session.terms['attended']}' : 'نعم، لم يحضر',
    );
    if (!ok) return;
    try {
      await Api.post('/bookings/${l.activeBookingId}/attendance', {'attended': attended});
      if (mounted) toast(context, attended ? 'سُجّل ${Terms.al(Session.terms.visit)} ✓' : 'سُجّل أنه لم يحضر');
      _load();
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  /// The client wants another day (before the visit or after it has passed): the booking moves to a new time ahead (its
  /// reminder call starts over), recorded as the reminder call's «أجّل».
  Future<void> _postpone() async {
    final l = _lead!;
    if (!requireWork(context) || l.activeBookingId == null) return;
    final at = await pickSlot(context, title: 'الموعد الجديد', leadId: l.id);
    if (at == null || !mounted) return;
    final body = {'outcome': 'reminder_rescheduled', 'rescheduledTo': wall(at)};
    try {
      await Api.post('/bookings/${l.activeBookingId}/reminder-call', body);
      if (mounted) toast(context, 'تأجّل الموعد إلى ${prettyDate(at)} ✓');
    } on ApiException catch (e) {
      if (e.code == 'NEEDS_REAL_CALL' && mounted) {
        final w = await askWrittenContact(context, l.displayName);
        if (w == null) return;
        try {
          await Api.post('/bookings/${l.activeBookingId}/reminder-call', {...body, 'contactedVia': w.$1, 'contactNote': w.$2});
          if (mounted) toast(context, 'تأجّل الموعد إلى ${prettyDate(at)} ✓');
        } catch (e2) {
          if (mounted) toast(context, errorText(e2));
        }
      } else if (mounted) {
        toast(context, e.message);
      }
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    _load();
  }

  Future<void> _deleteOwn() async {
    final l = _lead!;
    if (!requireWork(context)) return;
    if (!await confirm(context, 'حذف هذا ${Terms.al(Session.terms.lead)}؟', 'هذا ${Session.terms.lead} أضفته بنفسك. سيُحذف هو ونتائجه، ولا يمكن التراجع.', yes: 'حذف')) return;
    try {
      await Api.delete('/leads/${l.id}');
      if (!mounted) return;
      toast(context, 'حُذف ${Terms.al(Session.terms.lead)}');
      setState(() => _recorded = true);
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) toast(context, errorText(e, 'تعذّر حذف ${Terms.al(Session.terms.lead)}'));
    }
  }

  /// «نقل»: the rep hands this lead to a call center colleague of the same company, with its booking's reminder call and
  /// its promised calls; it leaves the rep's list at once.
  Future<void> _transfer() async {
    final l = _lead;
    if (l == null || !requireWork(context)) return;
    List<({String id, String name})> reps;
    try {
      final r = await Api.get('/leads/${l.id}/transfer-targets');
      reps = ((r['reps'] as List?) ?? const []).map((e) => (id: '${(e as Map)['id']}', name: '${e['name'] ?? ''}')).toList();
    } catch (e) {
      if (mounted) toast(context, errorText(e, 'تعذّر جلب الزملاء'));
      return;
    }
    if (!mounted) return;
    if (reps.isEmpty) {
      toast(context, 'لا يوجد زملاء في الكول سنتر لتنقل إليهم');
      return;
    }
    final to = await showModalBottomSheet<({String id, String name})>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => _Picker(
        title: 'نقل ${Terms.al(Session.terms.lead)} إلى',
        subtitle: 'اختر زميلًا من الكول سنتر في شركتك',
        noMatch: 'لا يوجد زميل بهذا الاسم',
        items: [for (final r in reps) (value: r, name: r.name, note: null)],
      ),
    );
    if (to == null || !mounted) return;
    if (!await confirm(context, 'نقل ${Terms.al(Session.terms.lead)} إلى ${to.name}؟',
        'سيصبح ${l.displayName} مع ${to.name} ويخرج من قائمتك، ومعه مكالمة التذكير بالحجز والمواعيد المحددة للاتصال.', yes: 'نقل')) {
      return;
    }
    try {
      await Api.post('/leads/${l.id}/transfer', {'toUserId': to.id});
      if (!mounted) return;
      toast(context, 'نُقل إلى ${to.name} ✓');
      setState(() => _recorded = true);
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) toast(context, errorText(e, 'تعذّر نقل ${Terms.al(Session.terms.lead)}'));
    }
  }

  /// «تغيير الدكتور»: the client wants another doctor (nearer, say). The lead becomes that doctor's and stays the rep's; an
  /// appointment with the earlier doctor is cancelled, and a client who already visited gets a new registration (the server
  /// answers with its lead). Then the rep may book with the new doctor at once.
  Future<void> _changeDoctor() async {
    final l = _lead;
    if (l == null || !requireWork(context)) return;
    final unit = Terms.al(Session.terms.unit);
    Map<String, dynamic> r;
    try {
      r = await Api.get('/leads/${l.id}/doctor-targets');
    } catch (e) {
      if (mounted) toast(context, errorText(e, 'تعذّر جلب ${Session.terms.units}'));
      return;
    }
    if (!mounted) return;
    final doctors = ((r['doctors'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    if (doctors.isEmpty) {
      toast(context, 'لا يوجد ${Session.terms.unit} آخر للتحويل إليه');
      return;
    }
    final from = r['currentDoctorName'] as String?;
    final to = await showModalBottomSheet<({int id, String name})>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => _Picker(
        title: 'تغيير $unit',
        subtitle: from == null ? 'اختر من يُسجَّل معه ${Terms.al(Session.terms.client)}' : 'مسجّل الآن مع $from؛ اختر من يُحوَّل إليه',
        noMatch: 'لا توجد نتيجة بهذا الاسم',
        items: [for (final d in doctors) (value: (id: (d['id'] as num).toInt(), name: '${d['name'] ?? ''}'), name: '${d['name'] ?? ''}', note: d['city'] as String?)],
      ),
    );
    if (to == null || !mounted) return;
    final at = r['activeBookingAt'] == null ? null : parseWall('${r['activeBookingAt']}');
    final about = [
      'سيُسجَّل ${l.displayName} مع ${to.name}${from == null ? '' : ' بدلًا من $from'}، ويبقى في قائمتك.',
      if (r['activeBookingAt'] != null) 'سيُلغى موعده الحالي${from == null ? '' : ' مع $from'}${at == null ? '' : ' (${prettyDate(at)})'}؛ احجز له موعدًا جديدًا بعدها.',
      if (r['visited'] == true) 'له زيارة سابقة ستبقى مسجّلة كما هي، ويُفتح له تسجيل جديد مع ${to.name}.',
    ].join('\n');
    if (!await confirm(context, 'التحويل إلى ${to.name}؟', about, yes: 'تحويل')) return;
    // typed and not saved yet: saved first, so a new registration takes them along
    await _saveName();
    await _saveNotes();
    try {
      final done = await Api.post('/leads/${l.id}/doctor', {'doctorId': to.id});
      if (!mounted) return;
      final next = Lead(Map<String, dynamic>.from(done['lead'] as Map));
      toast(context, 'سُجّل مع ${to.name} ✓');
      if (next.id != l.id) {
        // the call made from here is found by its number, so its result is recorded on the new registration
        setState(() => _recorded = true);
        await Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: next.id, initial: next)));
        if (mounted) Navigator.pop(context, true);
        return;
      }
      setState(() => _lead = next);
      await _load();
      if (!mounted) return;
      if (await confirm(context, 'الحجز مع ${to.name}', 'هل تريد تسجيل ${Session.terms.booking} لـ ${l.displayName} الآن؟', yes: 'نعم') && mounted) {
        for (final o in callOutcomes) {
          if (o.kind == 'booked') setState(() => _outcome = o.key);
        }
        await _submit();
      }
    } catch (e) {
      if (mounted) toast(context, errorText(e, 'تعذّر تغيير $unit'));
    }
  }

  /// The day and hour the client asked to be called back («كلموني بكرة»): the phone rings with a notification then.
  Future<void> _pickRemind() async {
    final at = await pickCallbackTime(context, initial: _remindAt);
    if (at == null || !mounted) return;
    setState(() => _remindAt = at);
  }

  /// Choosing a result: a follow-up asks for its day and hour at once.
  void _choose(Outcome o) {
    setState(() => _outcome = o.key);
    if (o.kind == 'follow_up' && _remindAt == null) _pickRemind();
  }

  /// The phone's own record of the call just made to this lead, if any.
  Future<Map<String, dynamic>> _evidence(Lead l) async {
    if (!await DeviceCalls.hasPermission()) return {};
    final rows = await DeviceCalls.since(_openedAt.subtract(const Duration(minutes: 2)));
    final tail = digits(_lastDialed ?? l.phone).replaceAll('+', '');
    final key = tail.length > 8 ? tail.substring(tail.length - 8) : tail;
    for (final e in rows) {
      if (digits(e.number ?? '').contains(key)) {
        return {'direction': DeviceCalls.direction(e.callType), 'durationSeconds': e.duration ?? 0};
      }
    }
    return {};
  }

  Future<void> _submit() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً لتسجيل النتيجة'); return; }
    final l = _lead;
    final picked = _picked;
    if (l == null || picked == null) return;
    final outcome = picked.kind;
    await _saveName();
    if (!mounted) return;
    if (outcome == 'booked') {
      final forBooking = _lead ?? l;
      final booked = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => BookingScreen(lead: forBooking)));
      if (!mounted) return;
      if (booked != true) {
        // backed out of the form: nothing was booked, the rep stays on the lead
        await _load();
        return;
      }
      setState(() => _recorded = true);
      // the call's recording, offered only when the phone's log shows an answered call to this lead
      await RecordingSheet.maybeShow(context, leadId: l.id, phone: _lastDialed ?? l.phone, openedAt: _openedAt, onlyConnected: true);
      if (!mounted) return;
      await _finish('booked', picked.label);
      return;
    }
    if (outcome == 'follow_up' && _remindAt == null) {
      toast(context, 'اختر يوم وساعة الاتصال');
      _pickRemind();
      return;
    }
    if (outcome == 'follow_up' && !_remindAt!.isAfter(DateTime.now())) {
      toast(context, 'موعد الاتصال مضى، اختر موعدًا قادمًا');
      _pickRemind();
      return;
    }
    setState(() => _busy = true);
    final body = <String, dynamic>{
      'leadId': l.id,
      'outcome': outcome,
      if (picked.statusId != null) 'statusId': picked.statusId,
      'notes': _notes.text,
      if (outcome == 'follow_up') 'remindAt': _remindAt!.toUtc().toIso8601String(),
      ...await _evidence(l),
      'clientRequestId': _requestId ??= ResultOutbox.newRequestId(),
      // when it was recorded here: a result sent later from the offline queue is judged against the hours by this
      'recordedAt': DateTime.now().toUtc().toIso8601String(),
    };
    try {
      await _post(body);
      // a follow-up gets its alarm at the exact minute right away
      if (outcome == 'follow_up') PhoneSetup.refreshAlarms();
      if (!mounted) return;
      setState(() => _recorded = true);
      toast(context, 'تم التسجيل ✓');
      // the result is recorded; attaching the call's recording is offered after it and can always be skipped
      await RecordingSheet.maybeShow(context, leadId: l.id, phone: _lastDialed ?? l.phone, openedAt: _openedAt);
      if (!mounted) return;
      await _finish(outcome, picked.label);
    } on ApiException catch (e) {
      if (e.code == 'NEEDS_REAL_CALL' && mounted) {
        final w = await askWrittenContact(context, _lead?.displayName ?? Terms.al(Session.terms.client));
        if (w != null) {
          try {
            await Api.post('/call-results', {...body, 'contactedVia': w.$1, 'contactNote': w.$2});
            if (!mounted) return;
            setState(() => _recorded = true);
            toast(context, 'تم التسجيل ✓');
            await _finish(outcome, picked.label);
            return;
          } catch (e2) {
            if (mounted) toast(context, errorText(e2));
          }
        }
      } else if (ResultOutbox.passing(e.status) && mounted) {
        await _queueOffline(body, l, offline: e.status == 0);
        return;
      } else if (mounted) {
        // the server's reason the result was refused (e.g. «اتصل به مرة أخرى قبل تسجيل نتيجة جديدة») is read at the top, closed by hand
        toast(context, e.message, duration: const Duration(seconds: 12));
      }
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    if (mounted) setState(() => _busy = false);
  }

  /// The result is in: the rep stays on the lead (to close it, message the client, or call again) and «التالي» moves on.
  /// The choice is cleared so the next result is a new one, and the lead is read again for its new status. A lead just
  /// postponed takes the rep to its place in «متابعة لاحقة» instead (not in an auto-dial session, which it would end).
  Future<void> _finish(String kind, String label, {bool reload = true}) async {
    if (!mounted) return;
    setState(() {
      _hasResult = true;
      _resultKind = kind;
      _resultLabel = label;
      _outcome = null;
      _remindAt = null;
      _requestId = null;
      _busy = false;
      _lastCall = null;
    });
    if (!reload) return;
    await _load();
    if (!mounted || kind != 'follow_up' || widget.autoDial) return;
    final l = _lead;
    // not over a call or a page the rep has opened meanwhile, nor for a lead the server keeps under another status
    if (l == null || l.status != 'follow_up' || !_recorded || !(ModalRoute.of(context)?.isCurrent ?? false)) return;
    ShellState.current?.openScheduled(CaseFocus(l.id, l.phone));
  }

  /// The ready WhatsApp messages: after a result, the one that fits it first (and sending counts as messaging the client).
  void _openMessages(Lead l) {
    final after = _hasResult && _recorded;
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => after
            ? LeadMessagesScreen(leadId: l.id, kind: _resultKind, label: _resultLabel, position: widget.position)
            : LeadMessagesScreen(leadId: l.id, kind: l.status, label: l.statusLabel, recorded: false),
      ),
    );
  }

  /// The WhatsApp button: the chat opens with the ready message that fits the lead's status, or empty when none does.
  void _whatsappNow() {
    final l = _lead!;
    final m = messageForStatus(_messages, l.status, label: l.statusLabel);
    if (m == null) {
      messageOnWhatsapp(context, l);
      return;
    }
    _sendMessage(m);
  }

  /// No internet, or the server busy for a moment: the result is kept on the phone and sent on its own once the server
  /// answers again.
  Future<void> _queueOffline(Map<String, dynamic> body, Lead l, {bool offline = true}) async {
    final keep = await confirm(context, offline ? 'لا يوجد اتصال بالإنترنت' : 'الخادم لا يستجيب الآن', 'احفظ النتيجة الآن، وستُرسل تلقائيًا عند عودة الاتصال.', yes: 'احفظها');
    if (!mounted) return;
    if (!keep) {
      setState(() => _busy = false);
      return;
    }
    await ResultOutbox.add(body, leadName: l.displayName);
    if (!mounted) return;
    setState(() => _recorded = true);
    toast(context, 'حُفظت النتيجة، وستُرسل عند عودة الإنترنت');
    final picked = _picked;
    await _finish('${body['outcome']}', picked?.label ?? '', reload: false);
  }

  /// Posts at once: the phone's background upload (4 s after the call ends) has usually sent the call already. Only when
  /// the server has not seen the call yet is the call log uploaded here, then the post retried with a growing delay.
  /// (It used to upload the whole log first on every result, which kept the rep waiting on the button.) The log goes up
  /// once (at most 6 s), then the post is tried again at once and once more after 2 s: about 8 s at worst, where it
  /// was up to four uploads over about 12 s.
  Future<void> _post(Map<String, dynamic> body) async {
    const delays = [0, 0, 2];
    for (var i = 0; i < delays.length; i++) {
      if (delays[i] > 0) await Future.delayed(Duration(seconds: delays[i]));
      try {
        await Api.post('/call-results', body);
        return;
      } on ApiException catch (e) {
        if (e.code != 'NEEDS_REAL_CALL' || i == delays.length - 1) rethrow;
        if (i == 0) {
          try {
            await DeviceCalls.sync().timeout(const Duration(seconds: 6));
          } catch (_) {}
        }
      }
    }
  }

  Future<void> _sendMessage(Map<String, dynamic> m) =>
      messageOnWhatsapp(context, _lead!, url: '${m['whatsappUrl'] ?? ''}', text: '${m['text'] ?? ''}');

  /// Closing by hand: the rep gives the reason and the lead leaves the list. It claims no call, so it needs no call-log
  /// check and no recording, and one tap at a time.
  Future<void> _closeLead() async {
    final l = _lead;
    if (l == null || _closing) return;
    _notesTimer?.cancel();
    await _saveName();
    if (!mounted) return;
    setState(() => _closing = true);
    final closed = await closeLeadFlow(context, l, notes: _notes.text);
    if (!mounted) return;
    setState(() => _closing = false);
    if (!closed) return;
    _notesSaved = _notes.text;
    setState(() => _recorded = true);
    Navigator.pop(context, true);
  }

  Future<void> _edit() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    final l = _lead!;
    final name = TextEditingController(text: l.unnamed ? '' : l.name);
    final alt = TextEditingController(text: l.altName ?? '');
    final altPhone = TextEditingController(text: l.altPhone ?? '');
    final own = l.source == 'rep'; // a lead the rep added: its numbers can be fixed and it can be deleted
    final phone = TextEditingController(text: l.phone);
    final whatsapp = TextEditingController(text: l.whatsappPhone ?? '');
    final ok = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        backgroundColor: Pal.high,
        title: const Text('تعديل البيانات'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(controller: name, decoration: const InputDecoration(labelText: 'الاسم')),
            const SizedBox(height: 8),
            TextField(controller: alt, decoration: const InputDecoration(labelText: 'اسم آخر')),
            const SizedBox(height: 8),
            TextField(controller: altPhone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'رقم آخر للتواصل (اختياري)', hintText: '01xxxxxxxxx أو +966…')),
            if (own) ...[
              const SizedBox(height: 8),
              TextField(controller: phone, keyboardType: TextInputType.phone, textDirection: TextDirection.ltr, decoration: const InputDecoration(labelText: 'رقم الاتصال')),
            ],
            const SizedBox(height: 8),
            // Any lead: the client may chat on a different number than the one they answer calls on.
            TextField(controller: whatsapp, keyboardType: TextInputType.phone, textDirection: TextDirection.ltr, decoration: const InputDecoration(labelText: 'رقم الواتساب (اختياري)', hintText: 'سيبه فاضي لو نفس رقم الاتصال', helperText: 'الواتساب والرسائل تروح عليه، والاتصال يفضل على الرقم الأساسي', helperMaxLines: 2)),
            const SizedBox(height: 8),
            Text(own ? 'هذا ${Session.terms.lead} أضفته بنفسك، فيمكنك تصحيح رقمه أو حذفه.' : 'رقم الاتصال الأساسي يُعدَّل من لوحة التحكم فقط.', style: TextStyle(color: Pal.muted, fontSize: 12)),
          ]),
        ),
        actions: [
          if (own) TextButton(onPressed: () => Navigator.pop(c, 'delete'), child: Text('حذف ${Terms.al(Session.terms.lead)}', style: TextStyle(color: Pal.error))),
          TextButton(onPressed: () => Navigator.pop(c, 'cancel'), child: const Text('إلغاء')),
          TextButton(onPressed: () => Navigator.pop(c, 'save'), child: const Text('حفظ')),
        ],
      ),
    );
    if (ok == 'delete' && own) {
      await _deleteOwn();
      return;
    }
    if (ok != 'save') return;
    try {
      await Api.patch('/leads/${l.id}', {
        'name': name.text.trim(),
        'altName': alt.text.trim(),
        'altPhone': altPhone.text.trim(),
        if (own && phone.text.trim() != l.phone) 'phone': phone.text.trim(),
        if (whatsapp.text.trim() != (l.whatsappPhone ?? '')) 'whatsappPhone': whatsapp.text.trim(),
      });
      if (mounted) toast(context, 'حُدّثت البيانات ✓');
      _load();
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  /// The bottom bar is shown in an auto-dial session and once a result is recorded: the rep can always see it without
  /// scrolling, to close the lead (the session then moves on to the next one) or to move on.
  bool get _actionBar => widget.autoDial || _hasResult;

  Widget _bottomBar() => SafeArea(
        minimum: const EdgeInsets.fromLTRB(16, 8, 16, 12),
        child: Row(children: [
          Expanded(
            child: OutlinedButton.icon(
              onPressed: _closing || _busy ? null : _closeLead,
              style: OutlinedButton.styleFrom(foregroundColor: Pal.error, side: BorderSide(color: Pal.error.withValues(alpha: 0.6))),
              icon: const Icon(Icons.block_rounded),
              label: Text(_closing ? 'جارٍ الإغلاق…' : Session.terms['act_close']),
            ),
          ),
          if (_hasResult) ...[
            const SizedBox(width: 10),
            Expanded(
              child: FilledButton.icon(
                onPressed: _busy || _closing ? null : _next,
                style: FilledButton.styleFrom(backgroundColor: Pal.teal, foregroundColor: Colors.black),
                icon: const Icon(Icons.arrow_forward_rounded),
                label: const Text('التالي'),
              ),
            ),
          ],
        ]),
      );

  /// The lead has a live booking: the visit's time, and once it has passed, whether the client came.
  Widget _bookedBanner(Lead l) {
    final at = l.activeBookingAt == null ? null : parseWall(l.activeBookingAt!);
    final passed = at != null && at.isBefore(DateTime.now());
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: Pal.teal.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(14), border: Border.all(color: Pal.teal.withValues(alpha: 0.35))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Icons.event_available_rounded, color: Pal.teal),
          const SizedBox(width: 10),
          Expanded(child: Text('لهذا ${Terms.al(Session.terms.client)} ${Session.terms.booking}${at == null ? '' : ' — ${prettyDate(at)}'}', style: TextStyle(color: Pal.teal, fontWeight: FontWeight.w700))),
        ]),
        const SizedBox(height: 6),
        Text(
          passed
              ? 'فات الموعد: سجّل هل حضر أم لا، أو أجّل موعده إلى يوم آخر. والإلغاء من بطاقة ${Terms.al(Session.terms.booking)} في ${Terms.al(Session.terms.followups)}.'
              : 'لا تُسجَّل النتائج العادية على ${Session.terms.client} محجوز. إن طلب يومًا آخر فاضغط «تأجيل الموعد»، أما التأكيد والإلغاء فمن بطاقة ${Terms.al(Session.terms.booking)} في ${Terms.al(Session.terms.followups)}.',
          style: TextStyle(color: Pal.muted, fontSize: 12, height: 1.5),
        ),
        if (passed) ...[
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: () => _attendance(true), child: Text('${Session.terms['attended']}', style: TextStyle(color: Pal.teal)))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton(onPressed: () => _attendance(false), child: Text('لم يحضر', style: TextStyle(color: Pal.warn)))),
          ]),
        ],
        const SizedBox(height: 8),
        SizedBox(
          width: double.infinity,
          child: OutlinedButton.icon(onPressed: _postpone, icon: Icon(Icons.event_repeat_rounded, color: Pal.accent), label: Text('تأجيل الموعد', style: TextStyle(color: Pal.accent))),
        ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = _lead;
    return PopScope<Object?>(
      // after a result, back leaves with `true` like «التالي»
      canPop: !_hasResult && (!_callPlaced || _recorded),
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _next();
      },
      child: Scaffold(
      appBar: AppBar(
        title: Text(widget.position == null ? (l?.displayName ?? '${Terms.al(Session.terms.lead)}') : '${l?.displayName ?? '${Terms.al(Session.terms.lead)}'} · ${widget.position}'),
        actions: [
          if (l != null) IconButton(onPressed: _transfer, tooltip: 'نقل إلى زميل', icon: const Icon(Icons.swap_horiz_rounded)),
          if (l != null) IconButton(onPressed: _edit, icon: const Icon(Icons.edit_outlined)),
        ],
      ),
      bottomNavigationBar: _actionBar && l != null ? _bottomBar() : null,
      body: _error != null
          ? ErrorBox(_error!, _load)
          : l == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(padding: const EdgeInsets.all(16), children: [
                  // the client registered again (and may be booked already): said first, before any call
                  if (l.repeatWarning != null)
                    Container(
                      margin: const EdgeInsets.only(bottom: 10),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(color: Pal.warn.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(12), border: Border.all(color: Pal.warn.withValues(alpha: 0.5))),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Icon(Icons.warning_amber_rounded, color: Pal.warn),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(l.repeatWarning!, style: TextStyle(color: Pal.warn, fontWeight: FontWeight.w700)),
                            const SizedBox(height: 2),
                            Text('التكرار من العميل نفسه وليس من النظام${l.bookedBeforeAt != null ? '؛ راجع حجزه قبل الاتصال' : ''}', style: TextStyle(color: Pal.muted, fontSize: 12)),
                          ]),
                        ),
                      ]),
                    ),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(children: [Avatar(l.displayName), const SizedBox(width: 12), Expanded(child: Align(alignment: AlignmentDirectional.centerStart, child: CopyPhone(l.phone, style: mono.copyWith(fontSize: 17)))), _statusChip(l)]),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _name,
                          readOnly: !Session.canWork,
                          textInputAction: TextInputAction.done,
                          onChanged: (_) => setState(() {}),
                          onSubmitted: (_) => _saveName(),
                          decoration: InputDecoration(
                            isDense: true,
                            labelText: 'اسم ${Terms.al(Session.terms.client)}',
                            hintText: 'اكتب الاسم الذي تريده',
                            prefixIcon: const Icon(Icons.badge_outlined, size: 20),
                            helperText: _nameDirty ? 'يُحفظ الاسم الجديد مع النتيجة' : null,
                          ),
                        ),
                        // where the lead belongs: its campaign, its doctor and the service it asked about
                        if (l.campaignName != null || l.doctorName != null || l.serviceName != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 8),
                            child: Wrap(spacing: 14, runSpacing: 4, children: [
                              if (l.campaignName != null) _Info(Icons.campaign_rounded, '${Session.terms.campaign}: ${l.campaignName}'),
                              if (l.version > 1) _Info(Icons.history_rounded, 'v${l.version}${l.sourceLabel.isNotEmpty ? ' · ${l.sourceLabel}' : ''}: سجّل من قبل، وهذا تسجيله الجديد'),
                              if (l.contactedBefore) _Info(Icons.mark_chat_read_rounded, 'تم التواصل معه من قبل'),
                              if (l.doctorName != null) _Info(Icons.medical_services_rounded, '${Session.terms.unit}: ${l.doctorName}'),
                              if (l.serviceName != null) _Info(Icons.local_offer_rounded, '${Session.terms.service}: ${l.serviceName}'),
                            ]),
                          ),
                        Align(
                          alignment: AlignmentDirectional.centerStart,
                          child: TextButton.icon(
                            onPressed: _busy || _closing ? null : _changeDoctor,
                            icon: const Icon(Icons.published_with_changes_rounded, size: 18),
                            label: Text('تغيير ${Terms.al(Session.terms.unit)}'),
                          ),
                        ),
                        // «آخر متابعة»: the last call, note, result or message on the lead, by anyone
                        Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: _Info(Icons.update_rounded, l.lastContactAt == null ? 'لم تتم متابعته بعد' : 'آخر متابعة: ${followupTime(l.lastContactAt!)}'),
                        ),
                        if (l.chasing || l.nextAction != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 8),
                            child: Wrap(spacing: 6, runSpacing: 4, children: [
                              if (l.chasing) Chip2(l.attemptsLabel, color: Pal.muted),
                              if (l.nextAction?.action == 'call' && l.nextAction!.label.isNotEmpty) Chip2(l.nextAction!.label, color: Pal.warn),
                            ]),
                          ),
                        if (l.whatsappPhone != null) Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Row(children: [
                            const Icon(Icons.chat_rounded, color: Pal.whatsapp, size: 18),
                            const SizedBox(width: 6),
                            Expanded(child: Text('واتساب: ${l.whatsappPhone}', textDirection: TextDirection.ltr, textAlign: TextAlign.right, style: TextStyle(color: Pal.muted))),
                            IconButton(onPressed: () => openWhatsapp(context, l.whatsappPhone!), icon: const Icon(Icons.chat, color: Pal.whatsapp)),
                          ]),
                        ),
                        if (l.altPhone != null) Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Row(children: [
                            Expanded(child: Text('${l.altName ?? 'رقم آخر'}: ${l.altPhone}', style: TextStyle(color: Pal.muted))),
                            IconButton(onPressed: () => _call(l.altPhone!), icon: Icon(Icons.call, color: Pal.teal)),
                            IconButton(onPressed: () => openWhatsapp(context, l.altPhone!), icon: const Icon(Icons.chat, color: Pal.whatsapp)),
                          ]),
                        ),
                      ]),
                    ),
                  ),
                  const SizedBox(height: 12),
                  if (l.activeBookingId != null) _bookedBanner(l),
                  // Outside the working hours (the only lock left): the call button is locked and says why.
                  if (l.callBlock != null)
                    Container(
                      margin: const EdgeInsets.only(bottom: 10),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(color: Pal.warn.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(14)),
                      child: Row(children: [
                        Icon(Icons.lock_clock, color: Pal.warn),
                        const SizedBox(width: 10),
                        Expanded(child: Text(l.callBlock!, style: TextStyle(color: Pal.warn, fontWeight: FontWeight.w600))),
                      ]),
                    ),
                  // The call button is always here, whatever the lead's status. Being chased: calls only. Calls used up: the
                  // last try is WhatsApp, and the call button stays beside it. Answered: either.
                  if (l.lastStep)
                    Row(children: [
                      Expanded(child: GreenButton(_dialing ? 'جارٍ الاتصال…' : Session.terms['act_call'], Icons.call, () => _callAsk(), color: l.callBlock == null ? null : Pal.muted, busy: _dialing)),
                      const SizedBox(width: 10),
                      Expanded(
                        child: GreenButton('راسله عبر واتساب${l.whatsappCount > 0 ? ' ✓${l.whatsappCount}' : ''}', Icons.chat, _whatsappNow,
                            color: Pal.whatsapp, fg: Colors.black, onLongPress: () => chooseWhatsapp(context, force: true)),
                      ),
                    ])
                  else if (l.chasing)
                    GreenButton(_dialing ? 'جارٍ الاتصال…' : Session.terms['act_call'], Icons.call, () => _callAsk(), color: l.callBlock == null ? null : Pal.muted, busy: _dialing)
                  else
                    Row(children: [
                      Expanded(child: GreenButton(_dialing ? 'جارٍ الاتصال…' : Session.terms['act_call'], Icons.call, () => _callAsk(), color: l.callBlock == null ? null : Pal.muted, busy: _dialing)),
                      const SizedBox(width: 10),
                      Expanded(
                        child: GreenButton('${Session.terms['act_whatsapp']}${l.whatsappCount > 0 ? ' ✓${l.whatsappCount}' : ''}', Icons.chat, _whatsappNow,
                            color: Pal.whatsapp, fg: Colors.black, onLongPress: () => chooseWhatsapp(context, force: true)),
                      ),
                    ]),
                  if (_checkingCall)
                    const Padding(padding: EdgeInsets.only(top: 10), child: LinearProgressIndicator(minHeight: 2))
                  else if (_lastCall != null && !_recorded)
                    _CallBanner(call: _lastCall!, onRedial: _callAsk),
                  // The ready WhatsApp messages open any time, even mid-chase: to send one, copy it or forward it, or
                  // to open an empty chat with the client.
                  if (l.lastStep || !l.chasing)
                    if (messageForStatus(_messages, l.status, label: l.statusLabel) case final fit?)
                      Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: Text('زر واتساب يفتح رسالة «${fit['title'] ?? ''}» جاهزة', style: TextStyle(color: Pal.muted, fontSize: 12)),
                      ),
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    onPressed: () => _openMessages(l),
                    icon: const Icon(Icons.forum_outlined, color: Pal.whatsapp),
                    label: Text(_messages.isEmpty ? 'رسائل الواتساب' : 'رسائل الواتساب (${_messages.length})'),
                  ),
                  // the lead's story, right above the call's result: its events (in the rep's chosen order) and its last phone calls
                  if (_events.isNotEmpty || _phoneCalls.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    Row(children: [
                      const Expanded(child: Text('السجل', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                      if (_events.isNotEmpty) SortToggle(page: 'lead-log', onChanged: () => setState(() => _events = _events.reversed.toList())),
                    ]),
                    for (final e in _events) _EventRow(e),
                    if (_phoneCalls.isNotEmpty) ...[
                      Padding(
                        padding: const EdgeInsets.only(top: 12, bottom: 4),
                        child: Text('مكالمات التليفون', style: TextStyle(color: Pal.muted, fontWeight: FontWeight.w700, fontSize: 13)),
                      ),
                      // enough to answer "when did anyone last get through", not the whole log
                      for (final c in Session.inOrder('lead-log', _phoneCalls.take(8).toList().reversed)) _PhoneCallRow(c), // the last 8, in the rep's chosen order
                    ],
                  ],
                  const SectionTitle('نتيجة المكالمة'),
                  OutcomeGrid(selected: _outcome, onChoose: _choose),
                  if (_picked?.kind == 'follow_up') ...[
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: _pickRemind,
                      icon: const Icon(Icons.alarm_rounded),
                      label: Text(_remindAt == null ? 'اختر يوم وساعة الاتصال' : 'موعد الاتصال: ${prettyDate(_remindAt!)}'),
                    ),
                    if (_remindAt != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text('سيصلك إشعار في هذا الموعد يفتح ${Terms.al(Session.terms.client)}، ويظهر في ${Terms.al(Session.terms.followups)}.', style: TextStyle(color: Pal.muted, fontSize: 12)),
                      ),
                  ],
                  const SizedBox(height: 12),
                  TextField(
                    controller: _notes,
                    maxLines: 3,
                    onChanged: _notesChanged,
                    onEditingComplete: _saveNotes,
                    decoration: InputDecoration(
                      labelText: 'ملاحظات على ${Terms.al(Session.terms.client)}',
                      hintText: 'اتصل بعد 6 — يسأل عن السعر — رقم والدته…',
                      helperText: _notesState.isEmpty ? null : _notesState,
                      suffixIcon: IconButton(tooltip: 'إملاء بالصوت', icon: const Icon(Icons.mic_none), onPressed: _dictate),
                    ),
                  ),
                  const SizedBox(height: 12),
                  FilledButton(onPressed: (_busy || _outcome == null) ? null : _submit, child: Text(_busy ? 'جارٍ التسجيل…' : (_picked?.kind == 'booked' ? Session.terms['act_book'] : 'تم'))),
                  // the result is recorded and the rep is still here: close the lead if needed, then move on
                  if (_hasResult) ...[
                    const SizedBox(height: 10),
                    Row(children: [
                      Icon(Icons.check_circle_rounded, color: Pal.teal, size: 20),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          (_resultLabel ?? '').isEmpty ? 'سُجّلت النتيجة' : 'سُجّلت النتيجة: $_resultLabel',
                          style: TextStyle(color: Pal.teal, fontWeight: FontWeight.w700),
                        ),
                      ),
                    ]),
                  ],
                  // in an auto-dial session, or once a result is in, «قفل» and «التالي» sit in the bar at the bottom
                  if (!_actionBar) ...[
                    const SizedBox(height: 8),
                    TextButton(onPressed: _closing ? null : _closeLead, child: Text(_closing ? 'جارٍ الإغلاق…' : Session.terms['act_close'], style: TextStyle(color: Pal.error))),
                  ],

                ]),
      ),
    );
  }
}

/// "07/11 · 9:49 م" in the phone's own time (the server sends UTC).
String _when(DateTime d) {
  final l = d.toLocal(), now = DateTime.now();
  final h = l.hour % 12 == 0 ? 12 : l.hour % 12;
  final t = '$h:${l.minute.toString().padLeft(2, '0')} ${l.hour >= 12 ? 'م' : 'ص'}';
  final day = DateTime(l.year, l.month, l.day), today = DateTime(now.year, now.month, now.day);
  if (day == today) return 'النهاردة · $t';
  if (day == today.subtract(const Duration(days: 1))) return 'امبارح · $t';
  final date = '${l.day.toString().padLeft(2, '0')}/${l.month.toString().padLeft(2, '0')}';
  return '${l.year == now.year ? date : '$date/${l.year}'} · $t';
}

DateTime? _utc(String? s) => s == null || s.isEmpty ? null : DateTime.tryParse('${s.replaceFirst(' ', 'T').replaceAll('Z', '')}Z');

/// One line of the lead's story: an icon for what kind of thing happened, what it was, when and by whom.
class _EventRow extends StatelessWidget {
  const _EventRow(this.e);
  final LeadEvent e;

  static (IconData, Color) _look(LeadEvent e) => switch (e.type) {
        'booking' => (Icons.event_available_rounded, Pal.teal),
        'note' => (Icons.sticky_note_2_outlined, Pal.muted),
        'handover' => (Icons.swap_horiz_rounded, Pal.primary),
        'whatsapp' => (Icons.chat_rounded, const Color(0xFF25D366)),
        'written_contact' => (Icons.edit_note_rounded, Pal.primary),
        'inbound_call' => (e.label.contains('محدش') ? Icons.phone_missed_rounded : Icons.phone_callback_rounded, e.label.contains('محدش') ? Pal.warn : Pal.teal),
        'reminder_call' => (Icons.alarm_rounded, Pal.primary),
        'status_update' => (Icons.flag_outlined, Pal.primary),
        _ => (e.label.contains('لم يرد') || e.label.contains('مغلق') ? Icons.phone_missed_rounded : Icons.phone_rounded, e.label.contains('لم يرد') || e.label.contains('مغلق') ? Pal.warn : Pal.primary),
      };

  @override
  Widget build(BuildContext context) {
    final (icon, color) = _look(e);
    final at = _utc(e.time);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Padding(padding: const EdgeInsets.only(top: 2), child: Icon(icon, size: 18, color: color)),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(e.label, style: const TextStyle(fontWeight: FontWeight.w600)),
            Text([if (at != null) _when(at) else if (e.time != null) e.time!, if (e.repName != null) e.repName!].join(' — '),
                style: TextStyle(color: Pal.muted, fontSize: 12)),
          ]),
        ),
      ]),
    );
  }
}

/// One call from the phone's log: direction, length, when, whose phone.
class _PhoneCallRow extends StatelessWidget {
  const _PhoneCallRow(this.c);
  final LeadPhoneCall c;

  @override
  Widget build(BuildContext context) {
    final s = c.seconds;
    final length = s <= 0 ? 'مردّش' : s < 60 ? '$s ثانية' : '${s ~/ 60} دقيقة';
    final parts = [c.directionLabel, length, if (c.at != null) _when(c.at!), if (c.repName != null) c.repName!, if (!c.matched) 'قبل ما الليد يدخل السيستم'];
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(children: [
        Icon(Icons.smartphone_rounded, size: 15, color: Pal.muted),
        const SizedBox(width: 8),
        Expanded(child: Text(parts.join(' · '), style: TextStyle(color: Pal.muted, fontSize: 12))),
      ]),
    );
  }
}

/// What the phone's log says about the call just made: unanswered (ring again from here) or answered (its length).
class _CallBanner extends StatelessWidget {
  const _CallBanner({required this.call, required this.onRedial});
  final LastCall call;
  final VoidCallback onRedial;

  @override
  Widget build(BuildContext context) {
    if (call.answered) {
      final m = call.seconds ~/ 60, sec = call.seconds % 60;
      return Padding(
        padding: const EdgeInsets.only(top: 10),
        child: Card(
          child: ListTile(
            leading: Icon(Icons.call_made, color: Pal.teal),
            title: Text('مكالمة مدتها $m:${sec.toString().padLeft(2, '0')}'),
            subtitle: Text('سجّل نتيجتها بالأسفل', style: TextStyle(color: Pal.muted, fontSize: 12)),
          ),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Card(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          child: Row(children: [
            Icon(Icons.phone_missed, color: Pal.warn),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(call.outgoing ? 'لم يرد ${Terms.al(Session.terms.client)}' : 'لم تكتمل المكالمة', style: const TextStyle(fontWeight: FontWeight.w700)),
                Text('أعد الاتصال من هنا، أو سجّل النتيجة بالأسفل', style: TextStyle(color: Pal.muted, fontSize: 12)),
              ]),
            ),
            FilledButton.icon(
              onPressed: onRedial,
              // the theme's full-width minimum would overflow inside a row
              style: FilledButton.styleFrom(minimumSize: const Size(0, 44), padding: const EdgeInsets.symmetric(horizontal: 14)),
              icon: const Icon(Icons.call, size: 18),
              label: const Text('إعادة الاتصال'),
            ),
          ]),
        ),
      ),
    );
  }
}

/// One line of where the lead belongs (campaign, doctor, service): a small icon and the words.
class _Info extends StatelessWidget {
  const _Info(this.icon, this.text);
  final IconData icon;
  final String text;
  @override
  Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 15, color: Pal.accent),
        const SizedBox(width: 5),
        Flexible(child: Text(text, style: TextStyle(color: Pal.muted, fontSize: 13))),
      ]);
}

/// A list to pick one from (the colleagues a lead can be handed to, the doctors a client can go to), with a search by
/// name for a long one. Closes with the picked value.
class _Picker<T> extends StatefulWidget {
  const _Picker({required this.title, required this.subtitle, required this.noMatch, required this.items});
  final String title;
  final String subtitle;
  final String noMatch;
  final List<({T value, String name, String? note})> items;
  @override
  State<_Picker<T>> createState() => _PickerState<T>();
}

class _PickerState<T> extends State<_Picker<T>> {
  String _q = '';
  @override
  Widget build(BuildContext context) {
    final q = _q.trim();
    final list = q.isEmpty ? widget.items : widget.items.where((r) => r.name.contains(q) || (r.note ?? '').contains(q)).toList();
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 16, 16, 8 + MediaQuery.of(context).viewInsets.bottom),
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.7),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(widget.title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            const SizedBox(height: 4),
            Text(widget.subtitle, style: TextStyle(color: Pal.muted, fontSize: 12.5)),
            if (widget.items.length > 6) ...[
              const SizedBox(height: 10),
              TextField(onChanged: (v) => setState(() => _q = v), decoration: const InputDecoration(hintText: 'ابحث بالاسم', prefixIcon: Icon(Icons.search_rounded))),
            ],
            const SizedBox(height: 8),
            Flexible(
              child: list.isEmpty
                  ? Padding(padding: const EdgeInsets.all(16), child: Text(widget.noMatch, style: TextStyle(color: Pal.muted)))
                  : ListView(shrinkWrap: true, children: [
                      for (final r in list)
                        ListTile(
                          leading: Avatar(r.name),
                          title: Text(r.name),
                          subtitle: (r.note ?? '').isEmpty ? null : Text(r.note!, style: TextStyle(color: Pal.muted, fontSize: 12.5)),
                          onTap: () => Navigator.pop(context, r.value),
                        ),
                    ]),
            ),
          ]),
        ),
      ),
    );
  }
}
