import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/theme.dart';
import 'motion.dart';

class NavItem {
  const NavItem(this.icon, this.selectedIcon, this.label, {this.badge = 0});
  final IconData icon;
  final IconData selectedIcon;
  final String label;
  final int badge;
}

/// A floating dock: icons only, and the chosen tab opens into an amber capsule that carries its name. The capsule
/// widens while the others make room, so the eye follows where you went.
class AnimatedNavBar extends StatelessWidget {
  const AnimatedNavBar({super.key, required this.selectedIndex, required this.onSelected, required this.items});
  final int selectedIndex;
  final ValueChanged<int> onSelected;
  final List<NavItem> items;

  @override
  Widget build(BuildContext context) {
    final d = MediaQuery.of(context).disableAnimations ? Duration.zero : const Duration(milliseconds: 460);
    return SafeArea(
      top: false,
      minimum: const EdgeInsets.fromLTRB(12, 0, 12, 10),
      child: Container(
        height: 66,
        padding: const EdgeInsets.symmetric(horizontal: 6),
        decoration: BoxDecoration(
          color: Pal.card2,
          borderRadius: BorderRadius.circular(26),
          border: Border.all(color: Pal.border),
          boxShadow: const [BoxShadow(color: Color(0x99030812), blurRadius: 28, offset: Offset(0, 12))],
        ),
        child: LayoutBuilder(builder: (context, box) {
          final n = items.length;
          final wide = (box.maxWidth * 0.36).clamp(110.0, 140.0);
          final narrow = (box.maxWidth - wide) / (n - 1);
          return Row(children: [
            for (var i = 0; i < n; i++)
              AnimatedContainer(
                duration: d,
                curve: kEaseOut,
                width: i == selectedIndex ? wide : narrow,
                child: Semantics(
                  selected: i == selectedIndex,
                  button: true,
                  label: items[i].label,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () {
                      if (i != selectedIndex) HapticFeedback.selectionClick();
                      onSelected(i);
                    },
                    child: _Tab(item: items[i], selected: i == selectedIndex, duration: d),
                  ),
                ),
              ),
          ]);
        }),
      ),
    );
  }
}

class _Tab extends StatelessWidget {
  const _Tab({required this.item, required this.selected, required this.duration});
  final NavItem item;
  final bool selected;
  final Duration duration;

  @override
  Widget build(BuildContext context) {
    final color = selected ? Pal.onPrimary : Pal.muted;
    Widget icon = Icon(selected ? item.selectedIcon : item.icon, color: color, size: 23);
    if (item.badge > 0) {
      icon = Badge(
        backgroundColor: Pal.error,
        textColor: Colors.white,
        label: Text('${item.badge > 99 ? '99+' : item.badge}'),
        child: icon,
      );
    }
    return Center(
      child: AnimatedContainer(
        duration: duration,
        curve: kEaseOut,
        height: 46,
        padding: EdgeInsets.symmetric(horizontal: selected ? 12 : 0),
        decoration: BoxDecoration(color: selected ? Pal.primaryFill : Colors.transparent, borderRadius: BorderRadius.circular(18)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          icon,
          Flexible(
            child: ClipRect(
              child: AnimatedSize(
              duration: duration,
              curve: kEaseOut,
              child: selected
                  ? Padding(
                      padding: const EdgeInsetsDirectional.only(start: 7),
                      child: Text(item.label, maxLines: 1, overflow: TextOverflow.fade, softWrap: false, style: const TextStyle(color: Pal.onPrimary, fontSize: 13, fontWeight: FontWeight.w800)),
                    )
                  : const SizedBox.shrink(),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}
