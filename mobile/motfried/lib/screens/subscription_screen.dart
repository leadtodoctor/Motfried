import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../core/helpers.dart';
import 'shell.dart';
import 'work_line_screen.dart';
import '../core/sign_out.dart';
import 'login_screen.dart';

/// Shown after signing in when the company's subscription does not allow work. It says the work is paused and who to
/// ask; the subscription itself is spoken of on the web dashboard only.
class SubscriptionScreen extends StatefulWidget {
  const SubscriptionScreen({super.key});

  @override
  State<SubscriptionScreen> createState() => _SubscriptionScreenState();
}

class _SubscriptionScreenState extends State<SubscriptionScreen> {
  bool _checking = false;

  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.pause_circle_outline_rounded, size: 64, color: Pal.muted),
                  const SizedBox(height: 24),
                  const Text(workPaused, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, height: 1.5), textAlign: TextAlign.center),
                  const SizedBox(height: 24),
                  OutlinedButton.icon(
                    onPressed: _enter,
                    icon: const Icon(Icons.visibility_outlined),
                    label: const Text('الدخول للقراءة فقط'),
                    style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                  ),
                  const SizedBox(height: 12),
                  FilledButton.icon(
                    onPressed: _checking ? null : _check,
                    icon: _checking
                        ? SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Pal.onPrimary))
                        : const Icon(Icons.refresh_rounded),
                    label: Text(_checking ? 'جارٍ التحديث…' : 'حاول مرة أخرى'),
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48), backgroundColor: Pal.primaryFill, foregroundColor: Pal.onPrimary),
                  ),
                  const SizedBox(height: 16),
                  TextButton(
                    onPressed: () async {
                      await signOut();
                      if (!context.mounted) return;
                      Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => LoginScreen()), (_) => false);
                    },
                    child: Text('تسجيل الخروج', style: TextStyle(color: Pal.muted)),
                  ),
                  const SizedBox(height: 8),
                  Text('متفرّد $appVersionName', style: TextStyle(color: Pal.muted, fontSize: 12)),
                ],
              ),
            ),
          ),
        ),
      );

  void _enter() => Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => Session.workLineChosen ? const Shell() : const WorkLineScreen()),
        (_) => false,
      );

  /// Paying happens on the web by the company admin; here the app only re-reads the server's answer.
  Future<void> _check() async {
    setState(() => _checking = true);
    try {
      await Session.updateEntitlement(await Api.fetchEntitlement());
      if (!mounted) return;
      if (Session.canWork) return _enter();
      toast(context, workPaused);
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }
}
