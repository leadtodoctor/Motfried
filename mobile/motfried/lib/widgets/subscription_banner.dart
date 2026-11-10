import 'package:flutter/material.dart';
import '../core/session.dart';
import '../core/theme.dart';

/// A thin banner under the app bar whenever the subscription is not comfortably active:
/// a trial countdown, a payment warning, or a read-only notice. Renders nothing when active.
class SubscriptionBanner extends StatelessWidget {
  const SubscriptionBanner({super.key, this.onTap});
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final state = Session.subState;
    if (state == null || state == 'active') return const SizedBox.shrink();

    final (String text, Color color, IconData icon) = switch (state) {
      'trial' || 'trialing' => ('فترة تجريبية${Session.trialEndsAt != null ? ' — تنتهي ${_d(Session.trialEndsAt!)}' : ''}', Pal.primary, Icons.science_outlined),
      'past_due' => ('الدفع متأخر${Session.graceUntil != null ? ' — حتى ${_d(Session.graceUntil!)}' : ''}', Pal.warn, Icons.warning_amber_outlined),
      'payment_pending' => ('الدفع قيد المراجعة', Pal.warn, Icons.hourglass_empty),
      'payment_failed' => ('فشل الدفع — تواصل مع المدير', Pal.error, Icons.error_outline),
      'cancelled' || 'canceled' => ('الاشتراك ملغي', Pal.error, Icons.cancel_outlined),
      'expired' => ('الاشتراك منتهي — للقراءة فقط', Pal.error, Icons.timer_off_outlined),
      'suspended' => ('الحساب موقوف', Pal.error, Icons.lock_outline),
      'none' => ('لا يوجد اشتراك — تواصل مع المدير', Pal.warn, Icons.info_outline),
      _ => ('حالة الاشتراك: $state', Pal.muted, Icons.info_outline),
    };

    final readOnly = Session.isReadOnly;
    return Material(
      color: color.withValues(alpha: 0.14),
      child: InkWell(
        onTap: onTap,
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            child: Row(children: [
              Icon(icon, color: color, size: 18),
              const SizedBox(width: 8),
              Expanded(child: Text(text, style: TextStyle(color: color, fontSize: 13, fontWeight: FontWeight.w600))),
              if (readOnly) const Text('للقراءة فقط', style: TextStyle(color: Pal.muted, fontSize: 12)),
            ]),
          ),
        ),
      ),
    );
  }

  static String _d(DateTime d) => '${d.day}/${d.month}';
}