import 'dart:ui' show FontFeature;
import 'package:flutter/material.dart';
import '../core/models.dart';
import '../core/theme.dart';
import 'motion.dart';

class Chip2 extends StatelessWidget {
  const Chip2(this.label, {super.key, this.color = Pal.primary});
  final String label;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
        decoration: BoxDecoration(color: color.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(99)),
        child: Text(label, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w600)),
      );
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

class Avatar extends StatelessWidget {
  const Avatar(this.name, {super.key});
  final String name;
  @override
  Widget build(BuildContext context) => CircleAvatar(
        radius: 22,
        backgroundColor: Pal.high,
        child: Text(name.trim().isEmpty ? '؟' : name.trim().characters.first, style: const TextStyle(fontWeight: FontWeight.w700)),
      );
}

class SectionTitle extends StatelessWidget {
  const SectionTitle(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 20, bottom: 10),
        child: Row(children: [
          Expanded(child: Text(text, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700))),
          if (trailing != null) trailing!,
        ]),
      );
}

class EmptyBox extends StatelessWidget {
  const EmptyBox(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) =>
      Padding(padding: const EdgeInsets.all(32), child: Center(child: Text(text, style: const TextStyle(color: Pal.muted), textAlign: TextAlign.center)));
}

class ErrorBox extends StatelessWidget {
  const ErrorBox(this.text, this.onRetry, {super.key});
  final String text;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(32),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(text, style: const TextStyle(color: Pal.error), textAlign: TextAlign.center),
          const SizedBox(height: 12),
          OutlinedButton(onPressed: onRetry, child: const Text('حاول مرة أخرى')),
        ]),
      );
}

class GreenButton extends StatelessWidget {
  const GreenButton(this.label, this.icon, this.onTap, {super.key, this.color = Pal.teal, this.fg = Pal.onTeal});
  final String label;
  final IconData icon;
  final VoidCallback? onTap;
  final Color color;
  final Color fg;
  @override
  Widget build(BuildContext context) => PressScale(
        child: FilledButton.icon(
          onPressed: onTap,
          icon: Icon(icon, size: 20),
          label: Text(label),
          style: FilledButton.styleFrom(backgroundColor: color, foregroundColor: fg, minimumSize: const Size.fromHeight(52)),
        ),
      );
}

class StatTile extends StatelessWidget {
  const StatTile(this.label, this.value, {super.key, this.sub});
  final String label;
  final String value;
  final String? sub;
  @override
  Widget build(BuildContext context) => Card(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: const TextStyle(color: Pal.muted, fontSize: 12)),
            const SizedBox(height: 6),
            Text(value, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700, fontFeatures: [FontFeature.tabularFigures()])),
            if (sub != null) Text(sub!, style: const TextStyle(color: Pal.muted, fontSize: 11)),
          ]),
        ),
      );
}
