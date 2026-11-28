import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/app_update.dart';
import '../core/phone_setup.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/nav_bar.dart';
import '../widgets/subscription_banner.dart';
import 'followups_screen.dart';
import 'home_screen.dart';
import 'lead_work_screen.dart';
import 'leads_screen.dart';

/// The three tabs of the original app: home, leads, follow-ups.
class Shell extends StatefulWidget {
  const Shell({super.key});
  static final tabKey = GlobalKey<ShellState>();
  @override
  State<Shell> createState() => ShellState();
}

class ShellState extends State<Shell> with WidgetsBindingObserver {
  int _tab = 0;
  int _badge = 0;
  final _followKey = GlobalKey<FollowUpsScreenState>();

  void goTo(int i) => setState(() => _tab = i);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refreshEntitlement();
    _loadBadge();
    // the call-log upload and follow-up reminders keep running with the app closed (SyncWorker.kt)
    PhoneSetup.schedule();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _openNotifiedLead();
      if (mounted) AppUpdate.check(context);
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  /// Back in the app (after a call, WhatsApp, or the owner renaming a word in the dashboard): fetch the
  /// subscription and the company's words again, so a renamed status shows without signing out.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _refreshEntitlement();
      _loadBadge();
      _openNotifiedLead();
    }
  }

  /// A tapped "مكالمة مع ‹ليد›" or follow-up notification opens that lead's screen.
  Future<void> _openNotifiedLead() async {
    final id = await PhoneSetup.takeLaunchLead();
    if (id == null || !mounted) return;
    await Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: id)));
    _loadBadge();
  }

  /// Pull-to-refresh on any tab also brings the company's latest words.
  Future<void> refreshCompany() => _refreshEntitlement();

  /// The server is the authority on the subscription; refresh it whenever the shell appears.
  Future<void> _refreshEntitlement() async {
    try {
      final ent = await Api.fetchEntitlement();
      await Session.updateEntitlement(ent);
      if (mounted) setState(() {});
    } catch (_) {}
    try {
      await Session.saveTerms(await Api.fetchTerms());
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
      bottomNavigationBar: AnimatedNavBar(
        selectedIndex: _tab,
        onSelected: (i) {
          goTo(i);
          _loadBadge();
          _refreshEntitlement();
          if (i == 2) _followKey.currentState?.reload();
        },
        items: [
          const NavItem(Icons.dashboard_outlined, Icons.dashboard, 'الرئيسية'),
          NavItem(Icons.groups_outlined, Icons.groups, Session.terms.leads),
          NavItem(Icons.event_note_outlined, Icons.event_note, Session.terms.followups, badge: _badge),
        ],
      ),
    );
  }
}
