package com.leadtodoctor.sales.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.DialQueue
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale

/**
 * The "الاتصال" tab: the reference design's big circular "Start Auto-Dial" entry point,
 * showing this rep's real callable queue size. Pressing it hands off to the app's
 * existing AutoDialerScreen - the real dialler, with ring tracking, per-call outcomes and
 * the booking hand-off already built and working - rather than re-implementing that
 * call-state machine a second time to chase a pixel-identical button.
 *
 * The queue is only the leads the server says to call *now* ([DialQueue]); the ones it
 * says to leave until tomorrow, or that the rep scheduled for a set time, are counted
 * separately so the number on screen still adds up.
 */
@Composable
fun DialerLauncherScreen(
    session: SessionStore,
    onStart: (List<Lead>) -> Unit,
    modifier: Modifier = Modifier,
) {
    var state by remember { mutableStateOf<LoadState<List<Lead>>>(LoadState.Loading) }
    var reloadKey by remember { mutableIntStateOf(0) }

    LaunchedEffect(reloadKey) {
        val token = session.token ?: return@LaunchedEffect
        state = try {
            ApiClient.getLeads(token).toLoadState()
        } catch (e: Exception) {
            LoadState.Error(arabicErrorMessage(e, "تعذر تحميل قائمة العملاء"))
        }
    }

    val split = DialQueue.split(state.dataOrNull.orEmpty())
    val queue = split.callNow
    val callPermission = rememberCallPermission { if (queue.isNotEmpty()) onStart(queue) }

    CallPermissionDeniedDialog(visible = callPermission.denied, onDismiss = callPermission.dismissDenied)

    Column(
        modifier = modifier.fillMaxSize().background(DashboardPalette.Background).padding(horizontal = 20.dp),
    ) {
        Column(modifier = Modifier.padding(top = 20.dp, bottom = 8.dp)) {
            Text("الاتصال التلقائي", color = DashboardPalette.Foreground, fontWeight = FontWeight.ExtraBold, fontSize = 26.sp)
            Text("وضع القائمة", color = DashboardPalette.MutedForeground, fontSize = 13.sp)
        }

        Box(
            modifier = Modifier
                .padding(top = 16.dp)
                .align(Alignment.CenterHorizontally)
                .clip(RoundedCornerShape(999.dp))
                .background(DashboardPalette.SurfaceAlt)
                .padding(horizontal = 16.dp, vertical = 8.dp),
        ) {
            Text(
                if (state is LoadState.Loading) "القايمة: جاري التحميل..." else "القايمة: ${queue.size} ليد جاهز",
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                color = DashboardPalette.MutedForeground,
            )
        }

        if (split.notYet.isNotEmpty()) {
            Text(
                "${split.notYet.size} لسه مش وقتهم",
                fontSize = 12.sp,
                color = DashboardPalette.MutedForeground,
                modifier = Modifier.padding(top = 8.dp).align(Alignment.CenterHorizontally),
            )
        }

        Box(modifier = Modifier.fillMaxWidth().padding(top = 40.dp), contentAlignment = Alignment.Center) {
            Box(
                modifier = Modifier
                    .size(180.dp)
                    .clip(CircleShape)
                    .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                    .pressScale()
                    .clickable(enabled = queue.isNotEmpty(), role = Role.Button) { callPermission.request() },
                contentAlignment = Alignment.Center,
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Default.Phone, contentDescription = null, tint = DashboardPalette.PrimaryForeground, modifier = Modifier.size(28.dp))
                    Text(
                        when {
                            state is LoadState.Loading -> "..."
                            queue.isEmpty() -> "مفيش ليدز"
                            else -> "ابدأ الاتصال\nالتلقائي"
                        },
                        color = DashboardPalette.PrimaryForeground,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 16.sp,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
            }
        }

        when (val s = state) {
            LoadState.Loading -> LoadingView()
            is LoadState.Error -> ErrorView(message = s.messageAr, onRetry = { state = LoadState.Loading; reloadKey += 1 })
            else -> if (queue.isNotEmpty()) {
                Row(
                    modifier = Modifier
                        .padding(top = 40.dp)
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(20.dp))
                        .background(DashboardPalette.Surface)
                        .padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier.size(44.dp).clip(CircleShape).background(DashboardPalette.SurfaceAlt),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(Icons.Default.Person, contentDescription = null, tint = DashboardPalette.MutedForeground, modifier = Modifier.size(20.dp))
                    }
                    Column(modifier = Modifier.padding(start = 12.dp)) {
                        val first = queue.first()
                        Text("أول واحد في القايمة:", fontSize = 12.sp, color = DashboardPalette.MutedForeground)
                        Text(first.name, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Foreground)
                        Text(first.phone, fontSize = 12.sp, color = DashboardPalette.MutedForeground)
                        if (first.doctorName != null || first.serviceName != null) {
                            Text(
                                listOfNotNull(first.doctorName, first.serviceName).joinToString(" — "),
                                fontSize = 11.sp,
                                color = DashboardPalette.Primary,
                            )
                        }
                        first.notes?.let { Text("📝 $it", fontSize = 11.sp, color = DashboardPalette.MutedForeground, maxLines = 2) }
                    }
                }
            }
        }
    }
}
