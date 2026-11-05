package com.leadtodoctor.sales.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.LinkedDoctor
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.ui.theme.formFieldColors
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import kotlinx.coroutines.launch

/**
 * ليد جديد: a name and a number that reached the rep outside the system - a WhatsApp
 * message, a referral - typed in and put straight on their list under one of their
 * doctors. A number the system already knows is not duplicated; the dialog says whose
 * it is and, when it is the rep's own, opens it.
 */
@Composable
fun NewLeadDialog(
    session: SessionStore,
    onDismiss: () -> Unit,
    onCreated: (Lead) -> Unit,
    onOpenExisting: (Int) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var whatsapp by remember { mutableStateOf("") }
    var notes by remember { mutableStateOf("") }
    var doctors by remember { mutableStateOf<List<LinkedDoctor>>(emptyList()) }
    var doctorId by remember { mutableStateOf<Int?>(null) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var existingMine by remember { mutableStateOf<Int?>(null) }

    LaunchedEffect(Unit) {
        val token = session.token ?: return@LaunchedEffect
        doctors = runCatching { ApiClient.getMyDoctors(token) }.getOrDefault(emptyList())
        doctorId = doctors.firstOrNull()?.id
    }

    fun save() {
        val token = session.token ?: return
        if (name.isBlank()) { error = "اكتب اسم العميل"; return }
        if (phone.isBlank()) { error = "اكتب رقم التليفون"; return }
        saving = true
        error = null
        existingMine = null
        scope.launch {
            try {
                val lead = ApiClient.createLead(token, name.trim(), phone.trim(), whatsapp.trim().ifBlank { null }, notes.trim().ifBlank { null }, doctorId)
                onCreated(lead)
            } catch (e: ApiClient.DuplicateLeadException) {
                error = e.message
                if (e.mine) existingMine = e.leadId
            } catch (e: Exception) {
                error = arabicErrorMessage(e, "مقدرناش نضيف الليد، حاول تاني")
            } finally {
                saving = false
            }
        }
    }

    AlertDialog(
        onDismissRequest = { if (!saving) onDismiss() },
        containerColor = DashboardPalette.Surface,
        titleContentColor = DashboardPalette.Foreground,
        textContentColor = DashboardPalette.MutedForeground,
        title = { Text("ليد جديد") },
        text = {
            Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("رقم واسم وصلوك برّه السيستم؟ ضيفهم هنا وهيبقوا على قايمتك على طول.", fontSize = 12.sp)
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("الاسم") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    colors = formFieldColors(),
                )
                OutlinedTextField(
                    value = phone,
                    onValueChange = { phone = it },
                    label = { Text("رقم التليفون") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    modifier = Modifier.fillMaxWidth(),
                    colors = formFieldColors(),
                )
                OutlinedTextField(
                    value = whatsapp,
                    onValueChange = { whatsapp = it },
                    label = { Text("رقم الواتساب (لو مختلف)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    modifier = Modifier.fillMaxWidth(),
                    colors = formFieldColors(),
                )
                OutlinedTextField(
                    value = notes,
                    onValueChange = { notes = it },
                    label = { Text("ملاحظة (اختياري)") },
                    minLines = 2,
                    maxLines = 3,
                    modifier = Modifier.fillMaxWidth(),
                    colors = formFieldColors(),
                )
                if (doctors.size > 1) {
                    Text("تحت أنهي دكتور؟", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Foreground)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        doctors.forEach { d ->
                            val selected = d.id == doctorId
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(if (selected) DashboardPalette.Primary else DashboardPalette.SurfaceAlt)
                                    .clickable(role = Role.Button) { doctorId = d.id }
                                    .padding(horizontal = 12.dp, vertical = 6.dp),
                            ) {
                                Text(d.name, fontSize = 12.sp, color = if (selected) DashboardPalette.PrimaryForeground else DashboardPalette.Foreground)
                            }
                        }
                    }
                }
                error?.let { Text(it, color = DashboardPalette.Destructive, fontSize = 12.sp) }
                existingMine?.let { id ->
                    TextButton(onClick = { onOpenExisting(id) }) { Text("افتح الليد الموجود", color = DashboardPalette.Primary) }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { save() }, enabled = !saving) { Text(if (saving) "..." else "أضف", color = DashboardPalette.Primary) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !saving) { Text("إلغاء", color = DashboardPalette.MutedForeground) }
        },
    )
}
