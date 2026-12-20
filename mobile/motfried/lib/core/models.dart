import 'session.dart';
/// Lead outcomes the rep can record, with the server's keys and the original Arabic labels.
class Outcome {
  const Outcome(this.key, this.label, {String? kind, this.statusId, this.color}) : kind = kind ?? key;
  /// Unique on the screen: a company status is "s<id>", a system outcome its own key.
  final String key;
  final String label;
  /// What it means to the system (no_answer, follow_up, won, booked…).
  final String kind;
  /// The company's own status (lead_statuses.id), sent with the result.
  final int? statusId;
  /// "#rrggbb" chosen by the company, if any.
  final String? color;
}

/// One of the company's own statuses (GET /api/mobile/my/terms → statuses).
class CompanyStatus {
  CompanyStatus(Map<String, dynamic> j)
      : id = _i(j['id']),
        label = '${j['label'] ?? ''}',
        kind = '${j['kind'] ?? ''}',
        color = _s(j['color']);
  final int id;
  final String label;
  final String kind;
  final String? color;
}

/// The outcomes a rep records after a call: the company's own statuses (its words, its order), then the booking.
/// Until the company's list arrives, the system outcomes in the company's words.
List<Outcome> get callOutcomes {
  final own = Session.statuses;
  if (own.isEmpty) {
    return [
      for (final k in const ['no_answer', 'very_interested', 'interested', 'not_interested', 'booked', 'follow_up'])
        Outcome(k, Session.terms.outcome(k)),
    ];
  }
  return [
    for (final s in own) Outcome('s${s.id}', s.label, kind: s.kind, statusId: s.id, color: s.color),
    Outcome('booked', Session.terms.outcome('booked')),
  ];
}

/// A lead status in the company's own words.
String statusLabelOf(String status) => status == 'won' && Session.terms.outcome(status) == 'won' ? 'تم بنجاح' : Session.terms.outcome(status);

String? _s(dynamic v) {
  if (v == null) return null;
  final t = v.toString();
  return t.trim().isEmpty ? null : t;
}

int _i(dynamic v, [int d = 0]) => v is num ? v.toInt() : (int.tryParse('${v ?? ''}') ?? d);
bool _b(dynamic v) => v == true;
/// A server stamp in UTC ("yyyy-MM-dd HH:mm:ss"), as local time.
DateTime? _utc(dynamic v) {
  final s = _s(v);
  return s == null ? null : DateTime.tryParse('${s.replaceFirst(' ', 'T')}Z')?.toLocal();
}

class NextAction {
  NextAction(this.action, this.label, this.callsLeftToday);
  final String action;
  final String label;
  final int callsLeftToday;
  static NextAction? from(dynamic j) =>
      j is Map ? NextAction('${j['action'] ?? ''}', '${j['label'] ?? ''}', _i(j['callsLeftToday'])) : null;
}

class Lead {
  Lead(Map<String, dynamic> j)
      : id = _i(j['id']),
        name = '${j['name'] ?? ''}',
        phone = '${j['phone'] ?? ''}',
        whatsappPhone = _s(j['whatsappPhone']),
        status = '${j['status'] ?? 'new'}',
        nextAction = NextAction.from(j['nextAction']),
        attemptsToday = _i(j['attemptsToday']),
        attemptsTotal = _i(j['attemptsTotal']),
        maxAttempts = _i(j['maxAttempts']),
        whatsappCount = _i(j['whatsappCount']),
        doctorName = _s(j['doctorName']),
        campaignName = _s(j['campaignName']),
        version = _i(j['version'], 1),
        contactedBefore = _b(j['contactedBefore']),
        registrations = _i(j['registrations'], 1),
        bookedBeforeAt = _s(j['bookedBeforeAt']),
        alsoRegistered = (j['alsoRegistered'] is List) ? (j['alsoRegistered'] as List).map((e) => '$e').toList() : const <String>[],
        needsDoctor = _b(j['needsDoctor']),
        serviceName = _s(j['serviceName']),
        notes = _s(j['notes']),
        altName = _s(j['altName']),
        altPhone = _s(j['altPhone']),
        source = _s(j['source']),
        caseName = _s(j['caseName']),
        activeBookingId = j['activeBookingId'] == null ? null : _i(j['activeBookingId']),
        activeBookingAt = _s(j['activeBookingAt']),
        callCount = _i(j['callCount']),
        mine = j['mine'] == null ? true : _b(j['mine']),
        ownerName = _s(j['ownerName']),
        claimedAt = _s(j['claimed_at']),
        lastContactAt = _utc(j['lastContactAt']),
        closeReason = _s(j['closeReason']),
        locked = _b(j['locked']),
        _statusName = _s(j['statusLabel']);

  final int id;
  final String name;
  final String phone;
  final String? whatsappPhone;
  final String status;
  final NextAction? nextAction;
  final int attemptsToday;
  /** Calls made to this lead since it was drawn (outcomes and the phone's own dials). */
  final int attemptsTotal;
  /** The company's allowance before the WhatsApp step (calls a day × days); 0 when the server did not say. */
  final int maxAttempts;
  final int whatsappCount;
  final String? doctorName;
  /** The campaign the lead came from (shown on its card). */
  final String? campaignName;
  /** The person's registration this lead is: 1 for the first, 2, 3… when they registered again (a lead of its own). */
  final int version;
  /** «تم التواصل معه من قبل»: the call center reached this person before (an earlier version, or a rep added them). */
  final bool contactedBefore;
  /** A later version: how many times the client registered in this campaign (versions and repeats). */
  final int registrations;
  /** A later version: the client's live booking on an earlier one, Cairo wall time "2026-12-20 05:00". */
  final String? bookedBeforeAt;
  /** The client's registrations in other campaigns (another doctor's ad): «فلان · حملة … (مع فلانة، مهتم)». */
  final List<String> alsoRegistered;
  static const _ordinals = {2: 'الثانية', 3: 'الثالثة', 4: 'الرابعة', 5: 'الخامسة', 6: 'السادسة'};
  /** «سجّل العميل للمرة الثانية في هذه الحملة · محجوز بالفعل: …»: the repeat is the client's, not the system's. */
  String? get repeatWarning {
    final parts = <String>[
      if (registrations >= 2) 'سجّل العميل للمرة ${_ordinals[registrations] ?? 'رقم $registrations'} في هذه الحملة',
      if (bookedBeforeAt != null) 'محجوز بالفعل: $bookedBeforeAt',
      if (alsoRegistered.isNotEmpty) 'مسجّل أيضًا في: ${alsoRegistered.join('، ')}',
    ];
    return parts.isEmpty ? null : parts.join(' · ');
  }
  /** Where this registration came from, in words: the ad's sheet, the doctor's link, or the call center by hand. */
  String get sourceLabel => switch (source) {
        'rep' => 'كول سنتر',
        'sheet' || 'upload' => 'شيت',
        'public_form' => 'لينك الطبيب',
        'admin' => 'الإدارة',
        _ => '',
      };
  /** A lead of a several-doctor campaign: the booking form asks which doctor the client chose. */
  final bool needsDoctor;
  final String? serviceName;
  final String? notes;
  final String? altName;
  final String? altPhone;
  final String? source;
  final String? caseName;
  final int? activeBookingId;
  final String? activeBookingAt;
  final int callCount;
  final bool mine;
  final String? ownerName;
  final String? claimedAt;
  /// «آخر متابعة»: the last call, note, result or message on the lead, by anyone, in local time; null when never followed up.
  final DateTime? lastContactAt;
  final String? closeReason;
  /// Closed by «لم يرد» on its very last call: no more calls, but it stays in the list for the WhatsApp message until the
  /// rep closes it (that second close takes it off the list).
  final bool locked;

  /// The calls are used up and the client never answered: the last step is a WhatsApp message instead of a call.
  bool get lastStep => nextAction?.action == 'whatsapp' || locked;
  /// Still being chased (never answered); a lead that answered is talked to on any channel.
  bool get chasing => status == 'new' || status == 'no_answer';
  String get attemptsLabel => maxAttempts > 0 ? 'محاولة ${attemptsTotal > maxAttempts ? maxAttempts : attemptsTotal} من $maxAttempts' : '$attemptsTotal محاولة';
  bool get unnamed => name.trim().isEmpty || name == 'بدون اسم';
  String get displayName => unnamed ? 'بدون اسم' : name;
  String get messagingPhone => whatsappPhone ?? phone;
  /// The badge, named as «حالات العملاء» names it (the server's word); the app's own word when it sends none.
  final String? _statusName;
  String get statusLabel => _statusName ?? statusLabelOf(status);

  /// Every call of the policy is made and the client never answered (the WhatsApp step, or the close after it). The lead
  /// is shown greyed, but the call button is never locked for it (the person's rule, 2026-12-12).
  bool get callsDone => locked || (chasing && const ['whatsapp', 'close', 'release'].contains(nextAction?.action));

  /// Why the call button is locked for this lead now, or null when it may be rung: only outside the company's working
  /// hours. The number of calls made never locks it (the person's rule, 2026-12-12): the rep may ring a lead again after
  /// its attempts, and a silent lead goes back to the system by itself at the end of the working hours.
  String? get callBlock {
    if (!Session.callOpen) return Session.closedHoursText;
    return null;
  }
}

class ClaimStatus {
  ClaimStatus(Map<String, dynamic> j)
      : canClaim = _b(j['canClaim']),
        windowOpen = _b((j['window'] as Map?)?['open']),
        windowFrom = '${(j['window'] as Map?)?['from'] ?? ''}',
        windowTo = '${(j['window'] as Map?)?['to'] ?? ''}',
        uncalledHeld = _i(j['uncalledHeld']),
        holdLimit = _i(j['holdLimit']),
        messagesPending = _i(j['messagesPending']),
        totalAvailable = _i(j['totalAvailable']),
        batchSizes = ((j['batchSizes'] as List?) ?? const []).map((e) => _i(e)).toList(),
        noWorkAvailable = _b((j['noWork'] as Map?)?['available']),
        noWorkDone = _b((j['noWork'] as Map?)?['done']),
        noWorkPresses = _i((j['noWork'] as Map?)?['pressesToday']),
        noWorkRequired = _i((j['noWork'] as Map?)?['required'], 5),
        noWorkGap = _i((j['noWork'] as Map?)?['gapMinutes'], 45),
        uncalledIds = ((j['uncalledIds'] as List?) ?? const []).map((e) => _i(e)).toList(),
        lastBatchIds = ((((j['lastBatch'] as Map?)?['leadIds']) as List?) ?? const []).map((e) => _i(e)).toList(),
        nextNoWorkAt = DateTime.tryParse('${(j['noWork'] as Map?)?['nextAllowedAt'] ?? ''}')?.toLocal(),
        todoScheduled = _i((j['todo'] as Map?)?['scheduled']),
        todoUntouched = _i((j['todo'] as Map?)?['untouched']),
        todoBookings = _i((j['todo'] as Map?)?['bookings']),
        todoMessages = _i((j['todo'] as Map?)?['messages']),
        todoAttendance = _i((j['todo'] as Map?)?['attendance']),
        tiers = ((j['tiers'] as List?) ?? const []).whereType<Map>().map((e) => ClaimTier(Map<String, dynamic>.from(e))).toList();

  final bool canClaim;
  final bool windowOpen;
  final String windowFrom;
  final String windowTo;
  final int uncalledHeld;
  final int holdLimit;
  final int messagesPending;
  final int totalAvailable;
  final List<int> batchSizes;
  final bool noWorkAvailable;
  final bool noWorkDone;
  final int noWorkPresses;
  final int noWorkRequired;
  final int noWorkGap;
  final List<int> uncalledIds;
  /// The campaigns and doctors this Call Center account pulls from, in order, each with the leads still waiting there.
  final List<ClaimTier> tiers;
  /// The leads of the account's last pull («آخر سحبة»).
  final List<int> lastBatchIds;
  /// When «لا يوجد عمل» may be pressed again (null: now).
  final DateTime? nextNoWorkAt;
  /// Work still waiting when there is nothing new to pull: follow-ups due, leads nobody called, bookings owed a
  /// reminder call, reminder messages, visits owed their attendance.
  final int todoScheduled, todoUntouched, todoBookings, todoMessages, todoAttendance;
}

class ClaimTier {
  ClaimTier(Map<String, dynamic> j)
      : campaignName = _s(j['campaignName']),
        doctorName = _s(j['doctorName']),
        doctorId = j['doctorId'] == null ? null : _i(j['doctorId']),
        campaignId = j['campaignId'] == null ? null : _i(j['campaignId']),
        available = _i(j['available']);

  /// The pool this tier draws from: one campaign when [campaignId] is set, else every campaign of [doctorId].
  final int? doctorId;
  final int? campaignId;
  final String? campaignName;
  final String? doctorName;
  final int available;
}

class FollowUp {
  FollowUp(Map<String, dynamic> j)
      : leadId = _i(j['leadId']),
        leadName = '${j['leadName'] ?? ''}',
        leadPhone = '${j['leadPhone'] ?? ''}',
        whatsappPhone = _s(j['whatsappPhone']),
        at = '${j['at'] ?? ''}',
        status = '${j['status'] ?? ''}',
        doctorName = _s(j['doctorName']),
        serviceName = _s(j['serviceName']),
        notes = _s(j['notes']),
        bookingId = j['bookingId'] == null ? null : _i(j['bookingId']),
        bookingStatus = _s(j['bookingStatus']),
        bookingServiceName = _s(j['bookingServiceName']),
        caseName = _s(j['caseName']),
        reminderCallAt = _s(j['reminderCallAt']),
        reminderOutcome = _s(j['reminderOutcome']),
        reminderMessageAt = _s(j['reminderMessageAt']),
        reminderReasonLabel = _s(j['reminderReasonLabel']),
        visitPassed = _b(j['visitPassed']),
        resultOverdue = _b(j['resultOverdue']),
        reminderLate = _b(j['reminderLate']),
        altName = _s(j['altName']),
        altPhone = _s(j['altPhone']),
        unreachedPending = _b(j['unreachedPending']),
        noAnswerCount = _i(j['noAnswerCount']),
        unreachedMessageSent = _b(j['unreachedMessageSent']),
        bookedByName = _s(j['bookedByName']),
        bookedAt = _s(j['bookedAt']),
        reminderDueAt = _s(j['reminderDueAt']),
        callsLeftToday = j['nextAction'] is Map ? _i((j['nextAction'] as Map)['callsLeftToday']) : null;

  final String? altName;
  final String? altPhone;
  /// A booking whose reminder call went unanswered, waiting for a second ring and a WhatsApp («لم يرد»).
  final bool unreachedPending;
  final int noAnswerCount;
  final bool unreachedMessageSent;
  /// The rep who made a booking this one was handed («محوّل من»).
  final String? bookedByName;
  /// When the booking was made (UTC stamp).
  final String? bookedAt;
  /// When the reminder call is due (wall time).
  final String? reminderDueAt;
  final int? callsLeftToday;

  final int leadId;
  final String leadName;
  final String leadPhone;
  final String? whatsappPhone;
  final String at;
  final String status;
  final String? doctorName;
  final String? serviceName;
  final String? notes;
  final int? bookingId;
  /// scheduled / examined / no_show / cancelled: «حُجز يوم» lists the ones no longer scheduled too.
  final String? bookingStatus;
  /// The service the booking was made for («نوع الحجز»), which can differ from the lead's own.
  final String? bookingServiceName;
  final String? caseName;
  final String? reminderCallAt;
  final String? reminderOutcome;
  final String? reminderMessageAt;
  final String? reminderReasonLabel;
  final bool visitPassed;
  final bool resultOverdue;
  final bool reminderLate;

  String get messagingPhone => whatsappPhone ?? leadPhone;
}

class FollowUpCounts {
  FollowUpCounts(Map<String, dynamic> j)
      : scheduled = _i(j['scheduled']),
        bookings = _i(j['bookings']),
        untouched = _i(j['untouched']),
        examined = _i(j['examined']),
        reminders = _i(j['reminders']),
        total = _i(j['total']);
  final int scheduled;
  final int bookings;
  final int untouched;
  final int examined;
  /// The bookings whose visit is still ahead («التذكيرات»).
  final int reminders;
  final int total;
  FollowUpCounts.empty()
      : scheduled = 0,
        bookings = 0,
        untouched = 0,
        examined = 0,
        reminders = 0,
        total = 0;
}

class Service {
  Service(Map<String, dynamic> j)
      : id = _i(j['id']),
        name = '${j['name'] ?? ''}';
  final int id;
  final String name;
}

class MessageText {
  MessageText(Map<String, dynamic> j)
      : label = '${j['label'] ?? ''}',
        text = '${j['text'] ?? ''}',
        whatsappUrl = '${j['whatsappUrl'] ?? ''}';
  final String label;
  final String text;
  final String whatsappUrl;
}

class LeadEvent {
  LeadEvent(Map<String, dynamic> j)
      : type = '${j['type'] ?? ''}',
        label = '${j['label'] ?? ''}',
        time = _s(j['time']),
        repName = _s(j['repName']);
  /// call, reminder_call, status_update, booking, note, handover, whatsapp, written_contact, inbound_call
  final String type;
  final String label;
  /// UTC "yyyy-MM-dd HH:mm:ss".
  final String? time;
  final String? repName;
}

/// A call from the phone's own log on this lead's number (any rep's phone).
class LeadPhoneCall {
  LeadPhoneCall(Map<String, dynamic> j)
      : directionLabel = '${j['directionLabel'] ?? j['direction'] ?? ''}',
        seconds = _i(j['durationSeconds']),
        at = j['occurredAt'] is num ? DateTime.fromMillisecondsSinceEpoch((j['occurredAt'] as num).toInt()) : null,
        repName = _s(j['repName']),
        matched = j['matched'] != false;
  final String directionLabel;
  final int seconds;
  final DateTime? at;
  final String? repName;
  final bool matched;
}

class Target {
  Target(Map<String, dynamic> j)
      : callsTarget = j['callsTarget'] == null ? null : _i(j['callsTarget']),
        minutesTarget = j['minutesTarget'] == null ? null : _i(j['minutesTarget']);
  final int? callsTarget;
  final int? minutesTarget;
}

/// The company's subscription state as returned by /mobile/login and /mobile/my/entitlement.
class Entitlement {
  Entitlement(Map<String, dynamic> j)
      : state = '${j['state'] ?? 'none'}',
        allowed = _allowed(j['allowed']),
        readOnly = _b(j['read_only']),
        subscriptionId = _s(j['subscription_id']),
        planName = _s((j['plan'] as Map?)?['name']),
        planInterval = _s((j['plan'] as Map?)?['interval']),
        planAmount = (j['plan'] as Map?)?['amount'] is num ? (j['plan'] as Map)['amount'] as num : null,
        planCurrency = _s((j['plan'] as Map?)?['currency']),
        planPriceId = _s((j['plan'] as Map?)?['plan_price_id']),
        code = _s(j['code']),
        graceUntil = _s(j['grace_until']),
        currentPeriodEnd = _s(j['current_period_end']),
        trialEndsAt = _s(j['trial_ends_at']),
        cancelAtPeriodEnd = _b(j['cancel_at_period_end']);

  final String state;
  final Map<String, bool> allowed;
  final bool readOnly;
  final String? subscriptionId;
  final String? planName;
  final String? planInterval;
  final num? planAmount;
  final String? planCurrency;
  final String? planPriceId;
  final String? code;
  final String? graceUntil;
  final String? currentPeriodEnd;
  final String? trialEndsAt;
  final bool cancelAtPeriodEnd;

  bool get canWork => allowed['work'] == true;
  bool get canRead => allowed['read'] == true;
  bool get canBill => allowed['billing'] == true;

  static Map<String, bool> _allowed(dynamic a) {
    if (a is Map) {
      return {
        'read': _b(a['read']),
        'write': _b(a['write']),
        'billing': _b(a['billing']),
        'work': _b(a['work']),
      };
    }
    return {'read': false, 'write': false, 'billing': true, 'work': false};
  }

  Map<String, dynamic> toJson() => {
        'state': state,
        'allowed': allowed,
        'read_only': readOnly,
        'subscription_id': subscriptionId,
        'plan': planName == null
            ? null
            : {'name': planName, 'interval': planInterval, 'amount': planAmount, 'currency': planCurrency, 'plan_price_id': planPriceId},
        'code': code,
        'grace_until': graceUntil,
        'current_period_end': currentPeriodEnd,
        'trial_ends_at': trialEndsAt,
        'cancel_at_period_end': cancelAtPeriodEnd,
      };
}
