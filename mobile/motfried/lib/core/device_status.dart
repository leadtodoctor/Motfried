import 'dart:io';

import 'package:permission_handler/permission_handler.dart';

import 'api.dart';
import 'device_calls.dart';
import 'phone_setup.dart';
import 'session.dart';
import 'recording_queue.dart';

/// Tells the company how this phone stands: app and Android version, maker and model, which permissions are granted,
/// whether call recordings can be found, uploads waiting and the last sync. No IMEI, serial or advertising id is sent.
/// Best effort: a failure here never interrupts the rep.
class DeviceStatus {
  static DateTime? _lastSent;

  static Future<void> report() async {
    if (!Platform.isAndroid) return;
    // at most once every ten minutes
    if (_lastSent != null && DateTime.now().difference(_lastSent!) < const Duration(minutes: 10)) return;
    try {
      final dev = await RecordingChannel.device();
      final support = DeviceRecordingCompatibility.last ?? await DeviceRecordingCompatibility.check();
      final setup = await PhoneSetup.state();
      final background = await Session.backgroundSyncAt();
      await Api.post('/device-status', {
        'appVersion': appVersionName,
        'androidSdk': dev['sdk'],
        'manufacturer': dev['manufacturer'],
        'model': dev['model'],
        'callLogPermission': await DeviceCalls.hasPermission(),
        'audioPermission': await DeviceRecordingCompatibility.audioAllowed(),
        'notificationPermission': (await Permission.notification.status).isGranted,
        'recordingSupport': support.name,
        'pendingRecordings': await RecordingQueue.pendingCount(),
        if (DeviceCalls.lastSyncAt != null) 'lastSyncAt': DeviceCalls.lastSyncAt!.millisecondsSinceEpoch,
        if (DeviceCalls.lastSyncError != null) 'lastSyncError': DeviceCalls.lastSyncError,
        if (setup != null) 'batteryRestricted': setup.batteryRestricted,
        if (background != null) 'backgroundSyncAt': background.millisecondsSinceEpoch,
      });
      _lastSent = DateTime.now();
    } catch (_) {}
  }
}
