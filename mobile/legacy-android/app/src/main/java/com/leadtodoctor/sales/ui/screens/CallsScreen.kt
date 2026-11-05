package com.leadtodoctor.sales.ui.screens

import android.Manifest
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.CallMade
import androidx.compose.material.icons.automirrored.filled.CallMissed
import androidx.compose.material.icons.automirrored.filled.CallReceived
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.CallLogRepository
import com.leadtodoctor.sales.data.CallLogSkipRecord
import com.leadtodoctor.sales.data.CallLogSync
import com.leadtodoctor.sales.data.DailyStatsSync
import com.leadtodoctor.sales.data.FollowUpCounts
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.coroutineScope
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.concurrent.TimeUnit

private enum class CallsTab { REMINDERS, RECENT }

/**
 * What to tell a rep whose calls the server accepted the request for and then discarded.
 *
 * The server names the reason it refused each row, so the advice matches the cause rather
 * than guessing at it: telling a rep to fix a clock that was never wrong sends them to a
 * settings screen, finding nothing out of place, and back with the same problem.
 */
private fun skipMessage(reason: String?): String = when (reason) {
    "future" ->
        "ساعة الموبايل مقدّمة عن الوقت الحقيقي، فالمكالمات اترفضت. افتح إعدادات الموبايل ← التاريخ والوقت، " +
            "وفعّل «الوقت التلقائي»، وبعدين اضغط زرار التحديث هنا تاني."
    "too_old" ->
        "في مكالمات قديمة أوي (أكتر من أسبوعين) والسيرفر مبيقبلهاش. المكالمات الجديدة بتترفع عادي."
    // "malformed"/"rejected" are ours to fix, not the rep's - so the message says what
    // happened and points at the one person who can do something about it.
    else ->
        "في مكالمات السيرفر مقبلهاش. جرّب التحديث تاني، ولو فضلت كلّم الإدارة."
}

/**
 * The "المكالمات" tab, ported from the reference design's two-tab Calls page.
 *
 * "تذكيرات" is a summary of the four follow-up lists rather than a list of its own. It used
 * to be a flat copy of today's bookings, which is exactly how the reported bug hid: leads
 * the server was tracking as overdue had no line on any screen. Four counts that each open
 * the real list beats one list that silently covers a quarter of the work - and it keeps
 * the date filter on the screen that has room for it, instead of nesting a second tab strip
 * under this one.
 *
 * "الأحدث" is this rep's own call log, synced up from the device to the server (see
 * [CallLogSync]) so it survives the rep clearing their device's own call log - real
 * direction (صادرة/واردة/فايتة) and duration per call, with the lead's system name shown
 * wherever the number matches one.
 */
@Composable
fun CallsScreen(
    session: SessionStore,
    onOpenFollowUps: (FollowUpTab) -> Unit,
    /** A logged call to a known lead opens that lead - notes, second number, WhatsApp, the lot. */
    onOpenLead: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tab by remember { mutableStateOf(CallsTab.REMINDERS) }
    var remindersState by remember { mutableStateOf<LoadState<FollowUpCounts>>(LoadState.Loading) }
    var callLogState by remember { mutableStateOf<LoadState<List<ApiClient.RemoteCallLogEntry>>>(LoadState.Loading) }
    var reloadKey by remember { mutableIntStateOf(0) }
    var hasCallLogPermission by remember { mutableStateOf(hasCallLogPermission(context)) }
    var detailEntry by remember { mutableStateOf<ApiClient.RemoteCallLogEntry?>(null) }
    // "The server threw your calls away", remembered from whichever sync hit it - the rep
    // is not looking at the screen when the sync runs, and the cause is theirs to fix.
    var skipRecord by remember { mutableStateOf<CallLogSkipRecord?>(null) }
    // The refresh button's own spinner; the list underneath stays put while it runs.
    var resyncing by remember { mutableStateOf(false) }
    // The number a tap asked to ring, held until the call permission comes back.
    var pendingCallPhone by remember { mutableStateOf<String?>(null) }
    val callPermission = rememberCallPermission { pendingCallPhone?.let { placeCall(context, it) } }

    fun call(phone: String) {
        pendingCallPhone = phone
        callPermission.request()
    }

    val callLog = callLogState.dataOrNull.orEmpty()

    // The line to filter on - the same answer CallLogSync, the dashboard and the daily
    // report use, so every surface agrees on what a "work call" is. Null means every call
    // counts (no line chosen, or the device never records one; see effectiveWorkLine).
    var effectiveLine by remember { mutableStateOf<String?>(null) }
    val visibleCallLog = remember(callLog, effectiveLine) {
        val line = effectiveLine
        if (line == null) callLog else callLog.filter { it.phoneAccountId == line }
    }

    suspend fun loadCallLog(token: String) {
        effectiveLine = withContext(Dispatchers.IO) { CallLogRepository.effectiveWorkLine(context, session) }
        // sync() does its own CallLog scan on the IO dispatcher.
        if (hasCallLogPermission) CallLogSync.sync(context, token, session)
        skipRecord = withContext(Dispatchers.IO) { CallLogSync.lastSkip(context) }
        callLogState = try {
            ApiClient.getRecentCallLog(token).toLoadState()
        } catch (e: Exception) {
            // Whatever synced on a previous, successful load stays on screen.
            if (callLogState is LoadState.Data) callLogState else LoadState.Error(arabicErrorMessage(e, "مقدرناش نجيب سجل المكالمات"))
        }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        hasCallLogPermission = granted
        val token = session.token
        if (granted && token != null) {
            scope.launch { loadCallLog(token) }
        }
    }

    LaunchedEffect(reloadKey) {
        val token = session.token ?: run {
            remindersState = LoadState.Empty
            callLogState = LoadState.Empty
            return@LaunchedEffect
        }
        // The two halves of the screen load side by side instead of one after the other.
        coroutineScope {
            launch {
                remindersState = try {
                    LoadState.Data(ApiClient.getFollowUpCounts(token))
                } catch (e: Exception) {
                    if (remindersState is LoadState.Data) remindersState else LoadState.Error(arabicErrorMessage(e, "مقدرناش نجيب المتابعات"))
                }
            }
            launch { loadCallLog(token) }
        }
    }

    fun retry() {
        remindersState = LoadState.Loading
        callLogState = LoadState.Loading
        reloadKey += 1
    }

    /**
     * The refresh button: re-read the last few days of the phone's log and upload whatever
     * the server is missing, push today's figures again, then reload the list. The rep's
     * way out when a call they made is not on this screen - no diagnosis needed, and the
     * message says whether anything had in fact been missing.
     */
    fun resync() {
        val token = session.token ?: return
        if (resyncing) return
        resyncing = true
        scope.launch {
            val report = runCatching { CallLogSync.resync(context, token, session) }.getOrNull()
            runCatching { DailyStatsSync.pushToday(context, session) }
            loadCallLog(token)
            skipRecord = withContext(Dispatchers.IO) { CallLogSync.lastSkip(context) }
            resyncing = false
            // Every branch says something the rep can act on. "كل مكالماتك متسجلة ✓" used
            // to cover the failures too - the server unreachable, the permission missing,
            // and the batch the server threw away all came back as a zero.
            val message = when {
                report == null || report.uploadFailed -> "مقدرناش نوصل للسيرفر - جرّب تاني"
                report.noPermission -> "محتاجين إذن قراءة سجل المكالمات الأول"
                report.skippedByServer > 0 -> skipMessage(report.skipReason)
                report.newOnServer == 0 -> "كل مكالماتك متسجلة ✓"
                else -> "اتضافت ${report.newOnServer} مكالمة كانت ناقصة ✓"
            }
            Toast.makeText(context, message, Toast.LENGTH_LONG).show()
        }
    }

    CallPermissionDeniedDialog(visible = callPermission.denied, onDismiss = callPermission.dismissDenied)

    Column(modifier = modifier.fillMaxSize().background(DashboardPalette.Background).padding(horizontal = 20.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 20.dp, bottom = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    if (tab == CallsTab.REMINDERS) "تذكيرات المكالمات" else "سجل المكالمات",
                    color = DashboardPalette.Foreground,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 26.sp,
                )
                Text(
                    if (tab == CallsTab.REMINDERS) "كل اللي مستنيك" else "النهاردة",
                    color = DashboardPalette.MutedForeground,
                    fontSize = 13.sp,
                )
            }
            if (tab == CallsTab.RECENT && hasCallLogPermission) {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(DashboardPalette.SurfaceAlt)
                        .clickable(role = Role.Button, enabled = !resyncing) { resync() },
                    contentAlignment = Alignment.Center,
                ) {
                    if (resyncing) {
                        CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = DashboardPalette.Primary)
                    } else {
                        Icon(
                            Icons.Filled.Refresh,
                            contentDescription = "تحديث سجل المكالمات من التليفون",
                            tint = DashboardPalette.Primary,
                            modifier = Modifier.size(22.dp),
                        )
                    }
                }
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(DashboardPalette.SurfaceAlt)
                .padding(4.dp),
        ) {
            listOf(CallsTab.REMINDERS to "تذكيرات", CallsTab.RECENT to "الأحدث").forEach { (t, label) ->
                val selected = t == tab
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(12.dp))
                        .background(if (selected) DashboardPalette.Surface else androidx.compose.ui.graphics.Color.Transparent)
                        .clickable(role = Role.Tab) { tab = t }
                        .padding(vertical = 10.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        label,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (selected) DashboardPalette.Primary else DashboardPalette.MutedForeground,
                    )
                }
            }
        }

        // The server took the request and then threw the calls away. The rep cannot see
        // that anywhere else - the list simply stays short - and the usual cause is the
        // one thing they can fix themselves in half a minute.
        skipRecord?.takeIf { tab == CallsTab.RECENT }?.let { skip ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 12.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(DashboardPalette.Warning.copy(alpha = 0.12f))
                    .padding(14.dp),
            ) {
                Text(
                    "فيه ${skip.count} مكالمة السيرفر مرفضش يسجلها",
                    color = DashboardPalette.Foreground,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    skipMessage(skip.reason),
                    color = DashboardPalette.MutedForeground,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }
        }

        Box(modifier = Modifier.fillMaxSize().padding(top = 16.dp)) {
            when {
                tab == CallsTab.REMINDERS -> when (val s = remindersState) {
                    LoadState.Loading -> CircularProgressIndicator(modifier = Modifier.align(Alignment.Center), color = DashboardPalette.Primary)
                    is LoadState.Error -> ErrorView(message = s.messageAr, onRetry = { retry() })
                    LoadState.Empty -> EmptyView("مفيش متابعات مطلوبة النهاردة")
                    is LoadState.Data -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        // Every group is listed even at zero: "0 محدش كلمها" is a real
                        // answer a rep needs, and hiding the row would put us back to a
                        // screen that says nothing about work it knows exists.
                        FollowUpSummaryRow(FollowUpTab.SCHEDULED, s.value.scheduled) { onOpenFollowUps(FollowUpTab.SCHEDULED) }
                        FollowUpSummaryRow(FollowUpTab.BOOKINGS, s.value.bookings) { onOpenFollowUps(FollowUpTab.BOOKINGS) }
                        FollowUpSummaryRow(FollowUpTab.UNTOUCHED, s.value.untouched) { onOpenFollowUps(FollowUpTab.UNTOUCHED) }
                        FollowUpSummaryRow(FollowUpTab.EXAMINED, s.value.planFollowupsPending) { onOpenFollowUps(FollowUpTab.EXAMINED) }
                        Text(
                            "كل رقم هو عدد اللي هتلاقيه لما تفتح القايمة — اللي فات واللي جاي.",
                            fontSize = 11.sp,
                            color = DashboardPalette.MutedForeground,
                            modifier = Modifier.padding(top = 4.dp),
                        )
                    }
                }
                !hasCallLogPermission && callLog.isEmpty() -> {
                    Column(
                        modifier = Modifier.align(Alignment.Center).padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            "محتاجين إذن سجل المكالمات عشان نعرضه هنا",
                            color = DashboardPalette.MutedForeground,
                            fontSize = 13.sp,
                        )
                        Box(
                            modifier = Modifier
                                .padding(top = 12.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                                .clickable(role = Role.Button) { permissionLauncher.launch(Manifest.permission.READ_CALL_LOG) }
                                .padding(horizontal = 20.dp, vertical = 10.dp),
                        ) {
                            Text("تفعيل الإذن", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.PrimaryForeground)
                        }
                    }
                }
                else -> when (val s = callLogState) {
                    LoadState.Loading -> CircularProgressIndicator(modifier = Modifier.align(Alignment.Center), color = DashboardPalette.Primary)
                    is LoadState.Error -> ErrorView(message = s.messageAr, onRetry = { retry() })
                    LoadState.Empty -> Text("مفيش مكالمات مسجلة لسه", color = DashboardPalette.MutedForeground, modifier = Modifier.align(Alignment.Center))
                    is LoadState.Data -> if (visibleCallLog.isEmpty()) {
                        Text("مفيش مكالمات مسجلة لسه", color = DashboardPalette.MutedForeground, modifier = Modifier.align(Alignment.Center))
                    } else {
                        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(visibleCallLog, key = { it.id }) { entry ->
                                CallLogRow(
                                    entry,
                                    onOpenDetail = { detailEntry = entry },
                                    onRedial = { call(entry.phoneNumber) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    detailEntry?.let { entry ->
        CallDetailDialog(
            entry = entry,
            onDismiss = { detailEntry = null },
            onRedial = {
                detailEntry = null
                call(entry.phoneNumber)
            },
            onOpenLead = entry.leadId?.let { id -> { detailEntry = null; onOpenLead(id) } },
        )
    }
}

/** One of the four follow-up groups and how many are waiting today. Opens that exact tab. */
@Composable
private fun FollowUpSummaryRow(tab: FollowUpTab, count: Int, onClick: () -> Unit) {
    val pending = count > 0
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(DashboardPalette.Surface)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            tab.label,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = DashboardPalette.Foreground,
            modifier = Modifier.weight(1f),
        )
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .background(
                    if (pending) Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd))
                    else Brush.linearGradient(listOf(DashboardPalette.SurfaceAlt, DashboardPalette.SurfaceAlt)),
                )
                .padding(horizontal = 14.dp, vertical = 7.dp),
        ) {
            Text(
                count.toString(),
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = if (pending) DashboardPalette.PrimaryForeground else DashboardPalette.MutedForeground,
            )
        }
    }
}

private fun directionTint(direction: String) = when (direction) {
    "inbound" -> DashboardPalette.Success
    "missed" -> DashboardPalette.Destructive
    else -> DashboardPalette.Primary
}

private fun directionIcon(direction: String) = when (direction) {
    "inbound" -> Icons.AutoMirrored.Filled.CallReceived
    "missed" -> Icons.AutoMirrored.Filled.CallMissed
    else -> Icons.AutoMirrored.Filled.CallMade
}

private fun directionLabel(direction: String) = when (direction) {
    "inbound" -> "مكالمة واردة"
    "missed" -> "مكالمة فايتة"
    else -> "مكالمة صادرة"
}

/** The lead's system name first, since that is what a rep is looking for here; the phone's own contact name otherwise. */
private fun displayName(entry: ApiClient.RemoteCallLogEntry): String? =
    entry.leadName?.takeIf { it.isNotBlank() } ?: entry.cachedName?.takeIf { it.isNotBlank() }

@Composable
private fun CallLogRow(entry: ApiClient.RemoteCallLogEntry, onOpenDetail: () -> Unit, onRedial: () -> Unit) {
    val tint = directionTint(entry.direction)
    val name = displayName(entry)
    val detail = if (entry.direction == "missed" || entry.durationSeconds <= 0) {
        directionLabel(entry.direction)
    } else {
        "${directionLabel(entry.direction)} · ${formatCallDuration(entry.durationSeconds)}"
    }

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
            Icon(directionIcon(entry.direction), contentDescription = directionLabel(entry.direction), tint = tint, modifier = Modifier.size(18.dp))
        }
        Column(
            modifier = Modifier
                .weight(1f)
                .padding(start = 12.dp)
                .clickable(role = Role.Button, onClick = onOpenDetail),
        ) {
            Text(
                name ?: entry.phoneNumber,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (entry.leadId != null) DashboardPalette.Primary else DashboardPalette.Foreground,
            )
            if (name != null) {
                Text(entry.phoneNumber, fontSize = 11.sp, color = DashboardPalette.MutedForeground)
            }
            Text(detail, fontSize = 12.sp, color = DashboardPalette.MutedForeground)
        }
        Column(horizontalAlignment = Alignment.End) {
            Text(relativeArabicTime(entry.occurredAt), fontSize = 11.sp, color = DashboardPalette.MutedForeground)
            Box(
                modifier = Modifier
                    .padding(top = 6.dp)
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(DashboardPalette.SurfaceAlt)
                    .clickable(role = Role.Button, onClick = onRedial),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.AutoMirrored.Filled.CallMade, contentDescription = "اتصل تاني", tint = DashboardPalette.Primary, modifier = Modifier.size(14.dp))
            }
        }
    }
}

@Composable
private fun CallDetailDialog(
    entry: ApiClient.RemoteCallLogEntry,
    onDismiss: () -> Unit,
    onRedial: () -> Unit,
    onOpenLead: (() -> Unit)?,
) {
    val name = displayName(entry)
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = DashboardPalette.Surface,
        titleContentColor = DashboardPalette.Foreground,
        title = { Text("تفاصيل المكالمة") },
        text = {
            Column {
                DetailRow("الاسم", name ?: "غير مسجل في السيستم")
                DetailRow("الرقم", entry.phoneNumber)
                DetailRow("النوع", directionLabel(entry.direction))
                DetailRow(
                    "المدة",
                    if (entry.durationSeconds > 0) formatCallDuration(entry.durationSeconds) else "—",
                )
                DetailRow("الميعاد", formatExactTime(entry.occurredAt))
                if (entry.leadId == null) {
                    HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp), color = DashboardPalette.Border)
                    Text("الرقم ده مش مسجل كليد في السيستم", fontSize = 12.sp, color = DashboardPalette.MutedForeground)
                }
                onOpenLead?.let { open ->
                    HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp), color = DashboardPalette.Border)
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(DashboardPalette.SurfaceAlt)
                            .clickable(role = Role.Button, onClick = open)
                            .padding(vertical = 10.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("افتح الليد — الملاحظات والواتساب والنتيجة", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Primary)
                    }
                }
            }
        },
        confirmButton = {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                    .clickable(role = Role.Button, onClick = onRedial)
                    .padding(horizontal = 18.dp, vertical = 10.dp),
            ) {
                Text("اتصل تاني", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.PrimaryForeground)
            }
        },
        dismissButton = {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .clickable(role = Role.Button, onClick = onDismiss)
                    .padding(horizontal = 18.dp, vertical = 10.dp),
            ) {
                Text("قفل", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.MutedForeground)
            }
        },
    )
}

@Composable
private fun DetailRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, fontSize = 13.sp, color = DashboardPalette.MutedForeground)
        Text(value, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = DashboardPalette.Foreground)
    }
}

private fun formatCallDuration(seconds: Int): String {
    val m = seconds / 60
    val s = seconds % 60
    return "%d:%02d".format(m, s)
}

private fun formatExactTime(occurredAt: Long): String =
    SimpleDateFormat("d/M/yyyy - h:mm a", Locale.US).format(occurredAt)

private fun relativeArabicTime(occurredAt: Long): String {
    val diffMs = System.currentTimeMillis() - occurredAt
    val minutes = TimeUnit.MILLISECONDS.toMinutes(diffMs)
    val hours = TimeUnit.MILLISECONDS.toHours(diffMs)
    val days = TimeUnit.MILLISECONDS.toDays(diffMs)
    return when {
        minutes < 1 -> "دلوقتي"
        minutes < 60 -> "من $minutes دقيقة"
        hours < 24 -> "من $hours ساعة"
        days < 7 -> "من $days يوم"
        else -> {
            val cal = java.util.Calendar.getInstance().apply { timeInMillis = occurredAt }
            "%02d/%02d".format(cal.get(java.util.Calendar.DAY_OF_MONTH), cal.get(java.util.Calendar.MONTH) + 1)
        }
    }
}
