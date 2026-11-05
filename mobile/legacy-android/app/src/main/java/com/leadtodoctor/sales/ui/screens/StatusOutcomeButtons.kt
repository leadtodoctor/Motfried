package com.leadtodoctor.sales.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.LeadStatus
import com.leadtodoctor.sales.data.statusColor
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale

/**
 * Grid of the call-disposition outcomes (everything except NEW/FOLLOW_UP, which has its
 * own flow).
 *
 * @param respondedEnabled whether the outcomes that need call evidence on the server
 *   (everything but "لم يرد") can be tapped. False while READ_CALL_LOG is not granted:
 *   the server would refuse them anyway, so the buttons say so instead of failing.
 * @param selected the outcome the rep has picked but not yet confirmed with "تم". The
 *   buttons choose; the panel's "تم" is what submits, together with the notes.
 */
@Composable
fun StatusOutcomeButtons(
    submitting: Boolean,
    respondedEnabled: Boolean = true,
    selected: LeadStatus? = null,
    onSelect: (LeadStatus) -> Unit,
) {
    if (submitting) {
        CircularProgressIndicator(color = DashboardPalette.Primary)
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LeadStatus.callOutcomes.chunked(2).forEach { rowItems ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                rowItems.forEach { status ->
                    val tint = statusColor(status)
                    val enabled = respondedEnabled || status == LeadStatus.NO_ANSWER
                    val isSelected = status == selected
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .alpha(if (enabled) 1f else 0.4f)
                            .clip(RoundedCornerShape(14.dp))
                            .background(tint.copy(alpha = if (isSelected) 0.3f else 0.12f))
                            .border(if (isSelected) 2.dp else 0.dp, if (isSelected) tint else tint.copy(alpha = 0f), RoundedCornerShape(14.dp))
                            .pressScale()
                            .clickable(enabled = enabled, role = Role.Button) { onSelect(status) }
                            .padding(vertical = 13.dp),
                        horizontalArrangement = Arrangement.Center,
                    ) {
                        Text(
                            if (isSelected) "✓ ${status.label}" else status.label,
                            textAlign = TextAlign.Center,
                            color = tint,
                            fontWeight = if (isSelected) FontWeight.Bold else FontWeight.SemiBold,
                            fontSize = 13.sp,
                        )
                    }
                }
                if (rowItems.size == 1) Spacer(modifier = Modifier.weight(1f))
            }
        }
    }
}
