import 'dart:ui' show FontFeature;
import 'package:flutter/material.dart';
import 'motion.dart';

/// First-launch loading screen, after the web app's: a dark indigo curtain with the logo rising in, a hairline progress bar and a
/// counter, which then lifts away to show the app. Plays once per process start.
class LoadingCurtain extends StatefulWidget {
  const LoadingCurtain({super.key, required this.child});
  final Widget child;
  static bool _played = false;

  @override
  State<LoadingCurtain> createState() => _LoadingCurtainState();
}

class _LoadingCurtainState extends State<LoadingCurtain> with SingleTickerProviderStateMixin {
  static const _bg = Color(0xFF07111F);
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 2500));
  bool _done = LoadingCurtain._played;

  @override
  void initState() {
    super.initState();
    if (_done) return;
    _c.addStatusListener((s) {
      if (s == AnimationStatus.completed && mounted) {
        LoadingCurtain._played = true;
        setState(() => _done = true);
      }
    });
    _c.forward();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_done || MediaQuery.of(context).disableAnimations) return widget.child;
    final height = MediaQuery.of(context).size.height;
    return Stack(children: [
      widget.child,
      AnimatedBuilder(
        animation: _c,
        builder: (context, _) {
          final t = _c.value;
          final p = Curves.easeOutCubic.transform((t / 0.72).clamp(0.0, 1.0));
          final lift = kEaseInOut.transform(((t - 0.78) / 0.22).clamp(0.0, 1.0));
          final intro = kEaseOut.transform((t / 0.3).clamp(0.0, 1.0));
          return Transform.translate(
            offset: Offset(0, -height * lift),
            child: Material(
              color: _bg,
              child: SizedBox.expand(
                child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                  Opacity(
                    opacity: intro,
                    child: Transform.translate(
                      offset: Offset(0, (1 - intro) * 28),
                      child: ClipRRect(borderRadius: BorderRadius.circular(22), child: Image.asset('assets/logo.png', width: 96, height: 96)),
                    ),
                  ),
                  const SizedBox(height: 18),
                  Opacity(
                    opacity: intro,
                    child: const Text('متفرّد', style: TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w700)),
                  ),
                  const SizedBox(height: 36),
                  SizedBox(
                    width: 220,
                    child: Stack(alignment: AlignmentDirectional.centerStart, children: [
                      Container(height: 1, color: const Color(0x4DFFFFFF)),
                      FractionallySizedBox(widthFactor: p, child: Container(height: 1, color: const Color(0xFFFFB547))),
                    ]),
                  ),
                  const SizedBox(height: 14),
                  Directionality(
                    textDirection: TextDirection.ltr,
                    child: Text(
                      '${(p * 100).round().toString().padLeft(3, '0')}%',
                      style: const TextStyle(color: Color(0xB3FFFFFF), fontSize: 13, fontWeight: FontWeight.w600, fontFeatures: [FontFeature.tabularFigures()]),
                    ),
                  ),
                ]),
              ),
            ),
          );
        },
      ),
    ]);
  }
}
