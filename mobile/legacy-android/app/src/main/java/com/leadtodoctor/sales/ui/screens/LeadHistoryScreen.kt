package com.leadtodoctor.sales.ui.screens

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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.LeadStatus
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.data.callCountLabel
import com.leadtodoctor.sales.data.clientContactLine
import com.leadtodoctor.sales.data.statusColor
import com.leadtodoctor.sales.ui.theme.formFieldColors
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * سجل الليدز: every lead this rep ever held or called, found by name or number.
 *
 * The working list drops a finished lead after a week, and that is right for the day's
 * work - but a client who said "not now" in June rings back in September, and the rep who
 * knows them needs to find them in the time it takes to say hello. A tap on a lead that is
 * no longer theirs offers to bring it back; a lead still on their list opens as usual.
 */
@Composable
fun LeadHistoryScreen(
    session: SessionStore,
    onBack: () -> Unit,
    onOpenLead: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Lead>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var searched by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirm by remember { mutableStateOf<Lead?>(null) }
    var reopening by remember { mutableStateOf(false) }

    // Searches as the rep types, a moment after the last keystroke - a phone number is
    // eleven digits, and one request per digit would be eleven requests for one answer.
    LaunchedEffect(query) {
        val q = query.trim()
        if (q.length < 3) {
            results = emptyList()
            searched = false
            return@LaunchedEffect
        }
        delay(350)
        val token = session.token ?: return@LaunchedEffect
        searching = true
        error = null
        try {
            results = ApiClient.searchLeadHistory(token, q)
            searched = true
        } catch (e: Exception) {
            error = arabicErrorMessage(e, "تعذر البحث، حاول تاني")
        } finally {
            searching = false
        }
    }

    fun reopen(lead: Lead) {
        val token = session.token ?: return
        reopening = true
        error = null
        scope.launch {
            try {
                ApiClient.reopenLead(token, lead.id)
                confirm = null
                onOpenLead(lead.id)
            } catch (e: Exception) {
                confirm = null
                error = arabicErrorMessage(e, "مقدرناش نرجّع الليد")
            } finally {
                reopening = false
            }
        }
    }

    confirm?.let { lead ->
        AlertDialog(
            onDismissRequest = { if (!reopening) confirm = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("ترجّع ${lead.name.ifBlank { "الليد" }} لشغلك؟") },
            text = {
                Text(
                    "هيرجع على قايمتك بحالة «متابعة لاحقة» بتاريخه القديم كله، وتقدر تغيّر حالته أو تحجزله من غير مكالمة - لأن العميل هو اللي اتصل.",
                )
            },
            confirmButton = {
                TextButton(onClick = { reopen(lead) }, enabled = !reopening) {
                    Text(if (reopening) "..." else "رجّعه", color = DashboardPalette.Primary)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirm = null }, enabled = !reopening) { Text("إلغاء", color = DashboardPalette.MutedForeground) }
            },
        )
    }

    Column(modifier = modifier.fillMaxSize().background(DashboardPalette.Background).padding(horizontal = 20.dp)) {
        Row(modifier = Modifier.fillMaxWidth().padding(top = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "رجوع", tint = DashboardPalette.Foreground)
            }
            Column(modifier = Modifier.padding(start = 4.dp)) {
                Text("سجل الليدز", color = DashboardPalette.Foreground, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp)
                Text("كل ليد اشتغلت عليه، حتى اللي اتقفل", color = DashboardPalette.MutedForeground, fontSize = 12.sp)
            }
        }

        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
            placeholder = { Text("اكتب الاسم أو الرقم (٣ حروف على الأقل)") },
            leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = DashboardPalette.MutedForeground) },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            colors = formFieldColors(),
        )

        error?.let {
            Text(it, color = DashboardPalette.Destructive, fontSize = 13.sp, modifier = Modifier.padding(top = 10.dp))
        }

        when {
            searching -> Box(modifier = Modifier.fillMaxWidth().padding(top = 24.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = DashboardPalette.Primary, modifier = Modifier.size(22.dp))
            }
            searched && results.isEmpty() -> Text(
                "مفيش ليد بالاسم أو الرقم ده في سجلك",
                color = DashboardPalette.MutedForeground,
                fontSize = 13.sp,
                modifier = Modifier.padding(top = 24.dp),
            )
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize().padding(top = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(results, key = { it.id }) { lead ->
                    HistoryRow(lead) { if (lead.mine) onOpenLead(lead.id) else confirm = lead }
                }
            }
        }
    }
}

@Composable
private fun HistoryRow(lead: Lead, onClick: () -> Unit) {
    val status = LeadStatus.fromKey(lead.status)
    val tint = statusColor(status)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(DashboardPalette.Surface)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(44.dp).clip(CircleShape).background(DashboardPalette.SurfaceAlt),
            contentAlignment = Alignment.Center,
        ) {
            Text(lead.name.trim().firstOrNull()?.toString() ?: "؟", fontWeight = FontWeight.Bold, fontSize = 16.sp, color = DashboardPalette.Foreground)
        }
        Column(modifier = Modifier.weight(1f).padding(start = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(lead.name.ifBlank { "بدون اسم" }, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = DashboardPalette.Foreground)
                Box(
                    modifier = Modifier
                        .padding(start = 8.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(tint.copy(alpha = 0.15f))
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                ) {
                    Text(status.label, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = tint)
                }
            }
            Text(lead.phone, fontSize = 12.sp, color = DashboardPalette.MutedForeground)
            lead.doctorName?.let { Text(it, fontSize = 11.sp, color = DashboardPalette.MutedForeground) }
            Text(callCountLabel(lead.callCount, lead.outcomeCount), fontSize = 11.sp, color = DashboardPalette.Primary)
            // Same pairing as every other card that carries the count: how the client was
            // last reached, when it was not by ringing them.
            clientContactLine(lead.clientContactVia)?.let {
                Text(it, fontSize = 11.sp, color = DashboardPalette.MutedForeground)
            }
            lead.notes?.let { Text("📝 $it", fontSize = 11.sp, color = DashboardPalette.Foreground, maxLines = 2) }
            // Where the lead is today, so the tap that follows is not a surprise.
            Text(
                when {
                    lead.mine -> "على قايمتك - افتحه"
                    lead.ownerName != null -> "مع ${lead.ownerName} دلوقتي"
                    else -> "مش مع حد - دوس عشان ترجّعه لشغلك"
                },
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (lead.mine || lead.ownerName == null) DashboardPalette.Success else DashboardPalette.Warning,
            )
        }
    }
}
