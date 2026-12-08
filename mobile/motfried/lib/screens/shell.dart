import 'dart:async';

import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/live.dart';
import '../core/app_update.dart';
import '../core/phone_setup.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../widgets/nav_bar.dart';
import '../widgets/subscription_banner.dart';
import '../widgets/motion.dart';
import 'call_history_screen.dart';
import 'daily_report_screen.dart';
import 'followups_screen.dart';
import 'home_screen.dart';
import 'lead_work_screen.dart';
import 'leads_screen.dart';
import 'profile_screen.dart';

/// The six places of the app, right to left on the dock: account, call history, home, the day's report, the work
/// (draw, call, record) and the follow-ups. Home is where the app opens.
class Shell extends StatefulWidget {
  const Shell({super.key});
  static final tabKey = GlobalKey<ShellState>();
  @override
  State<Shell> createState() => ShellState();
}

class ShellState extends State<Shell> with WidgetsBindingObserver {
  static const profileTab = 0, historyTab = 1, homeTab = 2, reportTab = 3, workTab = 4, followTab = 5;
  int _tab = homeTab;
  int _badge = 0;
  int _leadCount = 0;
  final _followKey = GlobalKey<FollowUpsScreenState>();
  final _historyKey = GlobalKey<CallHistoryScreenState>();
  final _reportKey = GlobalKey<DailyReportScreenState>();
  final _workKey = GlobalKey<LeadsScreenState>();
  final _homeKey = GlobalKey<HomeScreenState>();
  StreamSubscription<void>? _live;
  Timer? _liveWait;
  DateTime _liveLast = DateTime.fromMillisecondsSinceEpoch(0);
  Timer? _poll;
  bool _front = true;

  /// The least time between two refreshes the live line asks for: a busy company changes leads every few seconds, and every
  /// rep's phone fetches its lists again on each one.
  static const _liveGap = Duration(seconds: 4);
  /// While the live line is down (no network for the socket, an old server), the lists are fetched again this often.
  static const _pollEvery = Duration(seconds: 60);

  /// The tabs built so far: a tab is built (and loads its data) the first time it is opened, not all six at launch.
  final Set<int> _built = {homeTab};

  void goTo(int i) => setState(() {
        _tab = i;
        _built.add(i);
      });

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refreshEntitlement();
    _loadBadge();
    // the call-log upload and follow-up reminders keep running with the app closed (SyncWorker.kt)
    PhoneSetup.schedule();
    PhoneSetup.refreshAlarms();
    // live: a lead's status set elsewhere, a pull, leads back in the pool all show at once (Live), with a slow poll when it is down
    _live = Live.changes.listen((_) => _onLiveChange());
    Live.start();
    _poll = Timer.periodic(_pollEvery, (_) {
      if (_front && !Live.connected.value) _refreshLists();
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _openNotifiedLead();
      if (mounted) AppUpdate.check(context);
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _live?.cancel();
    _liveWait?.cancel();
    _poll?.cancel();
    Live.stop();
    super.dispose();
  }

  /// The server says the company's leads changed: refresh the lists, at most once every [_liveGap] (a later note in the
  /// gap is folded into one refresh at its end).
  void _onLiveChange() {
    if (_liveWait?.isActive ?? false) return;
    final wait = _liveGap - DateTime.now().difference(_liveLast);
    _liveWait = Timer(wait.isNegative ? Duration.zero : wait, () {
      _liveLast = DateTime.now();
      _refreshLists();
    });
  }

  void _refreshLists() {
    if (!mounted) return;
    // one /leads per change: the work tab (when built) fetches the list and hands its count to home
    final work = _workKey.currentState;
    work?.reload();
    _homeKey.currentState?.refreshLeads(withLeads: work == null);
    _loadBadge();
    if (_tab == followTab) _followKey.currentState?.reload();
  }

  /// Back in the app (after a call, WhatsApp, or the owner renaming a word in the dashboard): fetch the
  /// subscription and the company's words again, so a renamed status shows without signing out.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused) {
      // in the background nothing is on screen to update: the line goes, and comes back on return
      _front = false;
      Live.stop();
    }
    if (state == AppLifecycleState.resumed) {
      _front = true;
      Live.start();
      _refreshEntitlement();
      _loadBadge();
      _openNotifiedLead();
      if (mounted) AppUpdate.check(context); // a forced update stops the app here, the moment a newer build exists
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

  void _setLeadCount(int n) {
    _homeKey.currentState?.showLeadCount(n);
    if (mounted && n != _leadCount) setState(() => _leadCount = n);
  }

  void _onTab(int i) {
    goTo(i);
    _loadBadge();
    _refreshEntitlement();
    switch (i) {
      case followTab:
        _followKey.currentState?.reload();
      case historyTab:
        _historyKey.currentState?.reload();
      case reportTab:
        _reportKey.currentState?.reload();
      case workTab:
        _workKey.currentState?.reload();
      case homeTab:
        // the count on home was left from before a pull on the work tab
        _homeKey.currentState?.refreshLeads();
    }
  }

  @override
  Widget build(BuildContext context) {
    final pages = <Widget>[
      ProfileScreen(onChanged: () => setState(() {})),
      CallHistoryScreen(key: _historyKey),
      HomeScreen(key: _homeKey, onGoLeads: () => _onTab(workTab), onOpenProfile: () => _onTab(profileTab), onLeadCount: _setLeadCount),
      DailyReportScreen(key: _reportKey),
      LeadsScreen(key: _workKey, onLeadCount: _setLeadCount, followups: _badge, onOpenFollowups: () => _onTab(followTab)),
      FollowUpsScreen(key: _followKey, onChanged: _loadBadge, onOpenRecent: () => _onTab(historyTab)),
    ];
    return PopScope(
      // back on any tab returns home first; back on home leaves the app
      canPop: _tab == homeTab,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) goTo(homeTab);
      },
      child: Scaffold(
        body: Column(children: [
          const SubscriptionBanner(),
          Expanded(
            child: IndexedStack(index: _tab, children: [
              for (var i = 0; i < pages.length; i++) TabFade(active: i == _tab, child: _built.contains(i) ? pages[i] : const SizedBox.shrink()),
            ]),
          ),
        ]),
        bottomNavigationBar: AnimatedNavBar(
          selectedIndex: _tab,
          onSelected: _onTab,
          items: [
            const NavItem(Icons.person_outline_rounded, Icons.person_rounded, 'حسابي'),
            const NavItem(Icons.history_rounded, Icons.history_rounded, 'السجل'),
            const NavItem(Icons.space_dashboard_outlined, Icons.space_dashboard_rounded, 'الرئيسية'),
            const NavItem(Icons.insert_chart_outlined_rounded, Icons.insert_chart_rounded, 'التقرير'),
            NavItem(Icons.work_outline_rounded, Icons.work_rounded, 'العمل', badge: _leadCount),
            NavItem(Icons.event_note_outlined, Icons.event_note_rounded, Session.terms.followups, badge: _badge),
          ],
        ),
      ),
    );
  }
}
