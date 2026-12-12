import 'dart:async';
import 'dart:ui' show FontFeature;

import 'package:flutter/material.dart';

import '../core/theme.dart';
import '../core/work_end.dart';

/// The countdown to the end of the working hours, from [workEndLeadMinutes] before it, ticking every second; at zero it
/// says the hours are over (for as long as the server's half-hour of grace, if this run of the app showed the
/// countdown). Nothing at any other time, nor for an unrestricted account.
class WorkEndBanner extends StatefulWidget {
  const WorkEndBanner({super.key, this.padding = const EdgeInsets.only(bottom: 12)});
  final EdgeInsets padding;
  @override
  State<WorkEndBanner> createState() => _WorkEndBannerState();
}

class _WorkEndBannerState extends State<WorkEndBanner> {
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
    WorkEnd.changes.addListener(_changed);
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _tick?.cancel();
    WorkEnd.changes.removeListener(_changed);
    super.dispose();
  }

  static String _mmss(Duration d) {
    final s = d.inSeconds.clamp(0, 99 * 60 + 59);
    return '${(s ~/ 60).toString().padLeft(2, '0')}:${(s % 60).toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
    final left = WorkEnd.remaining;
    if (left == null) return const SizedBox.shrink();
    final counting = left > Duration.zero && left <= WorkEnd.lead;
    if (counting) WorkEnd.sawCountdown = true;
    final ended = left <= Duration.zero && left > const Duration(minutes: -30) && WorkEnd.sawCountdown;
    if (!counting && !ended) return const SizedBox.shrink();
    final color = ended ? Pal.error : Pal.warn;
    final clock = _mmss(left);
    return Padding(
      padding: widget.padding,
      child: Semantics(
        liveRegion: true,
        child: Container(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          decoration: BoxDecoration(
            color: color.withValues(alpha: 0.12),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: color.withValues(alpha: 0.5)),
          ),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(ended ? Icons.lock_clock_rounded : Icons.timer_outlined, color: color),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(
                    child: Text(ended ? 'انتهى وقت العمل' : WorkEnd.title,
                        style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 15)),
                  ),
                  if (!ended)
                    // the clock reads left to right whatever the page's direction
                    Directionality(
                      textDirection: TextDirection.ltr,
                      child: Text(clock,
                          style: TextStyle(
                              color: color, fontWeight: FontWeight.w900, fontSize: 20, fontFeatures: const [FontFeature.tabularFigures()])),
                    ),
                ]),
                const SizedBox(height: 4),
                Text(ended ? WorkEnd.endedText : WorkEnd.countdownText(clock), style: TextStyle(color: Pal.text, fontSize: 13, height: 1.4)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}
