import 'package:flutter/material.dart';
import '../core/theme.dart';
import 'motion.dart';

class NavItem {
  const NavItem(this.icon, this.selectedIcon, this.label, {this.badge = 0});
  final IconData icon;
  final IconData selectedIcon;
  final String label;
  final int badge;
}

/// Bottom navigation with a highlight pill that slides to the chosen tab, like the web sidebar's moving indicator.
class AnimatedNavBar extends StatelessWidget {
  const AnimatedNavBar({super.key, required this.selectedIndex, required this.onSelected, required this.items});
  final int selectedIndex;
  final ValueChanged<int> onSelected;
  final List<NavItem> items;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(color: Pal.card, border: Border(top: BorderSide(color: Pal.border))),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 68,
          child: LayoutBuilder(builder: (context, box) {
            final w = box.maxWidth / items.length;
            return Stack(children: [
              AnimatedPositionedDirectional(
                duration: const Duration(milliseconds: 480),
                curve: kEaseOut,
                start: selectedIndex * w + 14,
                top: 8,
                width: w - 28,
                height: 52,
                child: Container(decoration: BoxDecoration(color: Pal.high, borderRadius: BorderRadius.circular(16))),
              ),
              Row(children: [
                for (var i = 0; i < items.length; i++)
                  Expanded(
                    child: InkResponse(
                      onTap: () => onSelected(i),
                      radius: 40,
                      child: _Tab(item: items[i], selected: i == selectedIndex),
                    ),
                  ),
              ]),
            ]);
          }),
        ),
      ),
    );
  }
}

class _Tab extends StatelessWidget {
  const _Tab({required this.item, required this.selected});
  final NavItem item;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final color = selected ? Pal.heading : Pal.muted;
    Widget icon = Icon(selected ? item.selectedIcon : item.icon, color: color, size: 24);
    if (item.badge > 0) icon = Badge(label: Text('${item.badge}'), child: icon);
    return Column(mainAxisAlignment: MainAxisAlignment.center, children: [
      AnimatedScale(scale: selected ? 1.12 : 1, duration: const Duration(milliseconds: 380), curve: kEaseOut, child: icon),
      const SizedBox(height: 3),
      AnimatedDefaultTextStyle(
        duration: const Duration(milliseconds: 300),
        style: TextStyle(fontSize: 12, fontWeight: selected ? FontWeight.w700 : FontWeight.w500, color: color),
        child: Text(item.label),
      ),
    ]);
  }
}
