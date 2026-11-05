package com.leadtodoctor.sales.ui.screens

import androidx.compose.foundation.Canvas
import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.leadtodoctor.sales.BuildConfig
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.CallMade
import androidx.compose.material.icons.automirrored.filled.CallMissed
import androidx.compose.material.icons.automirrored.filled.CallReceived
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.automirrored.filled.TrendingUp
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.CallLogRepository
import com.leadtodoctor.sales.data.DialQueue
import com.leadtodoctor.sales.data.DailyStatsSync
import com.leadtodoctor.sales.data.DailyTarget
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.LeadCache
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import com.leadtodoctor.sales.data.LeadStatus
import com.leadtodoctor.sales.data.Logout
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.data.statusColor
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Bottom tab destinations, matching the reference design 1:1. Only "لوحة التحكم" renders
 * new content here - the other four hand off to the app's existing, already-working
 * screens rather than re-implementing proven claim/reminder/report logic a second time.
 */
/**
 * Three tabs. There were five: the dialer had a tab of its own although the leads tab
 * already dials whatever it shows, and the daily report had one although the home screen
 * already carries the day's numbers. Two more places to look for the same thing is what a
 * rep meant by "الزراير في كل حتة".
 */
enum class DashboardTab(val label: String) {
    HOME("الرئيسية"),
    LEADS("الليدز"),
    CALLS("المتابعات"),
}

/**
 * The persistent bottom navigation chrome from the reference design, reused by every
 * tab's own top-level destination so the bar (and its selected state) stays on screen
 * across all five, matching the reference exactly rather than only appearing on Home.
 */
@Composable
fun DashboardShell(
    selectedTab: DashboardTab,
    onTabSelected: (DashboardTab) -> Unit,
    content: @Composable (PaddingValues) -> Unit,
) {
    Scaffold(
        containerColor = DashboardPalette.Background,
        bottomBar = {
            NavigationBar(containerColor = DashboardPalette.Surface, tonalElevation = 0.dp) {
                DashboardTab.entries.forEach { tab ->
                    val icon = when (tab) {
                        DashboardTab.HOME -> Icons.AutoMirrored.Filled.TrendingUp
                        DashboardTab.LEADS -> Icons.Default.Download
                        DashboardTab.CALLS -> Icons.Default.Phone
                    }
                    NavigationBarItem(
                        selected = tab == selectedTab,
                        onClick = { onTabSelected(tab) },
                        icon = { Icon(icon, contentDescription = tab.label) },
                        label = { Text(tab.label, fontSize = 10.sp) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = DashboardPalette.Primary,
                            selectedTextColor = DashboardPalette.Primary,
                            unselectedIconColor = DashboardPalette.MutedForeground,
                            unselectedTextColor = DashboardPalette.MutedForeground,
                            indicatorColor = DashboardPalette.Surface,
                        ),
                    )
                }
            }
        },
    ) { padding -> content(padding) }
}

/**
 * The dashboard tab's content, ported from the reference design exactly (layout, cards,
 * ring, bar chart, activity list, gradient buttons) with every number wired to this
 * rep's real data instead of the mockup's fixed sample numbers.
 */
@Composable
fun DashboardScreen(
    session: SessionStore,
    onStartAutoDialer: (List<Lead>) -> Unit,
    onNavigateToLeads: () -> Unit,
    onLogout: () -> Unit,
    onCheckUpdate: () -> Unit = {},
    onOpenReport: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current

    // Android 13+ only shows notifications once the rep has said yes; asked here, on the
    // first screen after login, so the new-leads and reminder alerts can actually appear.
    val notificationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    val userName = session.userName ?: ""
    var leadsState by remember {
        mutableStateOf<LoadState<List<Lead>>>(LeadCache.all.takeIf { it.isNotEmpty() }?.toLoadState() ?: LoadState.Loading)
    }
    var reloadKey by remember { mutableIntStateOf(0) }
    var answeredToday by remember { mutableStateOf(0) }
    var totalToday by remember { mutableStateOf(0) }
    var talkMinutesToday by remember { mutableStateOf(0) }
    var outboundTalkMinutesToday by remember { mutableStateOf(0) }
    var targetCallsToday by remember { mutableStateOf(0) }
    var weekly by remember { mutableStateOf<List<CallLogRepository.DayCallCount>>(emptyList()) }
    var target by remember { mutableStateOf<DailyTarget?>(null) }
    var targetFailed by remember { mutableStateOf(false) }

    suspend fun reload() {
        val token = session.token ?: return
        // Network and the call-log scans all at once; each lands on screen as it arrives.
        // They used to run in sequence, and the home screen waited for the slowest.
        coroutineScope {
            launch {
                leadsState = try {
                    ApiClient.getLeads(token).toLoadState()
                } catch (e: Exception) {
                    if (leadsState is LoadState.Data) leadsState else LoadState.Error(arabicErrorMessage(e, "تعذر تحميل قائمة العملاء"))
                }
            }
            launch {
                // The target is what the card measures against; a failed fetch just leaves
                // the card as it was rather than showing a wrong goal.
                try {
                    target = ApiClient.getMyTarget(token)
                    targetFailed = false
                } catch (_: Exception) {
                    targetFailed = target == null
                }
            }
            if (hasCallLogPermission(context)) {
                launch {
                    // Six CallLog queries - never on the main thread. Work-line calls only,
                    // same rule as every other call-log surface.
                    val (stats, counts) = withContext(Dispatchers.IO) {
                        val line = CallLogRepository.effectiveWorkLine(context, session)
                        CallLogRepository.getTodayStats(context, line) to
                            CallLogRepository.getRecentDailyCounts(context, workLineAccountId = line)
                    }
                    // The target is judged on every call on the work line, both directions
                    // - that is what the admin asked for and what the server scores. The two
                    // tiles beside it are the rep's own dialling: an incoming call the rep
                    // picked up is not a call they made, and it was inflating "معدل الرد".
                    targetCallsToday = (stats.answeredCount + stats.noAnswerCount - stats.missedCount).coerceAtLeast(0)
                    answeredToday = (stats.answeredCount - stats.incomingCount).coerceAtLeast(0)
                    totalToday = answeredToday + (stats.noAnswerCount - stats.missedCount).coerceAtLeast(0)
                    talkMinutesToday = (stats.talkSeconds / 60).toInt()
                    outboundTalkMinutesToday = ((stats.talkSeconds - stats.incomingTalkSeconds).coerceAtLeast(0) / 60).toInt()
                    weekly = counts
                    // The server judges the day's badge on this report, so it goes up every
                    // time the home screen is looked at - in the background, never holding
                    // the screen for it.
                    CoroutineScope(Dispatchers.IO).launch { DailyStatsSync.push(context, session, stats) }
                }
            }
        }
    }

    LaunchedEffect(reloadKey) { reload() }

    val leads = leadsState.dataOrNull.orEmpty()
    // Only what the server says to call now; "wait until tomorrow" and scheduled
    // follow-ups stay out of the queue.
    val queue = DialQueue.split(leads)
    val callPermission = rememberCallPermission { if (queue.callNow.isNotEmpty()) onStartAutoDialer(queue.callNow) }

    CallPermissionDeniedDialog(visible = callPermission.denied, onDismiss = callPermission.dismissDenied)

    val reachPct = if (totalToday > 0) (answeredToday * 100) / totalToday else 0
    val maxWeekly = (weekly.maxOfOrNull { it.count } ?: 0).coerceAtLeast(1)

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(DashboardPalette.Background)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 20.dp, bottom = 20.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column {
                if (userName.isNotBlank()) {
                    Text("أهلاً بيك، $userName", color = DashboardPalette.Primary, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                }
                Text(
                    "لوحة تحكم السيلز",
                    color = DashboardPalette.Foreground,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 26.sp,
                )
            }
            // Not part of the reference design - it has no account chrome at all - but a
            // real signed-in app cannot ship with no way to sign out, so this is added
            // rather than silently dropping a feature every other screen already had.
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(DashboardPalette.SurfaceAlt)
                    .clickable(role = Role.Button) {
                        Logout.perform(context, session, notifyServer = true)
                        onLogout()
                    },
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = "خروج", tint = DashboardPalette.MutedForeground, modifier = Modifier.size(18.dp))
            }
        }

        // The day's target, above the tiles it is measured from.
        TargetCard(target = target, targetFailed = targetFailed, calls = targetCallsToday, minutes = talkMinutesToday, modifier = Modifier.padding(bottom = 20.dp))

        Text("التقدّم اليومي", fontWeight = FontWeight.Bold, fontSize = 17.sp, color = DashboardPalette.Foreground)
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            StatTile(
                modifier = Modifier.weight(1f),
                label = "مكالماتك النهاردة",
                sub = "صادر: رد / الكل",
                content = { RingStat(pct = reachPct, valueLabel = "$answeredToday/$totalToday") },
            )
            StatTile(
                modifier = Modifier.weight(1f),
                label = "دقايق الكلام",
                sub = "في مكالماتك الصادرة",
                content = { IconIndicator(icon = Icons.Default.Schedule, tint = DashboardPalette.Primary) },
                value = "$outboundTalkMinutesToday د",
            )
            StatTile(
                modifier = Modifier.weight(1f),
                label = "معدل الرد",
                sub = "من مكالماتك الصادرة",
                content = { IconIndicator(icon = Icons.AutoMirrored.Filled.TrendingUp, tint = DashboardPalette.Success) },
                value = "$reachPct%",
            )
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(DashboardPalette.Surface)
                .padding(16.dp),
        ) {
            Text("نشاط المكالمات", fontWeight = FontWeight.Bold, fontSize = 17.sp, color = DashboardPalette.Foreground)
            Text("أداء الأسبوع", fontSize = 12.sp, color = DashboardPalette.MutedForeground)
            Row(
                modifier = Modifier.fillMaxWidth().height(150.dp).padding(top = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.Bottom,
            ) {
                weekly.forEach { day ->
                    val best = day.count == maxWeekly && day.count > 0
                    Column(
                        modifier = Modifier.weight(1f),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Bottom,
                    ) {
                        Text("${day.count}", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Foreground)
                        Box(
                            modifier = Modifier
                                .padding(top = 6.dp)
                                .fillMaxWidth()
                                .height((day.count.toFloat() / maxWeekly * 92).dp.coerceAtLeast(4.dp))
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (best) DashboardPalette.Success else DashboardPalette.Primary.copy(alpha = 0.85f)),
                        )
                        Text(day.label, fontSize = 11.sp, color = DashboardPalette.MutedForeground, modifier = Modifier.padding(top = 6.dp))
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 24.dp, bottom = 12.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text("آخر نشاط", fontWeight = FontWeight.Bold, fontSize = 17.sp, color = DashboardPalette.Foreground)
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            when (val s = leadsState) {
                LoadState.Loading -> Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = DashboardPalette.Primary, modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                }
                is LoadState.Error -> ErrorView(
                    message = s.messageAr,
                    onRetry = { leadsState = LoadState.Loading; reloadKey += 1 },
                    modifier = Modifier.padding(top = 0.dp),
                )
                LoadState.Empty -> Text("مفيش نشاط لسه النهاردة", color = DashboardPalette.MutedForeground, fontSize = 13.sp)
                is LoadState.Data -> s.value.take(3).forEach { lead -> RecentActivityRow(lead) }
            }
        }

        // One door: the leads tab is where pulling a batch, dialling the list and every
        // filter already live, so the home screen points there instead of offering half
        // of each again.
        GradientActionButton(
            modifier = Modifier.fillMaxWidth().padding(top = 24.dp),
            icon = Icons.Default.Phone,
            label = if (queue.callNow.isNotEmpty()) "ابدأ شغل النهاردة — ${queue.callNow.size} ليد مستنيين" else "ابدأ شغل النهاردة",
            onClick = onNavigateToLeads,
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 10.dp, bottom = 20.dp)
                .clip(RoundedCornerShape(14.dp))
                .clickable(role = Role.Button, onClick = onOpenReport)
                .padding(vertical = 10.dp),
            horizontalArrangement = Arrangement.Center,
        ) {
            Text("التقرير اليومي الكامل ←", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Primary)
        }

        // The build in hand, and a way to ask for a newer one - for a rep who tapped
        // "لاحقاً" on the update and now wants it after all.
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 28.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(DashboardPalette.Surface)
                .clickable(role = Role.Button, onClick = onCheckUpdate)
                .padding(vertical = 12.dp, horizontal = 14.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("نسخة التطبيق ${BuildConfig.VERSION_NAME}", fontSize = 12.sp, color = DashboardPalette.MutedForeground)
            Text("تحقق من التحديث", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Primary)
        }
    }
}

@Composable
private fun StatTile(
    modifier: Modifier = Modifier,
    label: String,
    sub: String,
    value: String? = null,
    content: @Composable () -> Unit,
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(DashboardPalette.Surface)
            .padding(vertical = 12.dp, horizontal = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(label, fontSize = 11.sp, fontWeight = FontWeight.Medium, color = DashboardPalette.MutedForeground)
        Box(modifier = Modifier.padding(vertical = 8.dp)) { content() }
        Text(value ?: "", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = DashboardPalette.Foreground)
        Text(sub, fontSize = 11.sp, color = DashboardPalette.MutedForeground)
    }
}

@Composable
private fun IconIndicator(icon: androidx.compose.ui.graphics.vector.ImageVector, tint: Color) {
    Box(
        modifier = Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(tint.copy(alpha = 0.12f)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
    }
}

/**
 * The ring from the reference design, drawn directly rather than an icon - it is itself
 * the data. Self-contained in its own Column: the caller (StatTile) hosts this inside a
 * plain Box, which stacks children on top of each other rather than flowing them, so the
 * ring and its value label have to arrange themselves rather than relying on the parent.
 */
@Composable
private fun RingStat(pct: Int, valueLabel: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(modifier = Modifier.size(56.dp), contentAlignment = Alignment.Center) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val stroke = 5.dp.toPx()
                drawArc(
                    color = DashboardPalette.SurfaceAlt,
                    startAngle = -90f,
                    sweepAngle = 360f,
                    useCenter = false,
                    style = Stroke(width = stroke, cap = StrokeCap.Round),
                    size = Size(size.width - stroke, size.height - stroke),
                    topLeft = Offset(stroke / 2, stroke / 2),
                )
                drawArc(
                    color = DashboardPalette.Success,
                    startAngle = -90f,
                    sweepAngle = 360f * (pct / 100f),
                    useCenter = false,
                    style = Stroke(width = stroke, cap = StrokeCap.Round),
                    size = Size(size.width - stroke, size.height - stroke),
                    topLeft = Offset(stroke / 2, stroke / 2),
                )
            }
            Text("$pct%", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = DashboardPalette.Foreground)
        }
        Text(valueLabel, fontSize = 10.sp, color = DashboardPalette.MutedForeground)
    }
}

@Composable
private fun RecentActivityRow(lead: Lead) {
    val status = LeadStatus.fromKey(lead.status)
    val tint = statusColor(status)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(DashboardPalette.Surface)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(40.dp).clip(CircleShape).background(tint.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) {
            val icon = when (status) {
                LeadStatus.NOT_INTERESTED, LeadStatus.UNREACHABLE -> Icons.AutoMirrored.Filled.CallMissed
                LeadStatus.NO_ANSWER, LeadStatus.NEW -> Icons.AutoMirrored.Filled.CallMade
                else -> Icons.AutoMirrored.Filled.CallReceived
            }
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
        }
        Column(modifier = Modifier.weight(1f).padding(start = 12.dp)) {
            Text(lead.name, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Foreground)
            Text(lead.phone, fontSize = 12.sp, color = DashboardPalette.MutedForeground)
        }
        Text(status.label, fontSize = 12.sp, color = tint)
    }
}

@Composable
private fun GradientActionButton(
    modifier: Modifier = Modifier,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    loading: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        modifier = modifier
            .alpha(if (enabled) 1f else 0.5f)
            .clip(RoundedCornerShape(18.dp))
            .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
            .pressScale()
            .clickable(enabled = !loading && enabled, role = Role.Button, onClick = onClick)
            .padding(vertical = 14.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (loading) {
            CircularProgressIndicator(modifier = Modifier.size(16.dp), color = DashboardPalette.PrimaryForeground, strokeWidth = 2.dp)
        } else {
            Icon(icon, contentDescription = null, tint = DashboardPalette.PrimaryForeground, modifier = Modifier.size(16.dp))
        }
        Text(label, color = DashboardPalette.PrimaryForeground, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, modifier = Modifier.padding(start = 8.dp))
    }
}
