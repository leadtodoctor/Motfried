package com.leadtodoctor.sales.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.CallMade
import androidx.compose.material.icons.automirrored.filled.CallMissed
import androidx.compose.material.icons.automirrored.filled.CallReceived
import androidx.compose.material.icons.filled.AccessTime
import androidx.compose.material.icons.filled.EventAvailable
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.SimCard
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.CallLogRepository
import com.leadtodoctor.sales.data.DailyCallStats
import com.leadtodoctor.sales.data.PhoneLine
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.data.WorkLineRepository
import com.leadtodoctor.sales.dialer.RingTimeTracker
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val CLOCK_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")

/**
 * The "النشاط" tab, restyled into the reference design's visual language. Every figure
 * and the permission/work-line handling underneath are unchanged from before - this is
 * the same real call-log-derived report, just no longer wearing default Material colors.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DailyReportScreen(session: SessionStore, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var stats by remember { mutableStateOf<DailyCallStats?>(null) }
    var ringTotal by remember { mutableStateOf(0L) }
    var ringSamples by remember { mutableStateOf(0) }
    var hasPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) ==
                PackageManager.PERMISSION_GRANTED,
        )
    }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    var workLineId by remember { mutableStateOf(session.workLineAccountId) }
    var workLineLabel by remember { mutableStateOf(session.workLineLabel) }
    var lineChosen by remember { mutableStateOf(session.workLineChosen) }
    var showLinePicker by remember { mutableStateOf(false) }
    // The chosen line stopped matching anything the phone records. Everything is being
    // counted instead, which is safe but wrong, and the rep is the only one who can say
    // which line is theirs now - so the banner says so and offers the picker.
    var lineStale by remember { mutableStateOf(false) }
    // From the server rather than the call log: a booking is a fact the app recorded, not
    // one the phone can see. Null until it arrives, and left null when it cannot - the
    // report is the phone's first and does not wait on the network.
    var bookingsToday by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) {
        val token = session.token ?: return@LaunchedEffect
        bookingsToday = runCatching { ApiClient.getBookingsMadeToday(token) }.getOrNull()
    }
    var availableLines by remember { mutableStateOf<List<PhoneLine>>(emptyList()) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted -> hasPermission = granted }

    LaunchedEffect(hasPermission, workLineId, lineChosen) {
        if (!hasPermission) return@LaunchedEffect
        loading = true
        error = null
        try {
            // Both are CallLog provider scans - kept off the main thread.
            availableLines = withContext(Dispatchers.IO) { WorkLineRepository.getAvailableLines(context) }
            lineStale = withContext(Dispatchers.IO) { CallLogRepository.isWorkLineStale(context, session) }
            // effectiveWorkLine reads the same choice as workLineId (the picker writes both)
            // and adds the one fallback for devices that never fill PHONE_ACCOUNT_ID.
            val today = withContext(Dispatchers.IO) {
                CallLogRepository.getTodayStats(context, CallLogRepository.effectiveWorkLine(context, session))
            }
            RingTimeTracker.today(context).let { (total, samples) ->
                ringTotal = total
                ringSamples = samples
            }
            stats = today
            val token = session.token
            if (token != null) {
                val dateStr = Instant.now().atZone(ZoneId.systemDefault()).toLocalDate()
                    .format(DateTimeFormatter.ISO_LOCAL_DATE)
                ApiClient.postDailyStats(
                    token = token,
                    date = dateStr,
                    answeredCount = today.answeredCount,
                    noAnswerCount = today.noAnswerCount,
                    talkSeconds = today.talkSeconds,
                    activeWorkSeconds = today.activeWorkSeconds,
                    workStartAtIsoUtc = today.workStartAt?.let { Instant.ofEpochMilli(it).toString() },
                    workEndAtIsoUtc = today.workEndAt?.let { Instant.ofEpochMilli(it).toString() },
                    incomingCount = today.incomingCount,
                    outgoingCount = today.outgoingCount,
                    missedCount = today.missedCount,
                    incomingTalkSeconds = today.incomingTalkSeconds,
                    ringSecondsTotal = ringTotal,
                    ringSampleCount = ringSamples,
                )
            }
        } catch (e: Exception) {
            error = "تعذر رفع التقرير للسيرفر (البيانات المحلية لسه ظاهرة)"
        } finally {
            loading = false
        }
    }

    Box(modifier = modifier.fillMaxSize().background(DashboardPalette.Background)) {
        Column(modifier = Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
            Column(modifier = Modifier.padding(top = 20.dp, bottom = 16.dp)) {
                Text("التقرير اليومي", color = DashboardPalette.Foreground, fontWeight = FontWeight.ExtraBold, fontSize = 26.sp)
                Text("من سجل مكالماتك الحقيقي", color = DashboardPalette.MutedForeground, fontSize = 13.sp)
            }

            when {
                !hasPermission -> Column(
                    modifier = Modifier.fillMaxWidth().padding(top = 40.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        "محتاجين إذن قراءة سجل المكالمات عشان نحسب التقرير",
                        color = DashboardPalette.MutedForeground,
                        fontSize = 14.sp,
                        modifier = Modifier.padding(bottom = 20.dp),
                    )
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(18.dp))
                            .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                            .pressScale()
                            .clickable { permissionLauncher.launch(Manifest.permission.READ_CALL_LOG) }
                            .padding(horizontal = 24.dp, vertical = 14.dp),
                    ) {
                        Text("إعطاء الإذن", color = DashboardPalette.PrimaryForeground, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    }
                }
                loading -> Box(Modifier.fillMaxWidth().padding(top = 60.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = DashboardPalette.Primary)
                }
                stats != null -> {
                    val s = stats!!
                    WorkLineBanner(
                        chosen = lineChosen,
                        label = workLineLabel,
                        stale = lineStale,
                        onChoose = { showLinePicker = true },
                    )
                    LazyVerticalGrid(
                        columns = GridCells.Fixed(2),
                        contentPadding = PaddingValues(vertical = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.weight(1f, fill = false),
                    ) {
                        items(
                            buildList {
                                add(Triple(Icons.AutoMirrored.Filled.CallMade, "صادرة", s.outgoingCount.toString()))
                                add(Triple(Icons.AutoMirrored.Filled.CallReceived, "واردة", s.incomingCount.toString()))
                                add(Triple(Icons.AutoMirrored.Filled.CallMissed, "فايتة", s.missedCount.toString()))
                                add(Triple(Icons.AutoMirrored.Filled.CallMade, "تم الرد", s.answeredCount.toString()))
                                add(Triple(Icons.Default.AccessTime, "وقت الكلام", formatDuration(s.talkSeconds)))
                                add(Triple(Icons.Default.Schedule, "ساعات العمل الفعلية", formatDuration(s.activeWorkSeconds)))
                                add(Triple(Icons.Default.EventAvailable, "حجوزات اتعملت النهاردة", bookingsToday?.toString() ?: "…"))
                                add(
                                    Triple(
                                        Icons.Default.Schedule,
                                        if (ringSamples > 0) "متوسط الرنين ($ringSamples مكالمة)" else "متوسط الرنين",
                                        if (ringSamples > 0) "${ringTotal / ringSamples} ث" else "لسه مفيش",
                                    ),
                                )
                            },
                        ) { (icon, label, value) -> ReportStatCard(icon, label, value) }
                    }

                    Text(
                        "متوسط الرنين بيتحسب من مكالمات الاتصال التلقائي بس — سجل المكالمات في الموبايل مش بيسجل مدة الرنة.",
                        color = DashboardPalette.MutedForeground,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(bottom = 12.dp),
                    )

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                            .pressScale()
                            .clickable { copyToClipboard(context, "تقرير اليوم", buildReportMessage(s, ringTotal, ringSamples, bookingsToday)) }
                            .padding(vertical = 13.dp),
                        horizontalArrangement = Arrangement.Center,
                    ) {
                        Text("نسخ تقرير اليوم", color = DashboardPalette.PrimaryForeground, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    }

                    error?.let {
                        Text(it, color = DashboardPalette.Destructive, fontSize = 12.sp, modifier = Modifier.padding(bottom = 12.dp))
                    }
                }
            }
        }

        if (showLinePicker) {
            WorkLinePickerDialog(
                lines = availableLines,
                selectedId = workLineId,
                onPick = { line ->
                    workLineId = line?.accountId
                    workLineLabel = line?.label
                    session.workLineAccountId = line?.accountId
                    session.workLineLabel = line?.label
                    session.workLineChosen = true
                    lineChosen = true
                    // The staleness answer is cached for a few minutes; the new line has
                    // to be judged now, not on the old one's verdict.
                    CallLogRepository.forgetWorkLineProbe()
                    lineStale = false
                    showLinePicker = false
                },
                onDismiss = { showLinePicker = false },
            )
        }
    }
}

/**
 * The work line, and the one place in the app it can be changed.
 *
 * It used to be a one-time, permanent choice with no "غيّر" anywhere - and a chosen line
 * is only a raw `PHONE_ACCOUNT_ID` the OEM is free to renumber. When a SIM re-seat or a
 * mis-tap left it matching nothing, every call stopped counting *and* stopped reaching the
 * server as call evidence, for good, with no way out but wiping the app's data. So the
 * choice is changeable now, and [stale] says out loud when the phone no longer knows the
 * line the rep picked.
 */
@Composable
private fun WorkLineBanner(chosen: Boolean, label: String?, stale: Boolean, onChoose: () -> Unit) {
    val alarming = !chosen || stale
    val tint = if (alarming) DashboardPalette.Warning else DashboardPalette.MutedForeground
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(if (alarming) DashboardPalette.Warning.copy(alpha = 0.12f) else DashboardPalette.Surface)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Default.SimCard, contentDescription = null, tint = tint)
        Column(modifier = Modifier.weight(1f).padding(start = 12.dp)) {
            Text(
                when {
                    !chosen -> "اختار خط الشغل"
                    stale -> "خط الشغل اتغيّر"
                    else -> "خط الشغل"
                },
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = DashboardPalette.Foreground,
            )
            Text(
                when {
                    !chosen -> "من غير خط، بنحسب كل المكالمات من كل الخطوط"
                    stale -> "الخط اللي اخترته (${label ?: "خط الشغل"}) مبقاش عليه أي مكالمة - بنحسب كل الخطوط دلوقتي. اختار الخط الصح."
                    else -> label ?: "كل الخطوط"
                },
                fontSize = 11.sp,
                color = DashboardPalette.MutedForeground,
            )
        }
        Text(
            if (chosen) "غيّر" else "حدد",
            color = DashboardPalette.Primary,
            fontWeight = FontWeight.SemiBold,
            fontSize = 13.sp,
            modifier = Modifier.clickable(onClick = onChoose),
        )
    }
}

@Composable
private fun WorkLinePickerDialog(
    lines: List<PhoneLine>,
    selectedId: String?,
    onPick: (PhoneLine?) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = DashboardPalette.Surface,
        titleContentColor = DashboardPalette.Foreground,
        textContentColor = DashboardPalette.MutedForeground,
        title = { Text("اختار خط الشغل") },
        text = {
            Column {
                Text(
                    "هيتحسب في تقريرك المكالمات اللي من الخط ده بس.",
                    fontSize = 12.sp,
                    modifier = Modifier.padding(bottom = 12.dp),
                )
                if (lines.isEmpty()) {
                    Text("مفيش مكالمات في السجل عشان نحدد منها الخطوط.")
                }
                val radioColors = RadioButtonDefaults.colors(selectedColor = DashboardPalette.Primary)
                lines.forEach { line ->
                    Row(
                        modifier = Modifier.fillMaxWidth().clickable { onPick(line) }.padding(vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = line.accountId == selectedId, onClick = { onPick(line) }, colors = radioColors)
                        Column(modifier = Modifier.padding(start = 4.dp)) {
                            Text(line.label, fontSize = 14.sp, color = DashboardPalette.Foreground)
                            Text("${line.recentCallCount} مكالمة آخر 30 يوم", fontSize = 11.sp, color = DashboardPalette.MutedForeground)
                        }
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth().clickable { onPick(null) }.padding(vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(selected = selectedId == null, onClick = { onPick(null) }, colors = radioColors)
                    Text("كل الخطوط", modifier = Modifier.padding(start = 4.dp), color = DashboardPalette.Foreground)
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("تمام", color = DashboardPalette.Primary) } },
    )
}

@Composable
private fun ReportStatCard(icon: ImageVector, label: String, value: String) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(DashboardPalette.Surface)
            .padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier.size(36.dp).clip(CircleShape).background(DashboardPalette.Primary.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = DashboardPalette.Primary, modifier = Modifier.size(18.dp))
        }
        Text(value, fontSize = 17.sp, fontWeight = FontWeight.ExtraBold, color = DashboardPalette.Foreground, modifier = Modifier.padding(top = 10.dp))
        Text(label, fontSize = 11.sp, color = DashboardPalette.MutedForeground)
    }
}

/**
 * The whole report as one block of text, ready to paste into WhatsApp or wherever the
 * daily report goes - built from the same call-log-derived numbers already on screen, so
 * it can never say something the stat cards do not. workStartAt/workEndAt come from the
 * first and last call of the day, which is the closest this app can get to "clocked in" /
 * "clocked out" without the rep ever having to type a time by hand.
 */
private fun buildReportMessage(stats: DailyCallStats, ringTotal: Long, ringSamples: Int, bookingsToday: Int? = null): String {
    val start = stats.workStartAt?.let { formatClockTime(it) } ?: "لسه ماشتغلش"
    val end = stats.workEndAt?.let { formatClockTime(it) } ?: "لسه شغال"
    return buildString {
        appendLine("تقرير اليوم")
        appendLine("بداية الشغل: $start")
        appendLine("قفل الشغل: $end")
        appendLine("مكالمات صادرة: ${stats.outgoingCount}")
        appendLine("مكالمات واردة: ${stats.incomingCount}")
        appendLine("مكالمات فايتة: ${stats.missedCount}")
        appendLine("تم الرد: ${stats.answeredCount}")
        appendLine("وقت الكلام: ${formatDuration(stats.talkSeconds)}")
        bookingsToday?.let { appendLine("حجوزات اتعملت النهاردة: $it") }
        append("ساعات العمل الفعلية: ${formatDuration(stats.activeWorkSeconds)}")
        if (ringSamples > 0) {
            append("\nمتوسط الرنين: ${ringTotal / ringSamples} ث")
        }
    }
}

private fun formatClockTime(millis: Long): String =
    Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault()).format(CLOCK_FORMAT)

private fun formatDuration(totalSeconds: Long): String {
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    return when {
        hours > 0 -> "${hours}س ${minutes}د ${seconds}ث"
        minutes > 0 -> "${minutes}د ${seconds}ث"
        else -> "${seconds}ث"
    }
}
