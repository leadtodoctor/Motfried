package com.leadtodoctor.sales.ui.screens

import android.content.Context
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.DailyTarget
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import java.time.LocalDate

/**
 * هدف النهاردة: the target the admin set for this rep, how far today has come against it,
 * a line that keeps the tone easy, and - the moment it is reached - the أشطر شطور stamp
 * coming down on the card.
 *
 * Progress is the phone's own count (the same numbers as the tiles above it), so the bar
 * moves the second a call ends rather than waiting for a sync. The server judges the day
 * from the report the app pushes; both read the same target.
 */
@Composable
fun TargetCard(target: DailyTarget?, targetFailed: Boolean, calls: Int, minutes: Int, modifier: Modifier = Modifier) {
    if (target == null) {
        Column(
            modifier = modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(DashboardPalette.Surface)
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text("هدف النهاردة", fontWeight = FontWeight.Bold, fontSize = 16.sp, color = DashboardPalette.Foreground)
            Text(
                if (targetFailed) "مقدرناش نجيب هدفك دلوقتي - اتأكد من النت واسحب الشاشة لتحديث." else "بنجيب هدف النهاردة…",
                fontSize = 13.sp,
                color = DashboardPalette.MutedForeground,
            )
        }
        return
    }
    val callsTarget = target.callsTarget
    val minutesTarget = target.minutesTarget

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(DashboardPalette.Surface)
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (callsTarget == null && minutesTarget == null) {
            Text("هدف النهاردة", fontWeight = FontWeight.Bold, fontSize = 16.sp, color = DashboardPalette.Foreground)
            Text(
                "لسه مفيش هدف متحدد ليك. لما الأدمن يحدده هيظهر هنا وتقدر تتابع نفسك على مهلك.",
                fontSize = 13.sp,
                color = DashboardPalette.MutedForeground,
            )
            return@Column
        }

        val callsFraction = callsTarget?.let { (calls.toFloat() / it).coerceIn(0f, 1f) }
        val minutesFraction = minutesTarget?.let { (minutes.toFloat() / it).coerceIn(0f, 1f) }
        val overall = listOfNotNull(callsFraction, minutesFraction).minOrNull() ?: 0f
        val reached = (callsTarget == null || calls >= callsTarget) && (minutesTarget == null || minutes >= minutesTarget)

        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Text("هدف النهاردة", fontWeight = FontWeight.Bold, fontSize = 16.sp, color = DashboardPalette.Foreground)
                Text(encouragement(overall, reached), fontSize = 13.sp, color = DashboardPalette.MutedForeground)
            }
            if (reached) StampBadge(dayKey = LocalDate.now().toString())
        }

        callsTarget?.let { goal ->
            TargetBar(label = "مكالمات", value = calls, goal = goal, unit = "مكالمة", fraction = callsFraction ?: 0f)
        }
        minutesTarget?.let { goal ->
            TargetBar(label = "دقايق كلام", value = minutes, goal = goal, unit = "د", fraction = minutesFraction ?: 0f)
        }
    }
}

/** One condition of the target as a bar: label, the numbers, and how full it is. */
@Composable
private fun TargetBar(label: String, value: Int, goal: Int, unit: String, fraction: Float) {
    val done = value >= goal
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(label, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = DashboardPalette.Foreground)
            Text(
                "$value / $goal $unit",
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (done) DashboardPalette.Success else DashboardPalette.Primary,
            )
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(10.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(DashboardPalette.SurfaceAlt),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxHeight()
                    .fillMaxWidth(fraction.coerceAtLeast(if (value > 0) 0.04f else 0f))
                    .clip(RoundedCornerShape(999.dp))
                    .background(
                        Brush.horizontalGradient(
                            if (done) listOf(DashboardPalette.Success, Color(0xFF0E8A50))
                            else listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd),
                        ),
                    ),
            )
        }
    }
}

/**
 * A line for where the day stands. Written to keep the rep company, not to push: the
 * numbers already say how far there is to go, so the words do not need to.
 */
private fun encouragement(fraction: Float, reached: Boolean): String = when {
    reached -> "خلصت هدف النهاردة. براحتك بقى 🎉"
    fraction <= 0f -> "يلا نبدأ على مهلك، مكالمة مكالمة ☕"
    fraction < 0.34f -> "بداية حلوة، كمّل بنفس الهدوء"
    fraction < 0.67f -> "نص السكة تقريباً، ماشي كويس 👌"
    fraction < 0.9f -> "قربت خالص، شوية وتخلّص ✨"
    else -> "على بعد كام مكالمة من الختم 🏅"
}

private const val STAMP_PREFS = "target_stamp"

/**
 * The أشطر شطور stamp. The first time it appears on a given day it comes down like a
 * rubber stamp - big and tilted, landing with a small bounce - and after that it just
 * sits there, so reopening the app does not replay the moment.
 */
@Composable
private fun StampBadge(dayKey: String) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences(STAMP_PREFS, Context.MODE_PRIVATE) }
    val animateNow = remember(dayKey) { prefs.getString("shown", null) != dayKey }
    val scale = remember { Animatable(if (animateNow) 3.2f else 1f) }
    val rotation = remember { Animatable(if (animateNow) -32f else -12f) }
    val alpha = remember { Animatable(if (animateNow) 0f else 1f) }

    LaunchedEffect(dayKey) {
        if (!animateNow) return@LaunchedEffect
        alpha.animateTo(1f, tween(120))
        // A stamp lands hard and settles: a fast drop with one bounce, and the tilt eases
        // to its resting angle at the same time.
        rotation.animateTo(-12f, spring(dampingRatio = 0.55f, stiffness = 380f))
        prefs.edit().putString("shown", dayKey).apply()
    }
    LaunchedEffect(dayKey) {
        if (!animateNow) return@LaunchedEffect
        scale.animateTo(1f, spring(dampingRatio = 0.42f, stiffness = 520f))
    }

    Box(
        modifier = Modifier
            .size(96.dp)
            .graphicsLayer {
                scaleX = scale.value
                scaleY = scale.value
                rotationZ = rotation.value
                this.alpha = alpha.value
                // The shadow follows the coin, not its bounding box - a square shadow
                // under a round stamp is what gave the first version away.
                shape = CircleShape
                clip = false
                shadowElevation = 14f * (1f - (scale.value - 1f).coerceIn(0f, 1f))
            },
        contentAlignment = Alignment.Center,
    ) {
        // Outer ring, inner ring, then the words: the look of an ink stamp rather than a
        // flat chip, with a warm gold that reads as a reward on the cool blue app.
        Box(
            modifier = Modifier
                .size(96.dp)
                .clip(CircleShape)
                .background(Brush.radialGradient(listOf(Color(0xFFFFE08A), Color(0xFFE8B84A))))
                .border(3.dp, Color(0xFFB8860B), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier
                    .size(80.dp)
                    .border(1.5.dp, Color(0xFFB8860B), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                // One text, two short lines, no font padding: the words sit inside the
                // ring instead of the second line sliding under it.
                Text(
                    "أشطر\nشطور",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = Color(0xFF6B4400),
                    textAlign = TextAlign.Center,
                    lineHeight = 18.sp,
                    style = androidx.compose.ui.text.TextStyle(
                        platformStyle = androidx.compose.ui.text.PlatformTextStyle(includeFontPadding = false),
                    ),
                )
            }
        }
    }
}
