import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';

/// Day and time of a booking, picked from day buttons and a 10-minute time reel instead of the calendar and the clock.
///
/// Each day button shows how many bookings the doctor already has that day, coloured by how full the day is against
/// the number of 10-minute slots in the working hours (the campaign's own, else the doctor's, else 09:00–23:00).
/// Each slot of the reel says whether the doctor already has a booking at that time. Nothing is blocked: a busy slot,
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

/// Day and time of a call the client asked for («كلموني بكرة الساعة ٥»), on the same day buttons and 10-minute reel.
/// No bookings are counted; the reel runs over the company's calling hours (the whole day with «كل اليوم»), and only a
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
  static const _itemExtent = 56.0;

  late final List<DateTime> _strip;
  late DateTime _selectedDay;
  int? _selectedMinute;
  String _workStart = '09:00';
  String _workEnd = '23:00';
  int _slotsPerDay = 84;
  bool _hasDoctor = true;
  bool _loading = true;
  String? _error;
  bool _wholeDay = false;
  final Map<String, int> _days = {};
  final Map<String, int> _slots = {}; // 'YYYY-MM-DD HH:mm' → bookings
  final Set<String> _loadedExtra = {};
  FixedExtentScrollController _reel = FixedExtentScrollController();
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
        _jumpReel();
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
    _reel.dispose();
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
        _slotsPerDay = (r['slotsPerDay'] as num?)?.toInt() ?? 84;
        _hasDoctor = r['doctorId'] != null;
        for (final d in (r['days'] as List?) ?? const []) {
          final m = Map<String, dynamic>.from(d as Map);
          _days['${m['date']}'] = (m['count'] as num?)?.toInt() ?? 0;
        }
        for (final s in (r['slots'] as List?) ?? const []) {
          final m = Map<String, dynamic>.from(s as Map);
          _slots['${m['date']} ${m['time']}'] = (m['count'] as num?)?.toInt() ?? 0;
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

  /// The minutes of the reel: the working hours, or the whole day with «كل اليوم».
  List<int> get _minutes {
    var start = _wholeDay ? 0 : _min(_workStart);
    var end = _wholeDay ? 24 * 60 : _min(_workEnd);
    if (end <= start) {
      start = _min('09:00');
      end = _min('23:00');
    }
    start = (start ~/ 10) * 10;
    return [for (var m = start; m < end; m += 10) m];
  }

  bool _inHours(int m) {
    final s = _min(_workStart);
    final e = _min(_workEnd);
    return e > s ? m >= s && m < e : true;
  }

  int _count(DateTime d, int m) => _slots['${_day(d)} ${_hm(m)}'] ?? 0;

  void _jumpReel() {
    final list = _minutes;
    if (list.isEmpty) return;
    var target = _selectedMinute;
    if (target == null) {
      // today: the first slot still ahead; another day: the first free slot of the hours
      final now = DateTime.now();
      final isToday = _day(_selectedDay) == _day(now);
      final from = isToday ? now.hour * 60 + now.minute : -1;
      target = list.firstWhere((m) => m > from && _count(_selectedDay, m) == 0, orElse: () => list.first);
    }
    final snapped = (target ~/ 10) * 10;
    var index = list.indexOf(snapped);
    if (index < 0) index = target < list.first ? 0 : list.length - 1;
    final old = _reel;
    setState(() {
      _selectedMinute = list[index];
      _reel = FixedExtentScrollController(initialItem: index);
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => old.dispose());
  }

  void _pickDay(DateTime d) {
    setState(() {
      _selectedDay = d;
      _selectedMinute = null;
    });
    _jumpReel();
    _loadDay(d).then((_) {
      if (mounted) _jumpReel();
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
                _jumpReel();
              },
            ),
          ]),
          const SizedBox(height: 6),
          Expanded(child: _loading ? const Center(child: CircularProgressIndicator()) : _reelView()),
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

  Widget _reelView() {
    final list = _minutes;
    return Stack(alignment: Alignment.center, children: [
      // the band the chosen slot sits in
      IgnorePointer(
        child: Container(
          height: _itemExtent,
          decoration: BoxDecoration(
            color: Pal.primary.withValues(alpha: 0.08),
            border: Border.symmetric(horizontal: BorderSide(color: Pal.primary.withValues(alpha: 0.6))),
          ),
        ),
      ),
      ListWheelScrollView.useDelegate(
        key: ValueKey('${_day(_selectedDay)}-$_wholeDay-${list.length}'),
        controller: _reel,
        itemExtent: _itemExtent,
        diameterRatio: 2.2,
        perspective: 0.003,
        physics: const FixedExtentScrollPhysics(),
        onSelectedItemChanged: (i) => setState(() => _selectedMinute = list[i]),
        childDelegate: ListWheelChildBuilderDelegate(
          childCount: list.length,
          builder: (_, i) => _slot(list[i], list[i] == _selectedMinute),
        ),
      ),
    ]);
  }

  Widget _slot(int m, bool selected) {
    final count = _count(_selectedDay, m);
    final inHours = _inHours(m);
    final now = DateTime.now();
    final at = DateTime(_selectedDay.year, _selectedDay.month, _selectedDay.day, m ~/ 60, m % 60);
    final gone = at.isBefore(now);
    final Color c = count > 0 ? (count >= 2 ? Pal.error : Pal.warn) : Pal.teal;
    final String label = count > 0 ? 'محجوز ($count)' : 'متاح';
    return GestureDetector(
      onTap: () {
        final i = _minutes.indexOf(m);
        if (i >= 0) _reel.animateToItem(i, duration: const Duration(milliseconds: 220), curve: Curves.easeOut);
      },
      child: Container(
        margin: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        padding: const EdgeInsets.symmetric(horizontal: 14),
        decoration: BoxDecoration(
          color: c.withValues(alpha: selected ? 0.22 : 0.10),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: c.withValues(alpha: selected ? 0.9 : 0.35)),
        ),
        child: Row(children: [
          Text(
            _time12(m),
            style: TextStyle(
              color: inHours ? Pal.heading : Pal.muted,
              fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
              fontSize: selected ? 18 : 16,
            ),
          ),
          const SizedBox(width: 8),
          if (!inHours) Text('خارج المواعيد', style: TextStyle(color: Pal.muted, fontSize: 11)),
          if (gone && inHours) Text('فات', style: TextStyle(color: Pal.muted, fontSize: 11)),
          const Spacer(),
          if (!widget.callback) Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
            decoration: BoxDecoration(color: c, borderRadius: BorderRadius.circular(99)),
            child: Text(_hasDoctor ? label : 'متاح', style: TextStyle(color: Pal.ink, fontWeight: FontWeight.w800, fontSize: 12)),
          ),
        ]),
      ),
    );
  }
}
