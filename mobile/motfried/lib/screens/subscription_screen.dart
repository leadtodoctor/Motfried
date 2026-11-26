import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../core/helpers.dart';
import '../widgets/common.dart';
import 'shell.dart';
import 'login_screen.dart';

/// Shows when the company's subscription doesn't allow write access.
/// Lets the rep view data (read-only) or upgrade via billing portal.
class SubscriptionScreen extends StatefulWidget {
  final Map<String, dynamic> entitlement;
  final bool allowReadOnlyAccess;

  const SubscriptionScreen({
    super.key,
    required this.entitlement,
    this.allowReadOnlyAccess = true,
  });

  @override
  State<SubscriptionScreen> createState() => _SubscriptionScreenState();
}

class _SubscriptionScreenState extends State<SubscriptionScreen> {
  bool _loadingPortal = false;

  // Parse backend state (snake_case) to local enum
  EntitlementState get _state {
    final raw = (widget.entitlement['state'] ?? 'none') as String;
    switch (raw) {
      case 'active':
        return EntitlementState.active;
      case 'trial':
      case 'trialing':
        return EntitlementState.trialing;
      case 'past_due':
        return EntitlementState.pastDue;
      case 'cancelled':
      case 'canceled':
        return EntitlementState.canceled;
      case 'suspended':
        return EntitlementState.suspended;
      case 'payment_pending':
        return EntitlementState.paymentPending;
      case 'payment_failed':
        return EntitlementState.paymentFailed;
      case 'expired':
        return EntitlementState.expired;
      default:
        return EntitlementState.none;
    }
  }

  String? get _planName => widget.entitlement['plan']?['name'];
  DateTime? get _graceUntil => widget.entitlement['grace_until'] != null
      ? DateTime.parse(widget.entitlement['grace_until'])
      : null;
  DateTime? get _periodEnd => widget.entitlement['current_period_end'] != null
      ? DateTime.parse(widget.entitlement['current_period_end'])
      : null;
  DateTime? get _trialEnds => widget.entitlement['trial_ends_at'] != null
      ? DateTime.parse(widget.entitlement['trial_ends_at'])
      : null;
  bool get _canceled => widget.entitlement['cancel_at_period_end'] == true;

  @override
  Widget build(BuildContext context) {
    final isReadOnly = widget.entitlement['read_only'] == true;
    final canWork = widget.entitlement['allowed']?['work'] == true;

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                _iconForState(_state),
                const SizedBox(height: 24),
                Text(_titleForState(_state), style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w800), textAlign: TextAlign.center),
                const SizedBox(height: 12),
                Text(_messageForState(_state), style: const TextStyle(color: Pal.muted, fontSize: 15), textAlign: TextAlign.center),
                if (_planName != null) ...[
                  const SizedBox(height: 16),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        children: [
                          Text('الخطة الحالية: $_planName', style: const TextStyle(fontWeight: FontWeight.w700)),
                          if (_trialEnds != null && _state == EntitlementState.trialing)
                            Padding(padding: const EdgeInsets.only(top: 8), child: Text('تنتهي التجربة: ${_formatDate(_trialEnds!)} (${_daysLeft(_trialEnds!)} أيام)', style: const TextStyle(color: Pal.warn))),
                          if (_graceUntil != null && _state == EntitlementState.pastDue)
                            Padding(padding: const EdgeInsets.only(top: 8), child: Text('فترة سماح حتى: ${_formatDate(_graceUntil!)} (${_daysLeft(_graceUntil!)} أيام)', style: const TextStyle(color: Pal.error))),
                          if (_periodEnd != null && (_canceled || _state == EntitlementState.canceled || _state == EntitlementState.expired))
                            Padding(padding: const EdgeInsets.only(top: 8), child: Text('ينتهي الوصول: ${_formatDate(_periodEnd!)}', style: const TextStyle(color: Pal.muted))),
                        ],
                      ),
                    ),
                  ),
                ],
                const SizedBox(height: 24),
                if (!canWork && widget.allowReadOnlyAccess)
                  OutlinedButton.icon(
                    onPressed: () => Navigator.of(context).pushAndRemoveUntil(
                      MaterialPageRoute(builder: (_) => Shell()),
                      (_) => false,
                    ),
                    icon: const Icon(Icons.visibility_outlined),
                    label: const Text('الدخول للقراءة فقط'),
                    style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                  ),
                if (!canWork) ...[
                  if (widget.allowReadOnlyAccess) const SizedBox(height: 12),
                  FilledButton.icon(
                    onPressed: _loadingPortal ? null : _openBillingPortal,
                    icon: _loadingPortal
                        ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Pal.onPrimary))
                        : const Icon(Icons.upgrade_outlined),
                    label: Text(_loadingPortal ? 'جارٍ التحديث…' : 'حدّث حالة الاشتراك'),
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48), backgroundColor: Pal.primaryFill, foregroundColor: Pal.onPrimary),
                  ),
                ],
                const SizedBox(height: 16),
                TextButton(
                  onPressed: () async {
                    await Session.clear();
                    if (!mounted) return;
                    Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => LoginScreen()), (_) => false);
                  },
                  child: const Text('تسجيل الخروج', style: TextStyle(color: Pal.muted)),
                ),
                const SizedBox(height: 8),
                Text('متفرّد $appVersionName', style: const TextStyle(color: Pal.muted, fontSize: 12)),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _iconForState(EntitlementState s) {
    switch (s) {
      case EntitlementState.trialing:
        return const Icon(Icons.bolt_outlined, size: 64, color: Pal.warn);
      case EntitlementState.pastDue:
      case EntitlementState.paymentPending:
      case EntitlementState.paymentFailed:
        return const Icon(Icons.payment_outlined, size: 64, color: Pal.error);
      case EntitlementState.canceled:
      case EntitlementState.expired:
        return const Icon(Icons.subscriptions_outlined, size: 64, color: Pal.muted);
      case EntitlementState.suspended:
        return const Icon(Icons.block_outlined, size: 64, color: Pal.error);
      default:
        return const Icon(Icons.lock_outline, size: 64, color: Pal.muted);
    }
  }

  String _titleForState(EntitlementState s) {
    switch (s) {
      case EntitlementState.trialing:
        return 'فترة تجريبية';
      case EntitlementState.active:
        return 'الاشتراك نشط';
      case EntitlementState.pastDue:
        return 'الدفعة متعثرة';
      case EntitlementState.paymentPending:
        return 'الدفع قيد المراجعة';
      case EntitlementState.paymentFailed:
        return 'فشل الدفع';
      case EntitlementState.canceled:
        return 'الاشتراك ملغي';
      case EntitlementState.expired:
        return 'الاشتراك منتهي';
      case EntitlementState.suspended:
        return 'الحساب معلق';
      default:
        return 'لا يوجد اشتراك';
    }
  }

  String _messageForState(EntitlementState s) {
    switch (s) {
      case EntitlementState.trialing:
        return 'يمكنك تجربة كل الميزات مجاناً. بعد انتهاء التجربة، ستحتاج للاشتراك لمتابعة العمل.';
      case EntitlementState.active:
        return 'اشتراكك نشط. يمكنك استخدام كل الميزات.';
      case EntitlementState.pastDue:
        return 'فشلت آخر محاولة دفع. لديك فترة سماح لإصلاح الدفعة قبل إيقاف الخدمة.';
      case EntitlementState.paymentPending:
        return 'الدفع قيد المراجعة. سيتم تفعيل الاشتراك بمجرد تأكيد الدفع.';
      case EntitlementState.paymentFailed:
        return 'فشل الدفع. تواصل مع الإدارة لتحديث طريقة الدفع.';
      case EntitlementState.canceled:
        return 'تم إلغاء الاشتراك. يمكنك الوصول للبيانات حتى نهاية الفترة المدفوعة.';
      case EntitlementState.expired:
        return 'الاشتراك منتهي — للقراءة فقط. جدد الاشتراك لاستعادة الوصول الكامل.';
      case EntitlementState.suspended:
        return 'تم تعليق الحساب. تواصل مع الإدارة لمعرفة السبب.';
      default:
        return 'هذا الحساب غير مرتبط باشتراك نشط. تواصل مع مدير الشركة لتفعيل الخدمة.';
    }
  }

  String _ctaForState(EntitlementState s) {
    switch (s) {
      case EntitlementState.trialing:
        return 'الاشتراك الآن';
      case EntitlementState.pastDue:
        return 'تحديث طريقة الدفع';
      case EntitlementState.paymentPending:
        return 'مراجعة الدفع';
      case EntitlementState.paymentFailed:
        return 'إصلاح الدفع';
      case EntitlementState.canceled:
        return 'إعادة تفعيل الاشتراك';
      case EntitlementState.expired:
        return 'تجديد الاشتراك';
      case EntitlementState.suspended:
        return 'تواصل مع الدعم';
      default:
        return 'تفعيل الاشتراك';
    }
  }

  String _formatDate(DateTime d) => '${d.day}/${d.month}/${d.year}';
  int _daysLeft(DateTime d) => d.difference(DateTime.now()).inDays.clamp(0, 999);

  /// Paying happens on the web by the company admin; here the app only re-reads the server's answer.
  Future<void> _openBillingPortal() async {
    setState(() => _loadingPortal = true);
    try {
      final ent = await Api.fetchEntitlement();
      await Session.updateEntitlement(ent);
      if (!mounted) return;
      if (ent.canWork) {
        Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const Shell()), (_) => false);
        return;
      }
      toast(context, 'الاشتراك غير مفعّل بعد — ادخل الموقع بحساب المدير وأكمل الدفع');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    } finally {
      if (mounted) setState(() => _loadingPortal = false);
    }
  }
}

enum EntitlementState { active, trialing, pastDue, paymentPending, paymentFailed, canceled, expired, suspended, none }