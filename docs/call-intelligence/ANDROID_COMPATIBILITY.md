# Call Intelligence — Android Compatibility

| Capability | Android 8–9 | Android 10+ | Notes |
|---|---|---|---|
| Read call log | Yes (READ_CALL_LOG) | Yes | Needs the Setter to grant the permission; reported as `callLogPermission`. |
| Record call audio inside our app | No (not attempted) | Blocked by OS | We do not use accessibility-service tricks, root or hidden recording. |
| Pick up recordings the phone's dialer saved | Yes | Samsung, Xiaomi, Oppo/Realme, Huawei dialers usually save files; Google Phone does not expose them | `READ_MEDIA_AUDIO` (13+) / storage (≤12). Reported as `recordingSupport`. |
| Manual pick of a recording | Yes | Yes | Fallback: `manualSelectionRequired`. |
| Notifications | — | 13+ needs POST_NOTIFICATIONS | Reported only. |

States the dashboard shows: «جاهز», «يحتاج إذن سجل المكالمات», «التسجيلات غير متاحة», «غير مدعوم», «تسجيلات بانتظار الرفع», «فشلت المزامنة», «غير نشط», «لم يرسل تقريرًا بعد».

Device tests still needed (not possible from the build environment): Samsung (One UI 5/6), Xiaomi (MIUI/HyperOS), a Pixel with Google Phone, Oppo/Realme, Android 9 device.

## Background work (SyncWorker)
WorkManager periodic job, ~15 minutes, needs a network. Android may delay it in Doze, and makers with aggressive battery managers (Xiaomi, Oppo/Realme, Vivo, Huawei/Honor, Transsion) stop it unless the rep turns off battery optimisation and allows auto-start («تجهيز الهاتف»). The devices tab shows «البطارية تقيّد التطبيق» and the last background run. Auto-start cannot be read by any app; it is the rep's confirmation. Needs testing on each maker above.
