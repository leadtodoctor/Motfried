import 'package:flutter/material.dart';
import '../core/models.dart';
import '../core/theme.dart';
import 'common.dart';

/// The results a rep picks from (callOutcomes: the company's own statuses, then the booking), two in a row, each in its color.
class OutcomeGrid extends StatelessWidget {
  const OutcomeGrid({super.key, required this.selected, required this.onChoose});
  /// The key of the chosen outcome.
  final String? selected;
  final ValueChanged<Outcome> onChoose;

  static Color _colorOf(Outcome o) {
    final c = o.color;
    if (c != null && c.length == 7 && c.startsWith('#')) {
      final v = int.tryParse(c.substring(1), radix: 16);
      if (v != null) return Color(0xFF000000 | v);
    }
    return statusColor(o.kind);
  }

  @override
  Widget build(BuildContext context) => GridView.count(
        crossAxisCount: 2,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        crossAxisSpacing: 10,
        mainAxisSpacing: 10,
        childAspectRatio: 3,
        children: [
          for (final o in callOutcomes)
            InkWell(
              onTap: () => onChoose(o),
              borderRadius: BorderRadius.circular(10),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 180),
                alignment: Alignment.center,
                padding: const EdgeInsets.symmetric(horizontal: 6),
                decoration: BoxDecoration(
                  color: selected == o.key ? _colorOf(o).withValues(alpha: 0.2) : Pal.card,
                  border: Border.all(color: selected == o.key ? _colorOf(o) : Pal.border),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(o.label, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w700, color: selected == o.key ? _colorOf(o) : Pal.text)),
              ),
            ),
        ],
      );
}
