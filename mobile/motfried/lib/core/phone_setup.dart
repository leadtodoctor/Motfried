import 'dart:io';

import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'device_calls.dart';
import 'session.dart';

/// Where this phone stands on what the app needs to keep working with the screen off.
class SetupState {
  SetupState({required this.calls, required this.notifications, required this.batteryRestricted, required this.autostartNeeded, required this.autostartDone, this.overlay = true});
  final bool calls;
  final bool notifications;
  final bool batteryRestricted;
  final bool autostartNeeded;
  final bool autostartDone;
  /// «الظهور فوق التطبيقات»: the lead's name in a card over the call screen.
  final bool overlay;

  int get missing => [!calls, !notifications, batteryRestricted, autostartNeeded && !autostartDone, !overlay].where((x) => x).length;
}

/// The phone settings the background work needs, and the background work itself (SyncWorker.kt).
class PhoneSetup {
  static const _ch = MethodChannel('motfried/setup');

  static Future<SetupState?> state() async {
    if (!Platform.isAndroid) return null;
    try {
      final m = Map<String, dynamic>.from(await _ch.invokeMethod<Map>('state') ?? const {});
      return SetupState(
        calls: await DeviceCalls.hasPermission(),
        notifications: (await Permission.notification.status).isGranted,
        batteryRestricted: m['batteryRestricted'] == true,
        autostartNeeded: m['autostartNeeded'] == true,
        autostartDone: Session.autostartDone,
        // a build without the key: nothing to ask for
        overlay: m['overlay'] != false,
      );
    } catch (_) {
      return null; // an older build without the channel
    }
  }

  static Future<void> requestBattery() async {
    try {
      await _ch.invokeMethod('requestBattery');
    } catch (_) {}
  }

  static Future<void> requestOverlay() async {
    try {
      await _ch.invokeMethod('requestOverlay');
    } catch (_) {}
  }

  /// "opened" (the maker's screen), "app_settings" (the app's page instead) or "none".
  static Future<String> openAutostart() async {
    try {
      return await _ch.invokeMethod<String>('openAutostart') ?? 'none';
    } catch (_) {
      return 'none';
    }
  }

  /// Starts the background upload and reminders (kept if already running).
  static Future<void> schedule() async {
    if (!Platform.isAndroid) return;
    try {
      await _ch.invokeMethod('schedule');
    } catch (_) {}
  }

  /// Rebuilds the alarms at the exact minute of each follow-up from the server's list (after one is set or removed).
  static Future<void> refreshAlarms() async {
    if (!Platform.isAndroid) return;
    try {
      await _ch.invokeMethod('refreshAlarms');
    } catch (_) {}
  }

  /// The lead a tapped notification asked to open (once), or null. Right after the app starts it is also the lead
  /// whose screen was open on a call when Android closed the app (see [callStarted]).
  static Future<int?> takeLaunchLead() async {
    if (!Platform.isAndroid) return null;
    int? id;
    try {
      id = await _ch.invokeMethod<int>('takeLaunchLead');
    } catch (_) {}
    if (_launchChecked) return id;
    _launchChecked = true;
    final p = await SharedPreferences.getInstance();
    final lead = p.getInt(_callLeadKey);
    final at = p.getInt(_callAtKey) ?? 0;
    await p.remove(_callLeadKey);
    await p.remove(_callAtKey);
    if (id != null) return id;
    if (lead == null || DateTime.now().millisecondsSinceEpoch - at > const Duration(minutes: 20).inMilliseconds) return null;
    return lead;
  }

  /// The unregistered number whose card over the call asked to be added (once), and whether its WhatsApp chat was the
  /// button pressed; null when none.
  static Future<(String, bool)?> takeLaunchNumber() async {
    if (!Platform.isAndroid) return null;
    try {
      final m = await _ch.invokeMethod<Map>('takeLaunchNumber');
      return m == null ? null : ('${m['number']}', m['chat'] == true);
    } catch (_) {
      return null;
    }
  }

  static bool _launchChecked = false;
  static const _callLeadKey = 'callOpenLead', _callAtKey = 'callOpenAt';

  /// A call was placed from a lead's screen: if Android closes the app while the rep is on the call (phones short of
  /// memory do), the app opens that lead again when it starts, instead of the home tab, so the result is not lost.
  static Future<void> callStarted(int leadId) async {
    final p = await SharedPreferences.getInstance();
    await p.setInt(_callLeadKey, leadId);
    await p.setInt(_callAtKey, DateTime.now().millisecondsSinceEpoch);
  }

  /// The lead's screen closed normally: nothing to reopen.
  static Future<void> callScreenClosed(int leadId) async {
    final p = await SharedPreferences.getInstance();
    if (p.getInt(_callLeadKey) == leadId) {
      await p.remove(_callLeadKey);
      await p.remove(_callAtKey);
    }
  }

  /// What the rep said, written out by the phone's own speech recogniser (Arabic first); null when cancelled or
  /// when the phone has none.
  static Future<String?> dictate() async {
    if (!Platform.isAndroid) return null;
    try {
      return await _ch.invokeMethod<String>('dictate', {'language': 'ar-EG'});
    } catch (_) {
      return null;
    }
  }

  static Future<void> cancel() async {
    if (!Platform.isAndroid) return;
    try {
      await _ch.invokeMethod('cancel');
    } catch (_) {}
  }
}
