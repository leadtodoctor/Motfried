package com.leadtodoctor.sales

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.AppUpdateInfo
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.LeadCache
import com.leadtodoctor.sales.data.Logout
import com.leadtodoctor.sales.data.SessionEvents
import com.leadtodoctor.sales.data.SessionStore
import kotlinx.coroutines.launch
import com.leadtodoctor.sales.reminders.FollowUpSync
import com.leadtodoctor.sales.reminders.NewLeadsScheduler
import com.leadtodoctor.sales.reminders.REMINDER_CHANNEL_ID
import com.leadtodoctor.sales.reminders.ReminderDigestScheduler
import com.leadtodoctor.sales.ui.screens.AutoDialerScreen
import com.leadtodoctor.sales.ui.screens.CallResultScreen
import com.leadtodoctor.sales.ui.screens.ChooseWorkLineScreen
import com.leadtodoctor.sales.ui.screens.DailyReportScreen
import com.leadtodoctor.sales.ui.screens.CallsScreen
import com.leadtodoctor.sales.ui.screens.DashboardScreen
import com.leadtodoctor.sales.ui.screens.DashboardShell
import com.leadtodoctor.sales.ui.screens.DashboardTab
import com.leadtodoctor.sales.ui.screens.ErrorView
import com.leadtodoctor.sales.ui.screens.LeadsScreen
import com.leadtodoctor.sales.ui.screens.LoadingView
import com.leadtodoctor.sales.ui.screens.FollowUpTab
import com.leadtodoctor.sales.ui.screens.FollowUpsScreen
import com.leadtodoctor.sales.ui.screens.LoginScreen
import com.leadtodoctor.sales.ui.screens.LeadHistoryScreen
import com.leadtodoctor.sales.reminders.NewLeadsCheck
import com.leadtodoctor.sales.ui.screens.UpdateDialog
import com.leadtodoctor.sales.ui.screens.arabicErrorMessage
import com.leadtodoctor.sales.ui.theme.LeadToDoctorTheme
import android.content.Intent
import com.leadtodoctor.sales.reminders.EXTRA_LEAD_ID
import kotlinx.coroutines.flow.MutableStateFlow

private const val UPDATE_PREFS = "app_update"
private const val KEY_DISMISSED_VERSION = "dismissed_version_code"

class MainActivity : ComponentActivity() {
    /**
     * A lead a notification asked to open, or -1. Set from the launching intent and again
     * from [onNewIntent] when the app was already running, and consumed by the navigation
     * below once there is a signed-in session to open it in.
     */
    private val openLeadRequest = MutableStateFlow(-1)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        openLeadRequest.value = intent.getIntExtra(EXTRA_LEAD_ID, -1)
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        createReminderChannel()
        openLeadRequest.value = intent?.getIntExtra(EXTRA_LEAD_ID, -1) ?: -1
        setContent {
            LeadToDoctorTheme {
                val session = remember { SessionStore(applicationContext) }
                val navController = rememberNavController()
                val snackbarHostState = remember { SnackbarHostState() }
                val appScope = rememberCoroutineScope()
                var updateInfo by remember { mutableStateOf<AppUpdateInfo?>(null) }

                // Covers the case where the app is reopened with a session already saved
                // from a previous launch - login itself schedules it too, for the case
                // where this is a fresh sign-in.
                LaunchedEffect(Unit) {
                    val token = session.token
                    if (token != null) {
                        ReminderDigestScheduler.schedule(applicationContext)
                        NewLeadsScheduler.schedule(applicationContext)
                        // Alarms live only on this device and logout clears them, so a rep
                        // who signed out, reinstalled, or moved to a new phone would lose
                        // every follow-up they had set. The server kept them all along;
                        // this puts the alarms back from that record on every start.
                        FollowUpSync.restore(applicationContext, token)
                        // The half-hourly check can lag; opening the app is the moment the
                        // rep most wants to hear that leads have landed.
                        NewLeadsCheck.run(applicationContext)
                    }
                }

                // The one place a dead session is handled. Any authenticated request that
                // comes back 401 - from a screen or a background receiver - raises this;
                // the rep lands on login with an explanation instead of an app that quietly
                // shows "0 leads" forever.
                val sessionExpired by SessionEvents.expired.collectAsState()
                LaunchedEffect(sessionExpired) {
                    if (!sessionExpired) return@LaunchedEffect
                    Logout.perform(applicationContext, session)
                    navController.navigate("login") {
                        popUpTo(navController.graph.id) { inclusive = true }
                        launchSingleTop = true
                    }
                    SessionEvents.reset()
                    snackbarHostState.showSnackbar("الجلسة انتهت، سجّل دخول تاني")
                }

                // There is no Play Store here - reps sideload from a link, so the app has
                // to tell them a new build exists instead of one arriving quietly in the
                // background. Unauthenticated check, so it works even against a build too
                // old to log in with. Best-effort: a failed check just means no nag, never
                // a crash or a block on using the app. "لاحقاً" is remembered per version,
                // so the same build is only offered once until a newer one appears.
                val updatePrefs = remember { applicationContext.getSharedPreferences(UPDATE_PREFS, Context.MODE_PRIVATE) }
                LaunchedEffect(Unit) {
                    val update = ApiClient.checkForUpdate() ?: return@LaunchedEffect
                    val dismissed = updatePrefs.getInt(KEY_DISMISSED_VERSION, 0)
                    if (update.versionCode > BuildConfig.VERSION_CODE && update.versionCode > dismissed) {
                        updateInfo = update
                    }
                }

                updateInfo?.let { update ->
                    // Only ever download from the backend's own host: version.json is
                    // served by the same server, but the URL inside it is data, and the app
                    // should not follow it anywhere else.
                    val trustedUrl = update.url.takeIf { sameHost(it, BuildConfig.API_BASE_URL) }
                    // The dialog downloads and installs in place. It used to hand the rep
                    // to their browser, which meant a download, a file to find, a warning
                    // to walk past and a permission granted to the browser - five steps
                    // that read like installing a brand-new app rather than updating one.
                    UpdateDialog(
                        update = update,
                        downloadUrl = trustedUrl,
                        onDismiss = {
                            updatePrefs.edit().putInt(KEY_DISMISSED_VERSION, update.versionCode).apply()
                            updateInfo = null
                        },
                    )
                }

                // Route name for each bottom-nav tab's own top-level destination. Switching
                // tabs always pops back to "dashboard" first rather than stacking five tab
                // screens on top of each other - back-button behaviour a bottom nav bar is
                // expected to have, and without it the back button would walk through every
                // tab ever visited instead of leaving the section.
                fun tabRoute(tab: DashboardTab) = when (tab) {
                    DashboardTab.HOME -> "dashboard"
                    DashboardTab.LEADS -> "leads_tab"
                    DashboardTab.CALLS -> "calls_tab"
                }
                fun goToTab(tab: DashboardTab) {
                    navController.navigate(tabRoute(tab)) {
                        popUpTo("dashboard") { saveState = true }
                        launchSingleTop = true
                        restoreState = true
                    }
                }

                // The leads a call screen works on travel as route arguments (ids), not as
                // Activity-level state: the nav back stack survives process death, a plain
                // `remember` does not, and a call screen with no lead is a blank screen.
                fun openCallResult(lead: Lead) = navController.navigate("call_result/${lead.id}")

                // A tapped reminder lands on its lead. Only with a session - signed out, the
                // request is dropped rather than parked behind the login screen.
                val requestedLead by openLeadRequest.collectAsState()
                LaunchedEffect(requestedLead) {
                    if (requestedLead <= 0) return@LaunchedEffect
                    openLeadRequest.value = -1
                    if (session.token == null) return@LaunchedEffect
                    navController.navigate("call_result/$requestedLead") { launchSingleTop = true }
                }
                fun openAutoDialer(leads: List<Lead>) {
                    if (leads.isEmpty()) return
                    navController.navigate("auto_dialer/" + leads.joinToString(",") { it.id.toString() })
                }

                // A rep with a saved session but no work-line choice yet - either brand new,
                // or one who logged in before this gate existed - lands on the choice screen
                // before anything else, same as a fresh login does.
                fun postLoginDestination() = if (session.workLineChosen) "dashboard" else "choose_work_line"

                Box(modifier = Modifier.fillMaxSize()) {
                    NavHost(
                        navController = navController,
                        startDestination = if (session.token != null) postLoginDestination() else "login",
                    ) {
                        composable("login") {
                            LoginScreen(
                                session = session,
                                onLoggedIn = {
                                    ReminderDigestScheduler.schedule(applicationContext)
                                    NewLeadsScheduler.schedule(applicationContext)
                                    // Signing in on a new phone, or back in after a sign-out,
                                    // brings the rep's own follow-ups back with them.
                                    session.token?.let { token ->
                                        appScope.launch { FollowUpSync.restore(applicationContext, token) }
                                    }
                                    navController.navigate(postLoginDestination()) {
                                        popUpTo("login") { inclusive = true }
                                    }
                                },
                            )
                        }
                        composable("choose_work_line") {
                            ChooseWorkLineScreen(
                                session = session,
                                onChosen = {
                                    navController.navigate("dashboard") {
                                        popUpTo("choose_work_line") { inclusive = true }
                                    }
                                },
                            )
                        }
                        composable("dashboard") {
                            DashboardShell(selectedTab = DashboardTab.HOME, onTabSelected = ::goToTab) { padding ->
                                DashboardScreen(
                                    session = session,
                                    onStartAutoDialer = ::openAutoDialer,
                                    onNavigateToLeads = { goToTab(DashboardTab.LEADS) },
                                    onOpenReport = { navController.navigate("daily_report") },
                                    // Ignores "لاحقاً": the rep is asking for it now.
                                    onCheckUpdate = {
                                        appScope.launch {
                                            val update = ApiClient.checkForUpdate()
                                            if (update != null && update.versionCode > BuildConfig.VERSION_CODE) {
                                                updateInfo = update
                                            } else {
                                                snackbarHostState.showSnackbar(
                                                    if (update == null) "مقدرناش نتأكد دلوقتي - جرّب تاني" else "انت على أحدث نسخة (${BuildConfig.VERSION_NAME})",
                                                )
                                            }
                                        }
                                    },
                                    onLogout = {
                                        navController.navigate("login") {
                                            popUpTo("dashboard") { inclusive = true }
                                        }
                                    },
                                    modifier = Modifier.padding(padding),
                                )
                            }
                        }
                        composable("leads_tab") {
                            DashboardShell(selectedTab = DashboardTab.LEADS, onTabSelected = ::goToTab) { padding ->
                                LeadsScreen(
                                    session = session,
                                    onCallLead = ::openCallResult,
                                    onStartAutoDialer = ::openAutoDialer,
                                    onOpenHistory = { navController.navigate("lead_history") },
                                    onOpenLeadId = { leadId -> navController.navigate("call_result/$leadId") },
                                    // From "عندك شغل مستني": the tab opens on what is due now, not on everything.
                                    onOpenFollowUps = { tab -> navController.navigate("followups/${tab.name}?due=true") },
                                    modifier = Modifier.padding(padding),
                                )
                            }
                        }
                        composable("calls_tab") {
                            DashboardShell(selectedTab = DashboardTab.CALLS, onTabSelected = ::goToTab) { padding ->
                                CallsScreen(
                                    session = session,
                                    // Each summary row opens the full list already on its own
                                    // tab, so a rep who taps "محدش كلمها" lands on those leads
                                    // rather than on tab one with the filter still to set.
                                    onOpenFollowUps = { tab -> navController.navigate("followups/${tab.name}") },
                                    onOpenLead = { leadId -> navController.navigate("call_result/$leadId") },
                                    modifier = Modifier.padding(padding),
                                )
                            }
                        }
                        composable(
                            "call_result/{leadId}",
                            arguments = listOf(navArgument("leadId") { type = NavType.IntType }),
                        ) { entry ->
                            val leadId = entry.arguments?.getInt("leadId") ?: return@composable
                            ResolvedLeads(session = session, ids = listOf(leadId)) { leads ->
                                CallResultScreen(
                                    session = session,
                                    lead = leads.first(),
                                    onDone = { navController.popBackStack() },
                                )
                            }
                        }
                        composable(
                            "auto_dialer/{leadIds}",
                            arguments = listOf(navArgument("leadIds") { type = NavType.StringType }),
                        ) { entry ->
                            val ids = entry.arguments?.getString("leadIds").orEmpty()
                                .split(",").mapNotNull { it.trim().toIntOrNull() }
                            ResolvedLeads(session = session, ids = ids) { leads ->
                                AutoDialerScreen(
                                    session = session,
                                    leads = leads,
                                    onFinished = { navController.popBackStack() },
                                )
                            }
                        }
                        composable(
                            "followups/{tab}?due={due}",
                            arguments = listOf(
                                navArgument("tab") { type = NavType.StringType },
                                navArgument("due") { type = NavType.BoolType; defaultValue = false },
                            ),
                        ) { entry ->
                            // The tab travels in the route rather than in an Activity-level
                            // variable, so process death restores the rep where they were.
                            val tab = entry.arguments?.getString("tab")
                                ?.let { name -> FollowUpTab.entries.firstOrNull { it.name == name } }
                                ?: FollowUpTab.SCHEDULED
                            FollowUpsScreen(
                                session = session,
                                initialTab = tab,
                                dueOnly = entry.arguments?.getBoolean("due") ?: false,
                                onBack = { navController.popBackStack() },
                                onOpenLead = { leadId -> navController.navigate("call_result/$leadId") },
                            )
                        }
                        composable("lead_history") {
                            LeadHistoryScreen(
                                session = session,
                                onBack = { navController.popBackStack() },
                                // A reopened lead is on the rep's list again, so the ordinary lead screen takes it from here.
                                onOpenLead = { leadId -> navController.navigate("call_result/$leadId") },
                            )
                        }
                        composable("daily_report") {
                            // Reached from the home screen, so the home tab stays lit.
                            DashboardShell(selectedTab = DashboardTab.HOME, onTabSelected = ::goToTab) { padding ->
                                DailyReportScreen(session = session, modifier = Modifier.padding(padding))
                            }
                        }
                    }

                    SnackbarHost(hostState = snackbarHostState, modifier = Modifier.align(Alignment.BottomCenter))
                }
            }
        }
    }

    private fun createReminderChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            REMINDER_CHANNEL_ID,
            "متابعات مجدولة",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply { description = "تنبيهات مواعيد الاتصال بالعملاء" }
        manager.createNotificationChannel(channel)
    }
}

private fun sameHost(url: String, baseUrl: String): Boolean {
    val a = runCatching { Uri.parse(url).host }.getOrNull() ?: return false
    val b = runCatching { Uri.parse(baseUrl).host }.getOrNull() ?: return false
    return a.equals(b, ignoreCase = true)
}

/**
 * Turns lead ids from a route into the leads themselves - straight from [LeadCache] when
 * the list that produced them is still in memory, otherwise by refetching after process
 * death. Ids the server no longer returns (the lead was closed or reassigned in the
 * meantime) are dropped; if none survive, the rep is told rather than shown a blank screen.
 */
@Composable
private fun ResolvedLeads(
    session: SessionStore,
    ids: List<Int>,
    content: @Composable (List<Lead>) -> Unit,
) {
    var leads by remember(ids) {
        val cached = ids.mapNotNull { LeadCache.find(it) }
        mutableStateOf(cached.takeIf { it.isNotEmpty() && it.size == ids.size })
    }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }

    LaunchedEffect(ids, attempt) {
        if (leads != null) return@LaunchedEffect
        val token = session.token ?: return@LaunchedEffect
        try {
            // The list carries only open leads and those finished this week; a lead opened
            // from the history - "تم الكشف" from a fortnight ago, still the rep's - is not
            // on it, and was answered "مبقاش في قايمتك" though it never left. Whatever the
            // list does not have is fetched by id, which asks only who holds it.
            val byId = ApiClient.getLeads(token).associateBy { it.id }.toMutableMap()
            for (id in ids) {
                if (byId[id] == null) runCatching { ApiClient.getLead(token, id) }.getOrNull()?.let { byId[id] = it }
            }
            val resolved = ids.mapNotNull { byId[it] }
            if (resolved.isEmpty()) error = "الليد ده مبقاش في قايمتك" else leads = resolved
        } catch (e: Exception) {
            error = arabicErrorMessage(e, "تعذر تحميل بيانات الليد")
        }
    }

    val resolved = leads
    when {
        resolved != null -> content(resolved)
        error != null -> Box(modifier = Modifier.fillMaxSize()) {
            ErrorView(message = error!!, onRetry = { error = null; attempt += 1 })
        }
        else -> Box(modifier = Modifier.fillMaxSize()) { LoadingView() }
    }
}
