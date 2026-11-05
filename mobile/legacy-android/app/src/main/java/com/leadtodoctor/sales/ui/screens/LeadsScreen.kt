package com.leadtodoctor.sales.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.ExperimentalMaterialApi
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.IconButton
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.pullrefresh.PullRefreshIndicator
import androidx.compose.material.pullrefresh.pullRefresh
import androidx.compose.material.pullrefresh.rememberPullRefreshState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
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
import com.leadtodoctor.sales.data.ClaimStatus
import com.leadtodoctor.sales.data.DialQueue
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.LeadCache
import androidx.compose.ui.graphics.Color
import com.leadtodoctor.sales.data.CAIRO_ZONE
import com.leadtodoctor.sales.data.WrittenContactMemo
import com.leadtodoctor.sales.data.callCountLabel
import com.leadtodoctor.sales.data.clientContactLine
import com.leadtodoctor.sales.data.parseUtcStampMillis
import com.leadtodoctor.sales.data.WhatsappApps
import com.leadtodoctor.sales.data.whatsappChatUrl
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import com.leadtodoctor.sales.data.LeadStatus
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.data.statusColor
import com.leadtodoctor.sales.ui.theme.formFieldColors
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The list re-fetches itself this often while the tab is on screen, so a colleague's claim or an admin redistribution shows up. */
private const val AUTO_REFRESH_MS = 5 * 60 * 1000L

/**
 * The "الليدز" tab, ported from the reference design's leads index page, plus everything
 * the old home screen did that has no equivalent in the new design yet: pulling a new
 * batch and the WhatsApp follow-up step. Filters use this app's own real status set
 * rather than the mockup's fictional one.
 *
 * There used to be a long-press "✎ edit status" override here too, letting a rep set any
 * outcome by hand. It is gone: the server now requires a genuinely connected call in the
 * rep's own call log before it accepts very_interested/interested/not_interested/
 * follow_up or a booking, so a manual override could never succeed anyway - it would just
 * bounce off that check. WhatsApp re-sending and closing an exhausted lead need no call
 * evidence and still work exactly as before.
 */
@OptIn(ExperimentalMaterialApi::class)
@Composable
fun LeadsScreen(
    session: SessionStore,
    onCallLead: (Lead) -> Unit,
    onStartAutoDialer: (List<Lead>) -> Unit,
    onOpenHistory: () -> Unit = {},
    onOpenLeadId: (Int) -> Unit = {},
    /** Opens the follow-ups screen on one tab - the way from "عندك 3 متابعات" to the three. */
    onOpenFollowUps: (FollowUpTab) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var noWorkBusy by remember { mutableStateOf(false) }

    var showNewLead by remember { mutableStateOf(false) }
    var showMenu by remember { mutableStateOf(false) }
    // The last list drawn first, then refreshed: a tab that opened onto a spinner every
    // time, for a list that had not changed, is most of what "the app feels heavy" was.
    var state by remember {
        mutableStateOf<LoadState<List<Lead>>>(LeadCache.all.takeIf { it.isNotEmpty() }?.toLoadState() ?: LoadState.Loading)
    }
    var refreshing by remember { mutableStateOf(false) }
    var reloadKey by remember { mutableIntStateOf(0) }
    // Saveable: the tab is disposed while a call screen sits on top of it, and a rep who
    // searched a name and picked a filter should find both still there after the call.
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf<LeadStatus?>(null) }
    var ageName by rememberSaveable { mutableStateOf(LeadAge.ALL.name) }
    // The leads the last "هات X" pulled, whatever state each is in now (owner, 2026-09-16):
    // the rep who is told "لسه معاك ليد مكلمتهوش" wants to see that batch, not a status.
    var lastBatchOnly by rememberSaveable { mutableStateOf(false) }
    // Where the list is, held outside the loading switch and saved with the screen: a rep
    // who opens the fortieth lead comes back to the fortieth lead (owner, 2026-09-17).
    val leadListState = rememberLazyListState()
    // The leads the hold rule is counting - "لسه معاك 6 ليد مكلمتهمش" opens onto exactly
    // those six. It used to open onto the last batch, which after a hand-added lead or a
    // hand-over was one unrelated lead and none of the six (owner's recording, 2026-09-16).
    var uncalledOnly by rememberSaveable { mutableStateOf(false) }
    var claimStatus by remember { mutableStateOf<ClaimStatus?>(null) }
    var claiming by remember { mutableStateOf(false) }
    var claimMessage by remember { mutableStateOf<String?>(null) }
    // Failure of a row action (WhatsApp, close). Shown above the list so a tap that did
    // nothing never looks identical to one that worked.
    var actionError by remember { mutableStateOf<String?>(null) }
    var confirmClose by remember { mutableStateOf<Lead?>(null) }

    /** Long-press on a booked client's card: the booking summary onto the clipboard, as the dashboard renders it. */
    fun copyBookingSummary(lead: Lead) {
        val token = session.token ?: return
        scope.launch {
            val text = runCatching { ApiClient.getMessage(token, lead.id, "booking_summary")?.text }.getOrNull()
            actionError = if (!text.isNullOrBlank() && copyToClipboard(context, "booking", text)) null else "مفيش تفاصيل حجز للعميل ده"
        }
    }

    suspend fun reload() {
        val token = session.token ?: return
        refreshing = true
        // Both requests at once - they used to run one after the other, doubling the wait.
        coroutineScope {
            val leadsJob = async {
                try {
                    state = ApiClient.getLeads(token).toLoadState()
                } catch (e: Exception) {
                    // Keep whatever list is showing; only a first load shows the error in its place.
                    val message = arabicErrorMessage(e, "تعذر تحميل قائمة العملاء")
                    if (state is LoadState.Data) actionError = message else state = LoadState.Error(message)
                }
            }
            val claimJob = async {
                try {
                    claimStatus = ApiClient.getClaimStatus(token)
                } catch (_: Exception) {
                    // The card simply stays hidden; the lead list is unaffected.
                }
            }
            leadsJob.await()
            claimJob.await()
        }
        refreshing = false
    }

    LaunchedEffect(reloadKey) { reload() }

    // Cancelled automatically when the tab leaves composition, so it only ticks while the
    // rep is actually looking at the list.
    LaunchedEffect(Unit) {
        while (true) {
            delay(AUTO_REFRESH_MS)
            reloadKey += 1
        }
    }

    val pullRefreshState = rememberPullRefreshState(refreshing = refreshing, onRefresh = { reloadKey += 1 })

    /** Pulls another batch. The server decides whether it is allowed and how many arrive. */
    fun pullBatch(count: Int) {
        val token = session.token ?: return
        claiming = true
        claimMessage = null
        scope.launch {
            try {
                val got = ApiClient.claimLeads(token, count)
                claimMessage = if (got < count) "استلمت $got ليد (ده اللي كان متاح)" else "استلمت $got ليد"
                reload()
            } catch (e: Exception) {
                claimMessage = arabicErrorMessage(e, "مقدرناش نجيب ليدز دلوقتي")
            } finally {
                claiming = false
            }
        }
    }

    fun sendWhatsapp(lead: Lead) {
        val token = session.token ?: return
        actionError = null
        scope.launch {
            try {
                WhatsappApps.open(context, whatsappChatUrl(lead.messagingPhone), WhatsappApps.resolve(context, session))
                ApiClient.markWhatsappSent(token, lead.id)
                reload()
            } catch (e: Exception) {
                actionError = arabicErrorMessage(e, "مقدرناش نجهّز رسالة الواتساب، حاول تاني")
            }
        }
    }

    fun closeLead(lead: Lead) {
        val token = session.token ?: return
        actionError = null
        scope.launch {
            try {
                ApiClient.postCallResult(token, lead.id, LeadStatus.UNREACHABLE.key, kind = "manual")
                reload()
            } catch (e: Exception) {
                // Includes the server's own refusal when the lead was never actually
                // attempted - closing needs at least one real call behind it.
                actionError = arabicErrorMessage(e, "مقدرناش نقفل الليد، حاول تاني")
            }
        }
    }

    if (showNewLead) {
        NewLeadDialog(
            session = session,
            onDismiss = { showNewLead = false },
            onCreated = { lead ->
                showNewLead = false
                reloadKey += 1
                onCallLead(lead)
            },
            onOpenExisting = { id ->
                showNewLead = false
                onOpenLeadId(id)
            },
        )
    }

    confirmClose?.let { lead ->
        AlertDialog(
            onDismissRequest = { confirmClose = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("اقفل الليد؟") },
            text = { Text("${lead.name} هيتقفل على «مقفول - مبيردش» وهيختفي من قايمة الاتصال. مفيش رجوع من الخطوة دي.") },
            confirmButton = {
                TextButton(onClick = { confirmClose = null; closeLead(lead) }) { Text("اقفل", color = DashboardPalette.Destructive) }
            },
            dismissButton = {
                TextButton(onClick = { confirmClose = null }) { Text("إلغاء", color = DashboardPalette.MutedForeground) }
            },
        )
    }

    val leads = state.dataOrNull.orEmpty()
    // Narrows *with* the status chips rather than instead of them: "مهتم" and "النهاردة"
    // together is the question a rep actually has, and picking one used to clear the other.
    val since = LeadAge.valueOf(ageName)
    val filters = listOf(
        null,
        LeadStatus.NEW,
        LeadStatus.NO_ANSWER,
        LeadStatus.VERY_INTERESTED,
        LeadStatus.INTERESTED,
        LeadStatus.FOLLOW_UP,
        LeadStatus.BOOKED,
        LeadStatus.NOT_INTERESTED,
    )
    // The server names the last pull's leads and the held-uncalled ones itself. Only a
    // server that predates those fields leaves the phone to guess: a batch is stamped in
    // one moment, so anything claimed within three minutes of the newest claim is taken
    // as that batch - a guess that a hand-added lead or a hand-over breaks.
    val serverBatch = claimStatus?.lastBatchIds
    val serverUncalled = claimStatus?.uncalledIds
    val batchStart = leads.mapNotNull { it.claimedAt?.let(::parseUtcStampMillis) }.maxOrNull()?.minus(3 * 60 * 1000L)
    fun inLastBatch(lead: Lead): Boolean =
        if (serverBatch != null) lead.id in serverBatch
        else batchStart != null && (lead.claimedAt?.let(::parseUtcStampMillis) ?: 0L) >= batchStart
    fun isUncalled(lead: Lead): Boolean =
        if (serverUncalled != null) lead.id in serverUncalled
        else (lead.status == LeadStatus.NEW.key || lead.status == LeadStatus.NO_ANSWER.key) && lead.callCount == 0
    val visible = leads.filter { lead ->
        (filter == null || LeadStatus.fromKey(lead.status) == filter) &&
            since.covers(lead.claimedAt) &&
            (!lastBatchOnly || inLastBatch(lead)) &&
            (!uncalledOnly || isUncalled(lead)) &&
            (query.isBlank() ||
                lead.name.contains(query, ignoreCase = true) ||
                lead.phone.contains(query) ||
                lead.altName.orEmpty().contains(query, ignoreCase = true) ||
                lead.caseName.orEmpty().contains(query, ignoreCase = true) ||
                lead.altPhone.orEmpty().contains(query))
    }
    // Auto-dial what the list is showing. With a status picked ("مهتم", "لم يرد"...) the
    // rep means exactly those, minus what must never be rung: closed leads and anyone
    // already called twice today. With no status picked the list is everything the rep
    // holds, and "everything" is not a dial list: it rang a client the rep had already
    // reached and marked interested, first in line, because he was newest (owner,
    // 2026-09-16). So "الكل" rings only what the server says to call now - the same
    // queue the الاتصال tab starts from.
    val dialable = if (filter == null) DialQueue.split(visible).callNow else DialQueue.callable(visible)
    val dialPermission = rememberCallPermission { if (dialable.isNotEmpty()) onStartAutoDialer(dialable) }
    CallPermissionDeniedDialog(visible = dialPermission.denied, onDismiss = dialPermission.dismissDenied)

    Box(modifier = modifier.fillMaxSize().background(DashboardPalette.Background).pullRefresh(pullRefreshState)) {
        Column(modifier = Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
            Row(modifier = Modifier.fillMaxWidth().padding(top = 20.dp, bottom = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("الليدز", color = DashboardPalette.Foreground, fontWeight = FontWeight.ExtraBold, fontSize = 26.sp)
                    Text("${leads.size} ليد متاح ليك", color = DashboardPalette.Primary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                }
                // The two things done a few times a week, not a few times an hour, live
                // behind one menu instead of as two more buttons above the list.
                Box {
                    IconButton(onClick = { showMenu = true }) {
                        Icon(Icons.Default.MoreVert, contentDescription = "المزيد", tint = DashboardPalette.Foreground)
                    }
                    DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                        DropdownMenuItem(
                            text = { Text("سجل الليدز — دوّر في اللي اتقفل") },
                            leadingIcon = { Icon(Icons.Default.History, contentDescription = null) },
                            onClick = { showMenu = false; onOpenHistory() },
                        )
                        DropdownMenuItem(
                            text = { Text("+ ليد جديد") },
                            onClick = { showMenu = false; showNewLead = true },
                        )
                    }
                }
            }

            claimStatus?.let { status ->
                NewBatchCard(
                    status, claiming, claimMessage,
                    onPull = { pullBatch(it) },
                    onOpenTab = onOpenFollowUps,
                    onShowUncalled = {
                        filter = null
                        ageName = LeadAge.ALL.name
                        query = ""
                        lastBatchOnly = false
                        uncalledOnly = true
                    },
                    noWorkBusy = noWorkBusy,
                    onNoWork = {
                        val token = session.token ?: return@NewBatchCard
                        noWorkBusy = true
                        scope.launch {
                            try {
                                val result = ApiClient.postNoWork(token)
                                claimMessage = if (result.done) "سجّلت إن مفيش شغل ${result.pressesToday} مرات النهاردة ✓ - تابع الإشعارات"
                                else "اتسجل (${result.pressesToday} من ${result.required}) - الزرار هيرجع بعد ${result.gapMinutes} دقيقة، تابع الإشعارات"
                                reload()
                            } catch (e: Exception) {
                                claimMessage = arabicErrorMessage(e, "مقدرناش نسجل - حاول تاني")
                                reload()
                            } finally {
                                noWorkBusy = false
                            }
                        }
                    },
                )
            }

            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                placeholder = { Text("دوّر بالاسم أو اسم الحالة أو الرقم") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = DashboardPalette.MutedForeground) },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                colors = formFieldColors(),
            )


            Row(
                modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                filters.forEach { status ->
                    val selected = status == filter
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(if (selected) DashboardPalette.Primary else DashboardPalette.SurfaceAlt)
                            .clickable(role = Role.Button) { filter = status }
                            .padding(horizontal = 14.dp, vertical = 8.dp),
                    ) {
                        Text(
                            status?.label ?: "الكل",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = if (selected) DashboardPalette.PrimaryForeground else DashboardPalette.MutedForeground,
                        )
                    }
                }
            }

            // The second row, quieter than the first: the status is what the rep picks
            // most, and the age narrows whatever they picked.
            Row(
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                // The two "which leads" chips are one choice: the last pull, or the ones
                // the hold rule is still waiting on. The second only shows while there
                // are any, or while it is the chip in force.
                val heldCount = claimStatus?.uncalledHeld ?: 0
                if (uncalledOnly || heldCount > 0) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(if (uncalledOnly) DashboardPalette.Warning else Color.Transparent)
                            .clickable(role = Role.Button) { uncalledOnly = !uncalledOnly; if (uncalledOnly) lastBatchOnly = false }
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                    ) {
                        Text(
                            if (heldCount > 0) "مكلمتهمش ($heldCount)" else "مكلمتهمش",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = if (uncalledOnly) DashboardPalette.PrimaryForeground else DashboardPalette.Warning,
                        )
                    }
                }
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(if (lastBatchOnly) DashboardPalette.Primary else Color.Transparent)
                        .clickable(role = Role.Button) { lastBatchOnly = !lastBatchOnly; if (lastBatchOnly) uncalledOnly = false }
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                ) {
                    Text(
                        "آخر سحبة",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (lastBatchOnly) DashboardPalette.PrimaryForeground else DashboardPalette.MutedForeground,
                    )
                }
                LeadAge.values().forEach { age ->
                    val selected = age == since
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(if (selected) DashboardPalette.Surface else Color.Transparent)
                            .clickable(role = Role.Button) { ageName = age.name }
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                    ) {
                        Text(
                            age.label,
                            fontSize = 12.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (selected) DashboardPalette.Primary else DashboardPalette.MutedForeground,
                        )
                    }
                }
            }

            if (dialable.isNotEmpty()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 10.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                        .pressScale()
                        .clickable(role = Role.Button) { dialPermission.request() }
                        .padding(vertical = 12.dp),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Default.Phone, contentDescription = null, tint = DashboardPalette.PrimaryForeground, modifier = Modifier.size(16.dp))
                    Text(
                        " اتصال تلقائي على ${filter?.label ?: "القايمة دي"} (${dialable.size})",
                        color = DashboardPalette.PrimaryForeground,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(start = 6.dp),
                    )
                }
            }

            InlineError(actionError)

            when (val s = state) {
                LoadState.Loading -> LoadingView()
                is LoadState.Error -> ErrorView(
                    message = s.messageAr,
                    onRetry = { state = LoadState.Loading; reloadKey += 1 },
                    // Scrollable so pull-to-refresh still works with no list on screen.
                    modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
                )
                LoadState.Empty -> EmptyView(
                    "مفيش ليدز مطابقة",
                    modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
                )
                is LoadState.Data -> if (visible.isEmpty()) {
                    EmptyView(
                        "مفيش ليدز مطابقة",
                        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
                    )
                } else {
                    LazyColumn(state = leadListState, verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(bottom = 20.dp)) {
                        items(visible, key = { it.id }) { lead ->
                            LeadRow(
                                lead = lead,
                                onClick = { onCallLead(lead) },
                                // A booked client: a long press copies the booking summary.
                                onLongPress = if (lead.status == LeadStatus.BOOKED.key) ({ copyBookingSummary(lead) }) else null,
                                onWhatsapp = { sendWhatsapp(lead) },
                                onClose = { confirmClose = lead },
                            )
                        }
                    }
                }
            }
        }

        PullRefreshIndicator(
            refreshing = refreshing,
            state = pullRefreshState,
            modifier = Modifier.align(Alignment.TopCenter),
            backgroundColor = DashboardPalette.Surface,
            contentColor = DashboardPalette.Primary,
        )
    }
}

/**
 * How much work is waiting and the buttons to pull the next batch - the old ClaimCard,
 * restyled, with the English loanword gone from every visible string (the server's own
 * refusal message was fixed the same way).
 */
@Composable
private fun NewBatchCard(
    status: ClaimStatus,
    claiming: Boolean,
    message: String?,
    onPull: (Int) -> Unit,
    onOpenTab: (FollowUpTab) -> Unit = {},
    onShowUncalled: () -> Unit = {},
    noWorkBusy: Boolean = false,
    onNoWork: () -> Unit = {},
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 12.dp)
            .clip(RoundedCornerShape(18.dp))
            .background(DashboardPalette.Surface)
            .padding(16.dp),
    ) {
        Text(
            if (status.totalAvailable > 0) "في ${status.totalAvailable} ليد مستنية" else "مفيش ليدز مستنية",
            color = DashboardPalette.Foreground,
            fontWeight = FontWeight.Bold,
            fontSize = 15.sp,
        )
        status.tiers.filter { it.available > 0 }.forEach { tier ->
            Text(
                "${tier.doctorName}: ${tier.available}",
                color = DashboardPalette.MutedForeground,
                fontSize = 12.sp,
                modifier = Modifier.padding(top = 2.dp),
            )
        }

        val blockedReason = when {
            !status.windowOpen -> "استلام الليدز مفتوح من ${status.windowFrom} لـ ${status.windowTo}"
            status.uncalledHeld > status.holdLimit -> "لسه معاك ${status.uncalledHeld} ليد مكلمتهمش — كلّمهم الأول"
            else -> null
        }

        // Owed reminder messages: a reminder to the rep, never a gate (owner, 2026-09-17:
        // "مش عايز حاجة توقف سحب الليدز، عايزه يفكّره إنه لسه في ناس المفروض يبعتلها").
        if (status.messagesPending > 0) {
            Text(
                "📨 فاضل ${status.messagesPending} رسالة تذكير لعملاء أكدوا وحجزهم النهاردة — اضغط تفتح الحجوزات ←",
                color = DashboardPalette.Primary,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(top = 8.dp).clickable(role = Role.Button) { onOpenTab(FollowUpTab.BOOKINGS) },
            )
        }

        if (blockedReason != null) {
            // The line names the work in the way; tapping it goes there (owner, 2026-09-16:
            // "يفتح لها اللي اتسحب بحيث تلاقيها لو مش عارفة حالتها") - onto the leads it is
            // counting, whichever pull they came from.
            val uncalledCase = status.uncalledHeld > status.holdLimit
            val tappable = uncalledCase
            Text(
                if (uncalledCase) "$blockedReason — اضغط تشوفهم ←" else blockedReason,
                color = DashboardPalette.Warning,
                fontSize = 12.sp,
                fontWeight = if (tappable) FontWeight.SemiBold else FontWeight.Normal,
                modifier = Modifier
                    .padding(top = 8.dp)
                    .then(
                        if (uncalledCase) Modifier.clickable(role = Role.Button) { onShowUncalled() }
                        else Modifier,
                    ),
            )
        } else if (status.totalAvailable > 0) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 12.dp)) {
                status.batchSizes.forEach { size ->
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(14.dp))
                            .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                            .pressScale()
                            .clickable(enabled = !claiming && status.canClaim, role = Role.Button) { onPull(size) }
                            .padding(vertical = 11.dp),
                        horizontalArrangement = Arrangement.Center,
                    ) {
                        if (claiming) {
                            CircularProgressIndicator(modifier = Modifier.size(14.dp), color = DashboardPalette.PrimaryForeground, strokeWidth = 2.dp)
                        } else {
                            Text("هات $size", color = DashboardPalette.PrimaryForeground, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                        }
                    }
                }
            }
        }

        // Nothing to pull: say what is still owed, tab by tab, and open the tab on a tap. Once
        // every tab is empty too, the button that says so - pressed the required number of
        // times a day, a gap apart, with the timer showing, so the dashboard can see the day
        // really was empty (owner, 2026-09-13).
        if (blockedReason == null && status.totalAvailable == 0) {
            val todo = status.todo
            if (todo.total > 0) {
                Text("مفيش ليدز جديدة، بس عندك شغل مستني:", color = DashboardPalette.Warning, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 10.dp))
                val rows = listOf(
                    Triple(todo.scheduled, "متابعات جه وقتها", FollowUpTab.SCHEDULED),
                    Triple(todo.untouched, "ليدز مكلمتهاش", FollowUpTab.UNTOUCHED),
                    Triple(todo.bookings, "حجوزات محتاجة مكالمة تذكير", FollowUpTab.BOOKINGS),
                    Triple(todo.messages, "رسايل تذكير لعملاء أكدوا النهاردة", FollowUpTab.BOOKINGS),
                    Triple(todo.attendance, "حجوزات عدّى ميعادها - سجّل كشف ولا مجاش", FollowUpTab.BOOKINGS),
                ).filter { it.first > 0 }
                rows.forEach { (n, label, tab) ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 6.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(DashboardPalette.SurfaceAlt)
                            .clickable(role = Role.Button) { onOpenTab(tab) }
                            .padding(horizontal = 12.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("$n", color = DashboardPalette.Primary, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        Text(label, color = DashboardPalette.Foreground, fontSize = 13.sp, modifier = Modifier.weight(1f).padding(start = 10.dp))
                        Text("افتح ←", color = DashboardPalette.MutedForeground, fontSize = 11.sp)
                    }
                }
            } else if (status.noWork.available) {
                val noWork = status.noWork
                // Counts down to the next allowed press, once a second.
                var now by remember { mutableStateOf(System.currentTimeMillis()) }
                LaunchedEffect(noWork.nextAllowedAt) {
                    while (true) { now = System.currentTimeMillis(); kotlinx.coroutines.delay(1000) }
                }
                val nextAt = noWork.nextAllowedAt?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() }
                val waitMs = if (nextAt != null) nextAt - now else 0L
                val canPress = waitMs <= 0 && !noWork.done
                Text(
                    if (noWork.done) "سجّلت إن مفيش شغل ${noWork.pressesToday} مرات النهاردة ✓" else "مفيش أي شغل عليك دلوقتي. أكد ده بالزرار ${noWork.required} مرات في اليوم (${noWork.pressesToday} من ${noWork.required})، بين كل مرة والتانية ${noWork.gapMinutes} دقيقة.",
                    color = DashboardPalette.MutedForeground, fontSize = 12.sp, modifier = Modifier.padding(top = 10.dp),
                )
                if (!noWork.done) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 10.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(if (canPress) Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)) else Brush.linearGradient(listOf(DashboardPalette.SurfaceAlt, DashboardPalette.SurfaceAlt)))
                            .pressScale()
                            .clickable(enabled = canPress && !noWorkBusy, role = Role.Button) { onNoWork() }
                            .padding(vertical = 12.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (noWorkBusy) {
                            CircularProgressIndicator(modifier = Modifier.size(14.dp), color = DashboardPalette.PrimaryForeground, strokeWidth = 2.dp)
                        } else if (canPress) {
                            Text("مفيش شغل دلوقتي", color = DashboardPalette.PrimaryForeground, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                        } else {
                            val secs = (waitMs / 1000).coerceAtLeast(0)
                            Text("الضغطة الجاية بعد %02d:%02d".format(secs / 60, secs % 60), color = DashboardPalette.MutedForeground, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                        }
                    }
                }
                Text("تابع الإشعارات - أول ما ليد جديد ينزل هيوصلك إشعار.", color = DashboardPalette.MutedForeground, fontSize = 11.sp, modifier = Modifier.padding(top = 8.dp))
            }
        }

        message?.let {
            Text(it, color = DashboardPalette.MutedForeground, fontSize = 11.sp, modifier = Modifier.padding(top = 8.dp))
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun LeadRow(
    lead: Lead,
    onClick: () -> Unit,
    onWhatsapp: () -> Unit,
    onClose: () -> Unit,
    onLongPress: (() -> Unit)? = null,
) {
    val status = LeadStatus.fromKey(lead.status)
    val tint = statusColor(status)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(DashboardPalette.Surface)
            .combinedClickable(role = Role.Button, onClick = onClick, onLongClick = onLongPress),
    ) {
        Row(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier.size(44.dp).clip(CircleShape).background(DashboardPalette.SurfaceAlt),
                contentAlignment = Alignment.Center,
            ) {
                val initial = lead.name.trim().firstOrNull()?.toString() ?: "؟"
                Text(initial, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = DashboardPalette.Foreground)
            }
            Column(modifier = Modifier.weight(1f).padding(start = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(lead.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = DashboardPalette.Foreground)
                    Box(
                        modifier = Modifier
                            .padding(start = 8.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .background(tint.copy(alpha = 0.15f))
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                    ) {
                        Text(status.label, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = tint)
                    }
                    if (lead.whatsappCount > 0) {
                        Box(
                            modifier = Modifier
                                .padding(start = 6.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(DashboardPalette.Success.copy(alpha = 0.15f))
                                .padding(horizontal = 8.dp, vertical = 2.dp),
                        ) {
                            Text(
                                if (lead.whatsappCount > 1) "واتس ✓${lead.whatsappCount}" else "واتس ✓",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = DashboardPalette.Success,
                            )
                        }
                    }
                }
                if (lead.doctorName != null || lead.serviceName != null) {
                    Text(
                        listOfNotNull(lead.doctorName, lead.serviceName).joinToString(" — "),
                        fontSize = 11.sp,
                        color = DashboardPalette.MutedForeground,
                        maxLines = 1,
                    )
                }
                Text(lead.nextAction?.label ?: lead.phone, fontSize = 12.sp, color = DashboardPalette.MutedForeground, maxLines = 1)
                Text(
                    callCountLabel(lead.callCount, lead.outcomeCount),
                    fontSize = 11.sp,
                    color = if (lead.callCount > 0) DashboardPalette.Primary else DashboardPalette.MutedForeground,
                )
                // The count is outcomes logged; the server's call guard wants a call the
                // phone answered. When the last contact was neither, say which it was, so
                // the two numbers on this card stop contradicting each other.
                clientContactLine(lead.clientContactVia ?: WrittenContactMemo.channelFor(lead.id))?.let {
                    Text(it, fontSize = 11.sp, color = DashboardPalette.MutedForeground, maxLines = 1)
                }
                lead.caseName?.takeIf { it.isNotBlank() }?.let {
                    Text("اسم الحالة: $it", fontSize = 11.sp, color = DashboardPalette.MutedForeground, maxLines = 1)
                }
                if (!lead.altPhone.isNullOrBlank() && lead.altPhone != lead.phone) {
                    Text(
                        "رقم تاني: ${listOfNotNull(lead.altName, lead.altPhone).joinToString(" — ")}",
                        fontSize = 11.sp,
                        color = DashboardPalette.MutedForeground,
                        maxLines = 1,
                    )
                }
                lead.notes?.let {
                    Text("📝 $it", fontSize = 11.sp, color = DashboardPalette.Foreground, maxLines = 2)
                }
            }
            Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, tint = DashboardPalette.MutedForeground, modifier = Modifier.size(16.dp))
        }

        // Only the two follow-up steps that are not simply "call them again" get a
        // button here, matching the app's own follow-up cadence.
        lead.nextAction?.let { next ->
            if (next.action == "whatsapp" || next.action == "close") {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FollowUpChip(icon = Icons.AutoMirrored.Filled.Chat, label = if (next.action == "close") "واتساب تاني" else "واتساب", onClick = onWhatsapp)
                    if (next.action == "close" && lead.closeReason == null) {
                        FollowUpChip(icon = Icons.Default.DoneAll, label = "اقفل الليد", onClick = onClose)
                    }
                }
            }
        }
    }
}

@Composable
private fun FollowUpChip(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(DashboardPalette.SurfaceAlt)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = DashboardPalette.Foreground, modifier = Modifier.size(14.dp))
        Text(label, fontSize = 11.sp, fontWeight = FontWeight.Medium, color = DashboardPalette.Foreground, modifier = Modifier.padding(start = 6.dp))
    }
}

/**
 * How long the rep has had the lead, as a filter that narrows whatever status is picked
 * rather than replacing it.
 *
 * Counted on the Cairo day the lead was claimed, which is the day the rep thinks of it
 * as - "the ones I pulled this morning" - not the day the lead was uploaded.
 */
enum class LeadAge(val label: String, private val maxDaysAgo: Int?) {
    ALL("كل الأوقات", null),
    TODAY("النهاردة", 0),
    YESTERDAY("امبارح", 1),
    WEEK("آخر أسبوع", 7),
    MONTH("آخر شهر", 30);

    /** Whether a lead claimed at this stored UTC stamp falls inside the window. */
    fun covers(claimedAtUtc: String?): Boolean {
        val limit = maxDaysAgo ?: return true
        val millis = claimedAtUtc?.let { parseUtcStampMillis(it) } ?: return true
        val day = java.time.Instant.ofEpochMilli(millis).atZone(CAIRO_ZONE).toLocalDate()
        val today = java.time.LocalDate.now(CAIRO_ZONE)
        // YESTERDAY means that day alone; the rest are windows ending today.
        return if (this == YESTERDAY) day == today.minusDays(1)
        else !day.isBefore(today.minusDays(limit.toLong())) && !day.isAfter(today)
    }
}
