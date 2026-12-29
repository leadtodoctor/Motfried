import 'dart:async';

import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/live.dart';
import '../core/app_update.dart';
import '../core/helpers.dart';
import '../core/phone_setup.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../widgets/nav_bar.dart';
import '../widgets/subscription_banner.dart';
import '../widgets/motion.dart';
import 'add_caller_screen.dart';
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
  /// The shell on screen, for the screens opened over it.
  static ShellState? current;
  int _tab = homeTab;
  int _badge = 0;
  int _leadCount = 0;
  final _followKey = GlobalKey<FollowUpsScreenState>();
  final _historyKey = GlobalKey<CallHistoryScreenState>();
  final _reportKey = GlobalKey<DailyReportScreenState>();
  final _workKey = GlobalKey<LeadsScreenState>();
  final _homeKey = GlobalKey<HomeScreenState>();
  StreamSubscription<void>? _live;
  StreamSubscription<List<LiveLead>>? _liveMine;
  StreamSubscription<LivePools>? _livePools;
  Timer? _liveWait;
  DateTime _liveLast = DateTime.fromMillisecondsSinceEpoch(0);
  Timer? _poll;
  bool _front = true;

  /// The least time between two refreshes the live line asks for: a busy company changes leads every few seconds, and every
  /// rep's phone fetches its lists again on each one.
  static const _liveGap = Duration(seconds: 8);
  /// While the live line is down (no network for the socket, an old server), the lists are fetched again this often.
  static const _pollEvery = Duration(seconds: 60);

  /// Back in the app after every call: the subscription, the company's words and the update check are not fetched each
  /// time (the old app fetched nothing on return), only once in this long; pull-to-refresh still fetches them at once.
  static const _companyEvery = Duration(minutes: 5);
  DateTime _companyAt = DateTime.fromMillisecondsSinceEpoch(0);
  DateTime _updateAt = DateTime.fromMillisecondsSinceEpoch(0);
  /// A tab tapped again within this time shows what it has; the live line already refreshes the lists on any change.
  static const _tabFresh = Duration(seconds: 60);
  final Map<int, DateTime> _tabAt = {};
  DateTime _badgeAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// The tabs built so far: a tab is built (and loads its data) the first time it is opened, not all six at launch.
  final Set<int> _built = {homeTab};

  /// Opens a tab as a tap on the dock does (it reads again when its numbers are old).
  void openTab(int i) => _onTab(i);

  /// From a lead's page: closes what is open over the tabs and shows the lead in its place in «تم الكشف».
  void openExamined(CaseFocus focus) => _openInFollowUps((follow) => follow.openExamined(focus));

  /// The same for a postponed lead, in «متابعة لاحقة».
  void openScheduled(CaseFocus focus) => _openInFollowUps((follow) => follow.openScheduled(focus));

  void _openInFollowUps(void Function(FollowUpsScreenState follow) show) {
    Navigator.of(context).popUntil((r) => r.isFirst);
    _onTab(followTab);
    final follow = _followKey.currentState;
    if (follow != null) {
      show(follow);
    } else {
      // the tab's first opening: it is built on the next frame
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final follow = _followKey.currentState;
        if (follow != null) show(follow);
      });
    }
  }

  void goTo(int i) => setState(() {
        _tab = i;
        _built.add(i);
      });

  @override
  void initState() {
    super.initState();
    current = this;
    WidgetsBinding.instance.addObserver(this);
    _refreshEntitlement();
    _loadBadge();
    // the call-log upload and follow-up reminders keep running with the app closed (SyncWorker.kt)
    PhoneSetup.schedule();
    PhoneSetup.refreshAlarms();
    // live: a lead's status set elsewhere, a pull, leads back in the pool all show at once (Live), with a slow poll when it is down
    _live = Live.changes.listen((_) => _onLiveChange());
    _liveMine = Live.mine.listen(_onMine);
    _livePools = Live.pools.listen((p) => _workKey.currentState?.poolsMoved(p));
    Live.start();
    _poll = Timer.periodic(_pollEvery, (_) {
      if (_front && !Live.connected.value) _refreshLists();
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _openNotifiedLead();
      _checkUpdate();
    });
  }

  /// The update manifest at most once in [_companyEvery] (it was fetched on every return from a call).
  void _checkUpdate() {
    if (!mounted || DateTime.now().difference(_updateAt) < _companyEvery) return;
    _updateAt = DateTime.now();
    AppUpdate.check(context);
  }

  @override
  void dispose() {
    if (identical(current, this)) current = null;
    WidgetsBinding.instance.removeObserver(this);
    _live?.cancel();
    _liveMine?.cancel();
    _livePools?.cancel();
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

  /// Someone else changed some of this rep's leads. Leads that left the rep (back to the pool, given to another) go off the
  /// work list at once with nothing fetched, and the other tabs read again when next opened; any other change refreshes
  /// the tab on screen as a company-wide note did, but now only on this rep's phone.
  void _onMine(List<LiveLead> leads) {
    if (!mounted) return;
    if (leads.every((l) => l.gone)) {
      _workKey.currentState?.dropLeads(leads.map((l) => l.id).toSet());
      _tabAt.removeWhere((tab, _) => tab != workTab);
      _loadBadge(force: true);
      if (_tab == followTab) {
        _tabAt[followTab] = DateTime.now();
        _followKey.currentState?.reload();
      }
      return;
    }
    _onLiveChange();
  }

  /// Only the tab on screen fetches again; the others are marked stale and fetch when next opened. (Every rep's phone used
  /// to fetch the work list, home's numbers and the follow-ups on every change anywhere in the company.)
  void _refreshLists() {
    if (!mounted) return;
    final now = DateTime.now();
    _tabAt.removeWhere((tab, _) => tab != _tab);
    _loadBadge(force: true);
    switch (_tab) {
      case workTab:
        // one /leads: the work tab fetches the list and hands its count to home
        _tabAt[workTab] = now;
        _workKey.currentState?.reload();
      case homeTab:
        _tabAt[homeTab] = now;
        _homeKey.currentState?.refreshLeads(withLeads: _workKey.currentState == null);
        _workKey.currentState?.reload();
      case followTab:
        _tabAt[followTab] = now;
        _followKey.currentState?.reload();
    }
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
      _checkUpdate(); // a forced update stops the app here, within minutes of a newer build
    }
  }

  /// A tapped "مكالمة مع ‹ليد›" or follow-up notification opens that lead's screen; «إضافة إلى النظام» or «واتساب» on the
  /// card of an unregistered caller opens the form that adds the number.
  Future<void> _openNotifiedLead() async {
    final caller = await PhoneSetup.takeLaunchNumber();
    if (caller != null && mounted) {
      await Navigator.push(context, MaterialPageRoute(builder: (_) => AddCallerScreen(phone: caller.$1, openChat: caller.$2, onCall: true)));
      _refreshLists();
      return;
    }
    final id = await PhoneSetup.takeLaunchLead();
    if (id == null || !mounted) return;
    await Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: id)));
    _loadBadge(force: true);
  }

  /// Pull-to-refresh on any tab also brings the company's latest words.
  Future<void> refreshCompany() => _refreshEntitlement(force: true);

  /// The server is the authority on the subscription; refreshed when the shell appears, then at most once in
  /// [_companyEvery] unless [force].
  Future<void> _refreshEntitlement({bool force = false}) async {
    if (!force && DateTime.now().difference(_companyAt) < _companyEvery) return;
    _companyAt = DateTime.now();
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

  /// The follow-ups count, at most once in 20 s unless [force] (a tab tap, a return and a live note often come together).
  Future<void> _loadBadge({bool force = false}) async {
    if (!force && DateTime.now().difference(_badgeAt) < const Duration(seconds: 20)) return;
    _badgeAt = DateTime.now();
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
    final fresh = _tabAt[i] != null && DateTime.now().difference(_tabAt[i]!) < _tabFresh;
    // a tab opened for the first time loads itself as it is built
    final firstTime = !_built.contains(i);
    goTo(i);
    _loadBadge();
    _refreshEntitlement();
    if (firstTime || fresh) {
      _tabAt.putIfAbsent(i, DateTime.now);
      return;
    }
    _tabAt[i] = DateTime.now();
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
        // the count on home was left from before a pull on the work tab (the work tab, when built, fetches it)
        _homeKey.currentState?.refreshLeads(withLeads: _workKey.currentState == null);
        _workKey.currentState?.reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    final pages = <Widget>[
      ProfileScreen(onChanged: () => setState(() {})),
      CallHistoryScreen(key: _historyKey),
      HomeScreen(key: _homeKey, onGoLeads: () => _onTab(workTab), onOpenProfile: () => _onTab(profileTab), onLeadCount: _setLeadCount, workListOpen: () => _workKey.currentState != null),
      DailyReportScreen(key: _reportKey),
      LeadsScreen(key: _workKey, onLeadCount: _setLeadCount, followups: _badge, onOpenFollowups: () => _onTab(followTab)),
      FollowUpsScreen(key: _followKey, onChanged: () => _loadBadge(force: true), onOpenRecent: () => _onTab(historyTab)),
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
