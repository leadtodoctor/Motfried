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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.SimCard
import androidx.compose.material3.Icon
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.leadtodoctor.sales.data.CallLogRepository
import com.leadtodoctor.sales.data.PhoneLine
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.data.WorkLineRepository
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * A mandatory gate shown right after login (see MainActivity's nav graph) for any rep who
 * has not chosen a work line yet. The choice is per device and survives logout, since it
 * describes the phone's SIM, not the person.
 *
 * It is not permanent any more. A chosen line is a raw PHONE_ACCOUNT_ID, and the OEM can
 * renumber it under the rep - a SIM re-seat, a slot swap, an OS upgrade - after which a
 * strict filter matched nothing at all and every call quietly stopped counting *and*
 * stopped reaching the server as the evidence outcomes are gated on. So the daily report
 * carries a "غيّر" that comes back here in spirit (its own picker), and says so out loud
 * when the chosen line has gone stale.
 *
 * On a single-SIM phone, or one where Android does not report a distinct
 * PHONE_ACCOUNT_ID per call at all, every detected "line" is really the same physical
 * line - choosing it (or "كل الخطوط") has the same practical effect either way, since
 * there is nothing else to filter out.
 */
@Composable
fun ChooseWorkLineScreen(session: SessionStore, onChosen: () -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var hasPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) ==
                PackageManager.PERMISSION_GRANTED,
        )
    }
    var lines by remember { mutableStateOf<List<PhoneLine>>(emptyList()) }
    // "كل الخطوط" (null) is a real, valid choice from the start - a rep with no
    // detectable lines yet must still be able to finish.
    var selectedId by remember { mutableStateOf<String?>(null) }
    var selectedLabel by remember { mutableStateOf<String?>(null) }
    var pickedAll by remember { mutableStateOf(true) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted -> hasPermission = granted }

    LaunchedEffect(hasPermission) {
        // A 30-day CallLog scan - off the main thread.
        if (hasPermission) lines = withContext(Dispatchers.IO) { WorkLineRepository.getAvailableLines(context) }
    }

    Column(
        modifier = modifier.fillMaxSize().background(DashboardPalette.Background).padding(horizontal = 20.dp),
    ) {
        Column(modifier = Modifier.padding(top = 32.dp, bottom = 8.dp)) {
            Text("اختار خط الشغل", color = DashboardPalette.Foreground, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp)
            Text(
                "هيتحسب بيه تقريرك اليومي وسجل مكالماتك. لو غلطت أو غيّرت الشريحة، تقدر تغيّره من التقرير اليومي.",
                color = DashboardPalette.MutedForeground,
                fontSize = 13.sp,
                modifier = Modifier.padding(top = 6.dp),
            )
        }

        if (!hasPermission) {
            Column(modifier = Modifier.padding(top = 16.dp, bottom = 8.dp)) {
                // Not optional any more: the server refuses every "responded" outcome and
                // every booking unless the app has synced a connected call from this log.
                Text(
                    "محتاجين إذن قراءة سجل المكالمات عشان نعرض خطوطك - ومن غيره مش هتقدر تسجل نتايج المكالمات (مهتم/غير مهتم/متابعة/حجز)، لأن السيستم لازم يتأكد إنك اتصلت بالعميل فعلاً",
                    color = DashboardPalette.MutedForeground,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(bottom = 10.dp),
                )
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(14.dp))
                        .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                        .pressScale()
                        .clickable(role = Role.Button) { permissionLauncher.launch(Manifest.permission.READ_CALL_LOG) }
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                ) {
                    Text("إعطاء الإذن", color = DashboardPalette.PrimaryForeground, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                }
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f).padding(top = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(lines) { line ->
                WorkLineOption(
                    label = line.label,
                    sublabel = "${line.recentCallCount} مكالمة آخر 30 يوم",
                    selected = !pickedAll && selectedId == line.accountId,
                    onSelect = {
                        pickedAll = false
                        selectedId = line.accountId
                        selectedLabel = line.label
                    },
                )
            }
            item {
                WorkLineOption(
                    label = "كل الخطوط",
                    sublabel = "هيتحسب كل مكالمة، من أي خط",
                    selected = pickedAll,
                    onSelect = {
                        pickedAll = true
                        selectedId = null
                        selectedLabel = null
                    },
                )
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 20.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                .pressScale()
                .clickable(role = Role.Button) {
                    session.workLineAccountId = if (pickedAll) null else selectedId
                    session.workLineLabel = if (pickedAll) null else selectedLabel
                    session.workLineChosen = true
                    // A cached "this line matches nothing" verdict belongs to the old
                    // choice; the new one is judged from scratch.
                    CallLogRepository.forgetWorkLineProbe()
                    onChosen()
                }
                .padding(vertical = 14.dp),
            horizontalArrangement = Arrangement.Center,
        ) {
            Text("تأكيد الاختيار", color = DashboardPalette.PrimaryForeground, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
        }
    }
}

@Composable
private fun WorkLineOption(label: String, sublabel: String, selected: Boolean, onSelect: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(if (selected) DashboardPalette.Primary.copy(alpha = 0.10f) else DashboardPalette.Surface)
            .clickable(role = Role.RadioButton, onClick = onSelect)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Default.SimCard, contentDescription = null, tint = DashboardPalette.MutedForeground)
        Column(modifier = Modifier.weight(1f).padding(start = 12.dp)) {
            Text(label, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = DashboardPalette.Foreground)
            Text(sublabel, fontSize = 11.sp, color = DashboardPalette.MutedForeground)
        }
        // onClick = null: the row is the one tappable/focusable thing, so TalkBack does
        // not land on the same choice twice.
        RadioButton(
            selected = selected,
            onClick = null,
            colors = RadioButtonDefaults.colors(selectedColor = DashboardPalette.Primary),
        )
    }
}
