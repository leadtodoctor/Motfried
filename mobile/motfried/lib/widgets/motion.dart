import 'dart:async';
import 'package:flutter/material.dart';

/// The two curves the web app uses everywhere: a fast-out entrance and a smooth in-out move.
const kEaseOut = Cubic(0.23, 1, 0.32, 1);
const kEaseInOut = Cubic(0.77, 0, 0.175, 1);

/// Delay for the [i]-th sibling of a staggered entrance (capped so long lists do not wait).
Duration staggerDelay(int i, {int stepMs = 55, int maxSteps = 9}) => Duration(milliseconds: (i < maxSteps ? i : maxSteps) * stepMs);

/// Wraps every item in a [Reveal] so a screen's blocks rise in one after another, like the web pages do.
List<Widget> staggered(List<Widget> items) => [for (var i = 0; i < items.length; i++) Reveal(delay: staggerDelay(i), child: items[i])];

/// Fade and rise into place. Does nothing when the system asks for reduced motion.
class Reveal extends StatefulWidget {
  const Reveal({super.key, required this.child, this.delay = Duration.zero, this.dy = 18, this.duration = const Duration(milliseconds: 650)});
  final Widget child;
  final Duration delay;
  final double dy;
  final Duration duration;

  @override
  State<Reveal> createState() => _RevealState();
}

class _RevealState extends State<Reveal> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: widget.duration);
  late final Animation<double> _a = CurvedAnimation(parent: _c, curve: kEaseOut);
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    if (widget.delay == Duration.zero) {
      _c.forward();
    } else {
      _timer = Timer(widget.delay, () {
        if (mounted) _c.forward();
      });
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.of(context).disableAnimations) return widget.child;
    return AnimatedBuilder(
      animation: _a,
      child: widget.child,
      builder: (context, child) => Opacity(
        opacity: _a.value.clamp(0.0, 1.0),
        child: Transform.translate(offset: Offset(0, (1 - _a.value) * widget.dy), child: child),
      ),
    );
  }
}

/// Shrinks slightly while a finger is down, like the web buttons' press feedback.
class PressScale extends StatefulWidget {
  const PressScale({super.key, required this.child, this.scale = 0.97});
  final Widget child;
  final double scale;

  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> {
  bool _down = false;

  @override
  Widget build(BuildContext context) => Listener(
        onPointerDown: (_) => setState(() => _down = true),
        onPointerUp: (_) => setState(() => _down = false),
        onPointerCancel: (_) => setState(() => _down = false),
        child: AnimatedScale(scale: _down ? widget.scale : 1, duration: const Duration(milliseconds: 140), curve: kEaseOut, child: widget.child),
      );
}

/// Page change: the new screen grows from 94% while fading in and the one behind it sinks back a little, so moving
/// deeper (a lead, a booking) reads as stepping into it.
class RisePageTransitions extends PageTransitionsBuilder {
  const RisePageTransitions();

  @override
  Widget buildTransitions<T>(PageRoute<T> route, BuildContext context, Animation<double> animation, Animation<double> secondaryAnimation, Widget child) {
    if (MediaQuery.of(context).disableAnimations) return child;
    final inC = CurvedAnimation(parent: animation, curve: kEaseOut, reverseCurve: Curves.easeInCubic);
    final outC = CurvedAnimation(parent: secondaryAnimation, curve: kEaseOut);
    return AnimatedBuilder(
      animation: Listenable.merge([inC, outC]),
      child: child,
      builder: (context, child) {
        final scale = (0.94 + 0.06 * inC.value) * (1 - 0.04 * outC.value);
        return Opacity(
          opacity: (inC.value * (1 - 0.35 * outC.value)).clamp(0.0, 1.0),
          child: Transform.scale(scale: scale, child: child),
        );
      },
    );
  }
}

/// A number that counts up to its value (and re-counts when it changes).
class CountUp extends StatelessWidget {
  const CountUp(this.value, {super.key, this.style, this.duration = const Duration(milliseconds: 900)});
  final int value;
  final TextStyle? style;
  final Duration duration;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.of(context).disableAnimations) return Text('$value', style: style);
    return TweenAnimationBuilder<double>(
      tween: Tween<double>(begin: 0, end: value.toDouble()),
      duration: duration,
      curve: kEaseOut,
      builder: (context, v, _) => Text('${v.round()}', style: style),
    );
  }
}

/// A tab of the shell: fades and lifts in each time it becomes the chosen one, keeps its state while hidden.
class TabFade extends StatelessWidget {
  const TabFade({super.key, required this.active, required this.child});
  final bool active;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final d = MediaQuery.of(context).disableAnimations ? Duration.zero : const Duration(milliseconds: 420);
    return AnimatedOpacity(
      opacity: active ? 1 : 0,
      duration: d,
      curve: kEaseOut,
      child: AnimatedSlide(offset: active ? Offset.zero : const Offset(0, 0.025), duration: d, curve: kEaseOut, child: child),
    );
  }
}

/// Two soft glows that drift slowly behind a screen (the web login's moving background).
class DriftingGlow extends StatefulWidget {
  const DriftingGlow({super.key, required this.colors});
  final List<Color> colors;

  @override
  State<DriftingGlow> createState() => _DriftingGlowState();
}

class _DriftingGlowState extends State<DriftingGlow> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(seconds: 14))..repeat(reverse: true);

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Widget _orb(Color color, double size) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(shape: BoxShape.circle, gradient: RadialGradient(colors: [color, color.withValues(alpha: 0)])),
      );

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: AnimatedBuilder(
        animation: _c,
        builder: (context, _) {
          final t = Curves.easeInOut.transform(_c.value);
          return Stack(children: [
            PositionedDirectional(top: -120 + 50 * t, end: -140 + 70 * t, child: _orb(widget.colors[0], 420)),
            PositionedDirectional(bottom: -160 + 60 * (1 - t), start: -160 + 50 * t, child: _orb(widget.colors[1], 460)),
          ]);
        },
      ),
    );
  }
}
