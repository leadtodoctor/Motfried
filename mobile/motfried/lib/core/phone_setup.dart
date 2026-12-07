import 'dart:io';

import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';

import 'device_calls.dart';
import 'session.dart';

/// Where this phone stands on what the app needs to keep working with the screen off.
class SetupState {
  SetupState({required this.calls, required this.notifications, required this.batteryRestricted, required this.autostartNeeded, required this.autostartDone});
  final bool calls;
  final bool notifications;
  final bool batteryRestricted;
  final bool autostartNeeded;
  final bool autostartDone;

  int get missing => [!calls, !notifications, batteryRestricted, autostartNeeded && !autostartDone].where((x) => x).length;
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

  /// The lead a tapped notification asked to open (once), or null.
  static Future<int?> takeLaunchLead() async {
    if (!Platform.isAndroid) return null;
    try {
      return await _ch.invokeMethod<int>('takeLaunchLead');
    } catch (_) {
      return null;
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
