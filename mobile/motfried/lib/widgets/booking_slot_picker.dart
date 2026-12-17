import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';

/// Day and time of a booking, picked from day buttons and a grid of 15-minute time boxes instead of the calendar and the
/// clock. The rep taps a box; nothing scrolls into place (owner, 2026-12-17: the 10-minute reel was slow to use).
///
/// Each day button shows how many bookings the doctor already has that day, coloured by how full the day is against
/// the number of 15-minute slots in the working hours (the campaign's own, else the doctor's, else 09:00–23:00).
/// Each box says whether the doctor already has a booking at that time. Nothing is blocked: a busy slot,
/// an hour outside the working hours («كل اليوم») or a day gone by («يوم آخر») can still be chosen.
///
/// With [leadId] the doctor and hours are the lead's (and its own booking is not counted); [doctorId] names the doctor
/// of a several-doctor campaign. [pastOnly] shows the last 30 days instead of the next 30 («كشف قديم»).
Future<DateTime?> pickBookingSlot(
  BuildContext context, {
  int? leadId,
  int? doctorId,
  String? title,
  bool pastOnly = false,
  DateTime? initial,
}) {
  return showModalBottomSheet<DateTime>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Pal.bg,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
    builder: (_) => FractionallySizedBox(
      heightFactor: 0.92,
      child: _SlotPicker(leadId: leadId, doctorId: doctorId, title: title, pastOnly: pastOnly, initial: initial),
    ),
  );
}

/// Day and time of a call the client asked for («كلموني بكرة الساعة ٥»), on the same day buttons and 15-minute boxes.
/// No bookings are counted; the boxes run over the company's calling hours (the whole day with «كل اليوم»), and only a
/// moment still ahead can be confirmed, since the phone rings for it.
Future<DateTime?> pickCallbackTime(BuildContext context, {DateTime? initial, String? title}) {
  return showModalBottomSheet<DateTime>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Pal.bg,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
    builder: (_) => FractionallySizedBox(
      heightFactor: 0.85,
      child: _SlotPicker(title: title ?? 'متى نتصل به؟', initial: initial, callback: true),
    ),
  );
}

String _day(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
String _hm(int minutes) => '${(minutes ~/ 60).toString().padLeft(2, '0')}:${(minutes % 60).toString().padLeft(2, '0')}';
int _min(String hm) {
  final p = hm.split(':');
  return (int.tryParse(p[0]) ?? 0) * 60 + (p.length > 1 ? int.tryParse(p[1]) ?? 0 : 0);
}

String _time12(int minutes) {
  final h = minutes ~/ 60;
  final m = minutes % 60;
  final h12 = h % 12 == 0 ? 12 : h % 12;
  return '$h12:${m.toString().padLeft(2, '0')} ${h < 12 ? 'ص' : 'م'}';
}

const _shortDays = ['اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت', 'أحد'];
const _shortMonths = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/// How full a day is: 0 = free (green), under half = amber, under 80 % = orange, 80 % or more = red.
Color loadColor(int count, int slotsPerDay) {
  if (count <= 0) return Pal.teal;
  final r = count / (slotsPerDay <= 0 ? 1 : slotsPerDay);
  if (r >= 0.8) return Pal.error;
  if (r >= 0.5) return Pal.warn;
  return Pal.primary;
}

class _SlotPicker extends StatefulWidget {
  const _SlotPicker({this.leadId, this.doctorId, this.title, this.pastOnly = false, this.initial, this.callback = false});
  final int? leadId;
  final int? doctorId;
  final String? title;
  final bool pastOnly;
  final DateTime? initial;
  /// A call-back time ([pickCallbackTime]) rather than a booking.
  final bool callback;
  @override
  State<_SlotPicker> createState() => _SlotPickerState();
}

class _SlotPickerState extends State<_SlotPicker> {
  static const _stripDays = 31;
  static const _step = 15;
  static const _columns = 4;
  static const _boxHeight = 56.0;
  static const _gap = 8.0;

  late final List<DateTime> _strip;
  late DateTime _selectedDay;
  int? _selectedMinute;
  String _workStart = '09:00';
  String _workEnd = '23:00';
  int _slotsPerDay = 56;
  bool _hasDoctor = true;
  bool _loading = true;
  String? _error;
  bool _wholeDay = false;
  final Map<String, int> _days = {};
  final Map<String, int> _slots = {}; // 'YYYY-MM-DD HH:mm' (on the quarter hour) → bookings
  final Set<String> _loadedExtra = {};
  final _grid = ScrollController();
  final _stripCtl = ScrollController();

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    _strip = widget.pastOnly
        ? [for (var i = _stripDays - 1; i >= 0; i--) today.subtract(Duration(days: i))]
        : [for (var i = 0; i < _stripDays; i++) today.add(Duration(days: i))];
    if (widget.callback) {
      // the company's calling hours (sent with every lead read); 09:00–23:00 until they are known
      if (Session.callFrom.contains(':')) _workStart = Session.callFrom;
      if (Session.callTo.contains(':')) _workEnd = Session.callTo;
    }
    final init = widget.initial;
    // a call-back asked for once the hours are over can only be tomorrow
    final afterHours = widget.callback && init == null && now.hour * 60 + now.minute >= _min(_workEnd) - 10;
    _selectedDay = init != null ? DateTime(init.year, init.month, init.day) : (afterHours ? today.add(const Duration(days: 1)) : today);
    if (init != null) _selectedMinute = init.hour * 60 + init.minute;
    // after the first frame: _load may set state straight away
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _load(_strip.first, _strip.last).then((_) async {
        if (!mounted) return;
        if (!_inStrip(_selectedDay)) await _loadDay(_selectedDay);
        if (!mounted) return;
        _showSelected();
        if (widget.pastOnly) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (_stripCtl.hasClients) _stripCtl.jumpTo(_stripCtl.position.maxScrollExtent);
          });
        }
      });
    });
  }

  @override
  void dispose() {
    _grid.dispose();
    _stripCtl.dispose();
    super.dispose();
  }

  bool _inStrip(DateTime d) => _strip.any((s) => s.year == d.year && s.month == d.month && s.day == d.day);

  String _path(DateTime from, DateTime to) {
    final range = 'from=${_day(from)}&to=${_day(to)}';
    if (widget.leadId != null) {
      return '/leads/${widget.leadId}/booking-load?$range${widget.doctorId != null ? '&doctorId=${widget.doctorId}' : ''}';
    }
    return '/doctors/${widget.doctorId}/booking-load?$range';
  }

  Future<void> _load(DateTime from, DateTime to) async {
    if (widget.callback || (widget.leadId == null && widget.doctorId == null)) {
      // nobody to count for: the default hours, every slot free
      setState(() {
        _hasDoctor = false;
        _loading = false;
        if (widget.callback) _slotsPerDay = _minutes.length;
      });
      return;
    }
    try {
      final r = await Api.get(_path(from, to));
      if (!mounted) return;
      setState(() {
        _workStart = '${r['workStart'] ?? '09:00'}';
        _workEnd = '${r['workEnd'] ?? '23:00'}';
        _hasDoctor = r['doctorId'] != null;
        // counted on the quarter hour here, whatever step the server counts in
        final serverStep = (r['slotMinutes'] as num?)?.toInt() ?? 10;
        final perDay = (r['slotsPerDay'] as num?)?.toInt();
        _slotsPerDay = perDay == null ? 56 : (perDay * serverStep / _step).ceil();
        for (final d in (r['days'] as List?) ?? const []) {
          final m = Map<String, dynamic>.from(d as Map);
          _days['${m['date']}'] = (m['count'] as num?)?.toInt() ?? 0;
        }
        for (final s in (r['slots'] as List?) ?? const []) {
          final m = Map<String, dynamic>.from(s as Map);
          final k = '${m['date']} ${_hm(_floor(_min('${m['time']}')))}';
          _slots[k] = (_slots[k] ?? 0) + ((m['count'] as num?)?.toInt() ?? 0);
        }
        _loading = false;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = 'تعذّر تحميل الحجوزات الحالية — يمكنك الاختيار عادي';
        });
      }
    }
  }

  Future<void> _loadDay(DateTime d) async {
    final k = _day(d);
    if (_inStrip(d) || _loadedExtra.contains(k)) return;
    _loadedExtra.add(k);
    await _load(d, d);
  }

  static int _floor(int m) => (m ~/ _step) * _step;

  /// The minutes of the boxes: the working hours, or the whole day with «كل اليوم».
  List<int> get _minutes {
    var start = _wholeDay ? 0 : _min(_workStart);
    var end = _wholeDay ? 24 * 60 : _min(_workEnd);
    if (end <= start) {
      start = _min('09:00');
      end = _min('23:00');
    }
    start = _floor(start);
    return [for (var m = start; m < end; m += _step) m];
  }

  bool _inHours(int m) {
    final s = _min(_workStart);
    final e = _min(_workEnd);
    return e > s ? m >= s && m < e : true;
  }

  int _count(DateTime d, int m) => _slots['${_day(d)} ${_hm(m)}'] ?? 0;

  /// Scrolls the boxes to the chosen time, else (today) to the first time still ahead, else to the start of the hours.
  /// Nothing is chosen for the rep: a box is only chosen by a tap, or by the time the picker was opened with.
  void _showSelected() {
    final list = _minutes;
    if (list.isEmpty) return;
    int target;
    if (_selectedMinute != null) {
      target = _selectedMinute!;
    } else {
      final now = DateTime.now();
      final isToday = _day(_selectedDay) == _day(now);
      final from = isToday ? now.hour * 60 + now.minute : -1;
      target = list.firstWhere((m) => m + _step > from, orElse: () => list.first);
    }
    var index = list.indexOf(_floor(target));
    if (index < 0) index = target < list.first ? 0 : list.length - 1;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_grid.hasClients) return;
      final row = index ~/ _columns;
      final offset = (row * (_boxHeight + _gap)).clamp(0.0, _grid.position.maxScrollExtent);
      _grid.jumpTo(offset);
    });
  }

  void _pickDay(DateTime d) {
    setState(() {
      _selectedDay = d;
      _selectedMinute = null;
    });
    _showSelected();
    _loadDay(d).then((_) {
      if (mounted) _showSelected();
    });
  }

  Future<void> _otherDay() async {
    final now = DateTime.now();
    final d = await showDatePicker(
      context: context,
      initialDate: _selectedDay,
      // any day, even one gone by: the call center books after the fact too
      firstDate: widget.callback ? DateTime(now.year, now.month, now.day) : now.subtract(const Duration(days: 3 * 365)),
      lastDate: widget.pastOnly ? now : now.add(const Duration(days: 365)),
      helpText: widget.callback ? 'اختر اليوم' : 'اختار يوم',
    );
    if (d == null || !mounted) return;
    _pickDay(DateTime(d.year, d.month, d.day));
  }

  DateTime? get _result {
    final m = _selectedMinute;
    if (m == null) return null;
    return DateTime(_selectedDay.year, _selectedDay.month, _selectedDay.day, m ~/ 60, m % 60);
  }

  @override
  Widget build(BuildContext context) {
    final unit = Session.terms.unit;
    final res = _result;
    final cb = widget.callback;
    // a call-back rings on the phone: only a moment still ahead
    final gone = cb && res != null && !res.isAfter(DateTime.now());
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Center(child: Container(width: 40, height: 4, decoration: BoxDecoration(color: Pal.border, borderRadius: BorderRadius.circular(9)))),
          const SizedBox(height: 10),
          Text(widget.title ?? 'اختار يوم ووقت ${Terms.al(Session.terms.visit)}', style: TextStyle(color: Pal.heading, fontWeight: FontWeight.w800, fontSize: 17)),
          const SizedBox(height: 4),
          Text(
            cb
                ? 'مواعيد الاتصال: من ${_time12(_min(_workStart))} إلى ${_time12(_min(_workEnd))}. اختر اليوم ثم الساعة، وسيصلك إشعار في الموعد يفتح ${Terms.al(Session.terms.client)}.'
                : _hasDoctor
                ? 'مواعيد الشغل: من ${_time12(_min(_workStart))} إلى ${_time12(_min(_workEnd))} — الرقم فوق كل يوم = حجوزات ${Terms.al(unit)} فيه'
                : 'اختار ${Terms.al(unit)} الأول عشان تظهر حجوزاته — المواعيد الافتراضية من 9 ص إلى 11 م',
            style: TextStyle(color: Pal.muted, fontSize: 12),
          ),
          if (_error != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(_error!, style: TextStyle(color: Pal.warn, fontSize: 12))),
          const SizedBox(height: 10),
          SizedBox(
            height: 96,
            child: Row(children: [
              Expanded(
                child: ListView.separated(
                  controller: _stripCtl,
                  scrollDirection: Axis.horizontal,
                  itemCount: _strip.length,
                  separatorBuilder: (_, _) => const SizedBox(width: 8),
                  itemBuilder: (_, i) => _dayButton(_strip[i]),
                ),
              ),
              const SizedBox(width: 8),
              _otherDayButton(),
            ]),
          ),
          const SizedBox(height: 8),
          if (!cb) ...[_legend(), const SizedBox(height: 8)],
          Row(children: [
            Expanded(
              child: Text(
                '${_shortDays[_selectedDay.weekday - 1]} ${_selectedDay.day} ${_shortMonths[_selectedDay.month - 1]}${cb ? '' : ' — ${_days[_day(_selectedDay)] ?? 0} حجز'}',
                style: TextStyle(color: Pal.text, fontWeight: FontWeight.w700),
              ),
            ),
            FilterChip(
              label: const Text('كل اليوم'),
              selected: _wholeDay,
              onSelected: (v) {
                setState(() => _wholeDay = v);
                _showSelected();
              },
            ),
          ]),
          const SizedBox(height: 6),
          Expanded(child: _loading ? const Center(child: CircularProgressIndicator()) : _boxesView()),
          const SizedBox(height: 10),
          FilledButton.icon(
            onPressed: res == null || gone ? null : () => Navigator.pop(context, res),
            icon: const Icon(Icons.check),
            label: Text(res == null
                ? (cb ? 'اختر الوقت' : 'اختار الوقت')
                : gone
                    ? 'هذا الوقت مضى، اختر وقتًا قادمًا'
                    : 'تأكيد: ${prettyDate(res)}'),
          ),
        ]),
      ),
    );
  }

  Widget _dayButton(DateTime d) {
    final key = _day(d);
    final count = _days[key] ?? 0;
    final color = loadColor(count, _slotsPerDay);
    final selected = key == _day(_selectedDay);
    final isToday = key == _day(DateTime.now());
    return InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: () => _pickDay(d),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        width: 64,
        padding: const EdgeInsets.symmetric(vertical: 6),
        decoration: BoxDecoration(
          color: selected ? color.withValues(alpha: 0.32) : color.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: selected ? color : color.withValues(alpha: 0.45), width: selected ? 2 : 1),
        ),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          // the doctor's bookings that day, above the date
          if (!widget.callback) Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1),
            decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(99)),
            child: Text(_hasDoctor ? '$count' : '–', style: TextStyle(color: Pal.ink, fontWeight: FontWeight.w800, fontSize: 12)),
          ),
          if (!widget.callback) const SizedBox(height: 4),
          Text(isToday ? (widget.callback ? 'اليوم' : 'النهارده') : (widget.callback && key == _day(DateTime.now().add(const Duration(days: 1))) ? 'غدًا' : _shortDays[d.weekday - 1]), style: TextStyle(color: Pal.muted, fontSize: 11)),
          Text('${d.day}', style: TextStyle(color: Pal.heading, fontWeight: FontWeight.w800, fontSize: 18)),
          Text(_shortMonths[d.month - 1], style: TextStyle(color: Pal.muted, fontSize: 10)),
        ]),
      ),
    );
  }

  Widget _otherDayButton() {
    final outside = !_inStrip(_selectedDay);
    return InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: _otherDay,
      child: Container(
        width: 64,
        decoration: BoxDecoration(
          color: outside ? Pal.accent.withValues(alpha: 0.2) : Pal.card2,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: outside ? Pal.accent : Pal.borderStrong),
        ),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(Icons.calendar_month, color: Pal.accent),
          const SizedBox(height: 4),
          Text(outside ? '${_selectedDay.day}/${_selectedDay.month}' : 'يوم آخر', style: TextStyle(color: Pal.text, fontSize: 11)),
        ]),
      ),
    );
  }

  Widget _legend() {
    Widget dot(Color c, String t) => Row(mainAxisSize: MainAxisSize.min, children: [
          Container(width: 10, height: 10, decoration: BoxDecoration(color: c, shape: BoxShape.circle)),
          const SizedBox(width: 4),
          Text(t, style: TextStyle(color: Pal.muted, fontSize: 11)),
        ]);
    return Wrap(spacing: 12, runSpacing: 4, children: [
      dot(Pal.teal, 'فاضي'),
      dot(Pal.primary, 'فيه حجوزات'),
      dot(Pal.warn, 'زحمة'),
      dot(Pal.error, 'شبه مليان'),
    ]);
  }

  Widget _boxesView() {
    final list = _minutes;
    return GridView.builder(
      key: ValueKey('${_day(_selectedDay)}-$_wholeDay-${list.length}'),
      controller: _grid,
      padding: const EdgeInsets.only(bottom: 4),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: _columns,
        mainAxisExtent: _boxHeight,
        mainAxisSpacing: _gap,
        crossAxisSpacing: _gap,
      ),
      itemCount: list.length,
      itemBuilder: (_, i) => _box(list[i], list[i] == _selectedMinute),
    );
  }

  Widget _box(int m, bool selected) {
    final count = _count(_selectedDay, m);
    final inHours = _inHours(m);
    final at = DateTime(_selectedDay.year, _selectedDay.month, _selectedDay.day, m ~/ 60, m % 60);
    final gone = at.add(const Duration(minutes: _step)).isBefore(DateTime.now());
    final Color c = selected ? Pal.primary : count > 0 ? (count >= 2 ? Pal.error : Pal.warn) : Pal.teal;
    final String? note = !widget.callback && _hasDoctor && count > 0
        ? 'محجوز ($count)'
        : !inHours
            ? 'خارج المواعيد'
            : gone
                ? 'فات'
                : null;
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: () => setState(() => _selectedMinute = m),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        decoration: BoxDecoration(
          color: selected ? c.withValues(alpha: 0.9) : c.withValues(alpha: inHours && !gone ? 0.12 : 0.05),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: selected ? c : c.withValues(alpha: 0.4), width: selected ? 2 : 1),
        ),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              _time12(m),
              style: TextStyle(
                color: selected ? Pal.ink : (inHours && !gone ? Pal.heading : Pal.muted),
                fontWeight: FontWeight.w800,
                fontSize: 15,
              ),
            ),
          ),
          if (note != null)
            FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                note,
                style: TextStyle(
                  color: selected ? Pal.ink : (count > 0 ? c : Pal.muted),
                  fontWeight: FontWeight.w700,
                  fontSize: 10,
                ),
              ),
            ),
        ]),
      ),
    );
  }
}
