import 'dart:math' as math;
import 'dart:ui' show FontFeature;
import 'package:flutter/material.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import 'motion.dart';

class Chip2 extends StatelessWidget {
  const Chip2(this.label, {super.key, this.color});
  final String label;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final c = color ?? Pal.primary;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
      decoration: BoxDecoration(color: c.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(99)),
      child: Text(label, style: TextStyle(color: c, fontSize: 12, fontWeight: FontWeight.w600)),
    );
  }
}

Color statusColor(String status) => switch (status) {
      'very_interested' || 'booked' || 'examined' => Pal.teal,
      'interested' => Pal.primary,
      'follow_up' => Pal.warn,
      'not_interested' || 'no_show' => Pal.error,
      _ => Pal.muted,
    };

class StatusChip extends StatelessWidget {
  const StatusChip(this.status, {super.key, this.label});
  final String status;
  /// The name the server sent («حالات العملاء»); the app's own word when absent.
  final String? label;
  @override
  Widget build(BuildContext context) => Chip2(label ?? statusLabelOf(status), color: statusColor(status));
}

/// Initial on a rounded tile whose hue comes from the name, so the same person keeps the same colour everywhere.
class Avatar extends StatelessWidget {
  const Avatar(this.name, {super.key, this.size = 44});
  final String name;
  final double size;
  static const _hues = [Color(0xFF7CC4FF), Color(0xFFFFB547), Color(0xFF34D399), Color(0xFFF472B6), Color(0xFFA78BFA), Color(0xFF5EEAD4)];
  /// The same hues, deep enough to read on a light page.
  static const _huesLight = [Color(0xFF0369A1), Color(0xFFB45309), Color(0xFF047857), Color(0xFFBE185D), Color(0xFF6D28D9), Color(0xFF0F766E)];
  @override
  Widget build(BuildContext context) {
    final t = name.trim();
    final hues = AppLook.dark ? _hues : _huesLight;
    final c = hues[t.isEmpty ? 0 : t.codeUnits.fold<int>(0, (a, b) => a + b) % hues.length];
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: c.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(size * 0.32), border: Border.all(color: c.withValues(alpha: 0.35))),
      child: Text(t.isEmpty ? '؟' : t.characters.first, style: TextStyle(color: c, fontWeight: FontWeight.w800, fontSize: size * 0.4)),
    );
  }
}

class SectionTitle extends StatelessWidget {
  const SectionTitle(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 22, bottom: 10),
        child: Row(children: [
          Expanded(child: Text(text, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: Pal.muted))),
          if (trailing != null) trailing!,
        ]),
      );
}

class EmptyBox extends StatelessWidget {
  const EmptyBox(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) =>
      Padding(padding: const EdgeInsets.all(32), child: Center(child: Text(text, style: TextStyle(color: Pal.muted), textAlign: TextAlign.center)));
}

class ErrorBox extends StatelessWidget {
  const ErrorBox(this.text, this.onRetry, {super.key});
  final String text;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(32),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(text, style: TextStyle(color: Pal.error), textAlign: TextAlign.center),
          const SizedBox(height: 12),
          OutlinedButton(onPressed: onRetry, child: const Text('حاول مرة أخرى')),
        ]),
      );
}

class GreenButton extends StatelessWidget {
  const GreenButton(this.label, this.icon, this.onTap, {super.key, this.color, this.fg, this.onLongPress, this.busy = false});
  /// Working on the press: a spinner in place of the icon, at once, so the rep sees the tap was taken.
  final bool busy;
  final String label;
  final IconData icon;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final Color? color;
  final Color? fg;
  @override
  Widget build(BuildContext context) {
    final color = this.color ?? Pal.teal;
    final fg = this.fg ?? Pal.onTeal;
    return PressScale(
        child: FilledButton.icon(
          onPressed: onTap,
          onLongPress: onLongPress,
          icon: busy ? SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2.2, color: fg)) : Icon(icon, size: 20),
          label: Text(label),
          style: FilledButton.styleFrom(backgroundColor: color, foregroundColor: fg, minimumSize: const Size.fromHeight(52)),
        ),
      );
  }
}

class StatTile extends StatelessWidget {
  const StatTile(this.label, this.value, {super.key, this.sub, this.icon, this.color});
  final String label;
  final String value;
  final String? sub;
  final IconData? icon;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final color = this.color ?? Pal.accent;
    final n = int.tryParse(value);
    final big = TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: Pal.heading, fontFeatures: [FontFeature.tabularFigures()]);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
          Row(children: [
            if (icon != null) ...[Icon(icon, size: 16, color: color), const SizedBox(width: 6)],
            Expanded(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.muted, fontSize: 12, fontWeight: FontWeight.w600))),
          ]),
          const SizedBox(height: 6),
          n == null ? Text(value, style: big) : CountUp(n, style: big),
          if (sub != null) Text(sub!, style: TextStyle(color: Pal.muted, fontSize: 11)),
        ]),
      ),
    );
  }
}

/// The big title at the top of each tab, with a quiet line under it and room for one action.
class ScreenHeader extends StatelessWidget {
  const ScreenHeader(this.title, {super.key, this.subtitle, this.trailing});
  final String title;
  final String? subtitle;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: Pal.heading, height: 1.15)),
              if (subtitle != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(subtitle!, style: TextStyle(color: Pal.muted, fontSize: 13))),
            ]),
          ),
          if (trailing != null) trailing!,
        ]),
      );
}

/// A row in a settings-like list: icon tile, title, a line of explanation, and a chevron.
class ActionRow extends StatelessWidget {
  const ActionRow({super.key, required this.icon, required this.title, this.subtitle, this.onTap, this.color, this.trailing});
  final IconData icon;
  final String title;
  final String? subtitle;
  final VoidCallback? onTap;
  final Color? color;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    final color = this.color ?? Pal.accent;
    return InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(12)),
              child: Icon(icon, color: color, size: 21),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15, color: color == Pal.error ? Pal.error : Pal.text)),
                if (subtitle != null) Padding(padding: const EdgeInsets.only(top: 2), child: Text(subtitle!, style: TextStyle(color: Pal.muted, fontSize: 12))),
              ]),
            ),
            trailing ?? Icon(Icons.chevron_left, color: Pal.muted),
          ]),
        ),
      );
  }
}

/// A ring that fills to [value] (0..1) with a soft track, drawn once on load and again when the value changes.
class RingGauge extends StatelessWidget {
  const RingGauge({super.key, required this.value, required this.child, this.size = 168, this.stroke = 14, this.color});
  final double value;
  final Widget child;
  final double size;
  final double stroke;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final color = this.color ?? Pal.primaryFill;
    final d = MediaQuery.of(context).disableAnimations ? Duration.zero : const Duration(milliseconds: 1200);
    return SizedBox(
      width: size,
      height: size,
      child: TweenAnimationBuilder<double>(
        tween: Tween<double>(begin: 0, end: value.clamp(0.0, 1.0)),
        duration: d,
        curve: kEaseOut,
        builder: (context, v, inner) => CustomPaint(painter: _RingPainter(v, stroke, color), child: inner),
        child: Center(child: child),
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter(this.v, this.stroke, this.color);
  final double v;
  final double stroke;
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final r = Rect.fromLTWH(stroke / 2, stroke / 2, size.width - stroke, size.height - stroke);
    final track = Paint()
      ..color = Pal.high
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke;
    canvas.drawArc(r, 0, math.pi * 2, false, track);
    if (v <= 0) return;
    final arc = Paint()
      ..shader = SweepGradient(
        startAngle: -math.pi / 2,
        endAngle: math.pi * 1.5,
        colors: [color.withValues(alpha: 0.55), color],
        transform: const GradientRotation(-math.pi / 2),
      ).createShader(r)
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = stroke;
    canvas.drawArc(r, -math.pi / 2, math.pi * 2 * v, false, arc);
  }

  @override
  bool shouldRepaint(_RingPainter old) => old.v != v || old.color != color;
}

/// A filter choice: the chosen one fills amber, and an optional count sits in a small bubble.
class FilterPill extends StatelessWidget {
  const FilterPill({super.key, required this.label, this.count, required this.selected, required this.onTap});
  final String label;
  final int? count;
  final bool selected;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final d = MediaQuery.of(context).disableAnimations ? Duration.zero : const Duration(milliseconds: 320);
    final fg = selected ? Pal.onPrimary : Pal.text;
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: d,
        curve: kEaseOut,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        decoration: BoxDecoration(
          color: selected ? Pal.primaryFill : Pal.card,
          borderRadius: BorderRadius.circular(99),
          border: Border.all(color: selected ? Pal.primaryFill : Pal.border),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Text(label, style: TextStyle(color: fg, fontWeight: FontWeight.w700, fontSize: 13)),
          if (count != null) ...[
            const SizedBox(width: 8),
            AnimatedContainer(
            duration: d,
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
            decoration: BoxDecoration(color: selected ? Pal.onPrimary.withValues(alpha: 0.14) : Pal.high, borderRadius: BorderRadius.circular(99)),
            child: Text('$count', style: TextStyle(color: fg, fontWeight: FontWeight.w800, fontSize: 12)),
            ),
          ],
        ]),
      ),
    );
  }
}


/// A phone number that copies itself: a tap on the number or its copy icon puts it on the clipboard
/// and says so, without opening the card it sits in.
class CopyPhone extends StatelessWidget {
  const CopyPhone(this.phone, {super.key, this.style});
  final String phone;
  final TextStyle? style;
  @override
  Widget build(BuildContext context) {
    final st = style ?? mono.copyWith(color: Pal.muted, fontSize: 13);
    final size = (st.fontSize ?? 13) + 3;
    return Material(
      type: MaterialType.transparency,
      child: InkWell(
        borderRadius: BorderRadius.circular(6),
        onTap: () => copy(context, phone.trim()),
        onLongPress: () => copy(context, phone.trim()),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 3, horizontal: 2),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Flexible(child: Text(phone, textDirection: TextDirection.ltr, maxLines: 1, overflow: TextOverflow.ellipsis, style: st)),
            const SizedBox(width: 6),
            Icon(Icons.copy_rounded, size: size, color: Pal.primary),
          ]),
        ),
      ),
    );
  }
}

/// «الأقدم أولاً» / «الأحدث أولاً»: the rep's choice of list order on one page ([page]), kept on the phone.
class SortToggle extends StatelessWidget {
  const SortToggle({super.key, required this.page, required this.onChanged});
  final String page;
  final VoidCallback onChanged;
  @override
  Widget build(BuildContext context) => TextButton.icon(
        onPressed: () async {
          await Session.setNewestFirstIn(page, !Session.newestFirstIn(page));
          onChanged();
        },
        icon: const Icon(Icons.swap_vert_rounded, size: 18),
        label: Text(Session.newestFirstIn(page) ? 'الأحدث أولاً' : 'الأقدم أولاً', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
      );
}
