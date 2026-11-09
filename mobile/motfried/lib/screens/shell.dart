import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/subscription_banner.dart';
import 'followups_screen.dart';
import 'home_screen.dart';
import 'leads_screen.dart';

/// The three tabs of the original app: home, leads, follow-ups.
class Shell extends StatefulWidget {
  const Shell({super.key});
  static final tabKey = GlobalKey<ShellState>();
  @override
  State<Shell> createState() => ShellState();
}

class ShellState extends State<Shell> {
  int _tab = 0;
  int _badge = 0;
  final _followKey = GlobalKey<FollowUpsScreenState>();

  void goTo(int i) => setState(() => _tab = i);

  @override
  void initState() {
    super.initState();
    _refreshEntitlement();
    _loadBadge();
  }

  /// The server is the authority on the subscription; refresh it whenever the shell appears.
  Future<void> _refreshEntitlement() async {
    try {
      final ent = await Api.fetchEntitlement();
      await Session.updateEntitlement(ent);
      if (mounted) setState(() {});
    } catch (_) {}
  }

  Future<void> _loadBadge() async {
    try {
      final c = FollowUpCounts(await Api.get('/my/followups/counts'));
      if (mounted) setState(() => _badge = c.total);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Column(children: [
        const SubscriptionBanner(),
        Expanded(
          child: IndexedStack(index: _tab, children: [
            HomeScreen(onGoLeads: () => goTo(1)),
            const LeadsScreen(),
            FollowUpsScreen(key: _followKey, onChanged: _loadBadge),
          ]),
        ),
      ]),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) {
          goTo(i);
          _loadBadge();
          _refreshEntitlement();
          if (i == 2) _followKey.currentState?.reload();
        },
        destinations: [
          const NavigationDestination(icon: Icon(Icons.dashboard_outlined), selectedIcon: Icon(Icons.dashboard), label: 'الرئيسية'),
          const NavigationDestination(icon: Icon(Icons.groups_outlined), selectedIcon: Icon(Icons.groups), label: 'الليدز'),
          NavigationDestination(
            icon: Badge(isLabelVisible: _badge > 0, label: Text('$_badge'), child: const Icon(Icons.event_note_outlined)),
            selectedIcon: Badge(isLabelVisible: _badge > 0, label: Text('$_badge'), child: const Icon(Icons.event_note)),
            label: 'المتابعات',
          ),
        ],
      ),
    );
  }
}
