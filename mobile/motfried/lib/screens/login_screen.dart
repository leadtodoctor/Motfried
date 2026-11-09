import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../core/theme.dart';
import 'shell.dart';
import 'subscription_screen.dart';
import 'work_line_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, this.expired = false});
  final bool expired;
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _phone = TextEditingController();
  final _pass = TextEditingController();
  bool _busy = false, _show = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (widget.expired) _error = 'الجلسة انتهت، سجّل دخول تاني';
  }

  Future<void> _login() async {
    if (_phone.text.trim().isEmpty || _pass.text.isEmpty) {
      setState(() => _error = 'اكتب رقم التليفون وكلمة المرور');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await Api.request('POST', '/login', body: {'phone': _phone.text.trim(), 'password': _pass.text}, auth: false);
      final user = (res['user'] as Map?) ?? {};
      final company = (res['company'] as Map?) ?? {};
      await Session.save(token: '${res['token']}', name: '${user['name'] ?? ''}', company: '${company['name'] ?? ''}');
      // Keep the subscription state the server returned; gate work behind it.
      await Session.saveEntitlement(res['entitlement'] as Map<String, dynamic>?);
      if (!mounted) return;
      if (res['must_change_password'] == true) await _forceChange();
      if (!mounted) return;
      // A company whose subscription does not allow work sees the explanation first.
      if (!Session.canWork) {
        Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (_) => SubscriptionScreen(entitlement: Session.entitlement?.toJson() ?? {})),
          (_) => false,
        );
        return;
      }
      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => Session.workLineChosen ? const Shell() : const WorkLineScreen()),
        (_) => false,
      );
    } catch (e) {
      setState(() => _error = e is ApiException && e.status == 401 ? 'رقم التليفون أو كلمة المرور غلط' : errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _forceChange() async {
    final cur = TextEditingController(text: _pass.text);
    final next = TextEditingController();
    String? err;
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => AlertDialog(
          backgroundColor: Pal.high,
          title: const Text('لازم تغيّر كلمة المرور'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(controller: next, obscureText: true, decoration: const InputDecoration(labelText: 'كلمة المرور الجديدة')),
            if (err != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(err!, style: const TextStyle(color: Pal.error))),
          ]),
          actions: [
            TextButton(
              onPressed: () async {
                try {
                  final r = await Api.post('/me/password', {'currentPassword': cur.text, 'newPassword': next.text});
                  if (r['token'] != null) await Session.save(token: '${r['token']}', name: Session.name);
                  if (c.mounted) Navigator.pop(c);
                } catch (e) {
                  set(() => err = errorText(e));
                }
              },
              child: const Text('حفظ'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(
          gradient: RadialGradient(center: Alignment(0.9, -0.9), radius: 1.0, colors: [Color(0x335590EE), Pal.bg]),
        ),
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Container(
                  width: 68,
                  height: 68,
                  decoration: BoxDecoration(color: Pal.card, borderRadius: BorderRadius.circular(18), border: Border.all(color: Pal.border)),
                  child: const Icon(Icons.call, color: Pal.primary, size: 32),
                ),
                const SizedBox(height: 16),
                const Text('متفرّد', style: TextStyle(fontSize: 30, fontWeight: FontWeight.w800)),
                const Text('تطبيق فريق المبيعات', style: TextStyle(color: Pal.muted)),
                const SizedBox(height: 28),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      const Text('دخول موظف المبيعات', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                      const SizedBox(height: 16),
                      TextField(
                        controller: _phone,
                        keyboardType: TextInputType.phone,
                        textDirection: TextDirection.ltr,
                        decoration: const InputDecoration(labelText: 'رقم التليفون', hintText: '01X XXXX XXXX', prefixIcon: Icon(Icons.phone_outlined)),
                      ),
                      const SizedBox(height: 14),
                      TextField(
                        controller: _pass,
                        obscureText: !_show,
                        textDirection: TextDirection.ltr,
                        onSubmitted: (_) => _login(),
                        decoration: InputDecoration(
                          labelText: 'كلمة المرور',
                          prefixIcon: const Icon(Icons.lock_outline),
                          suffixIcon: IconButton(icon: Icon(_show ? Icons.visibility_off : Icons.visibility), onPressed: () => setState(() => _show = !_show)),
                        ),
                      ),
                      if (_error != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 12),
                          child: Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(color: Pal.error.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(8)),
                            child: Text(_error!, style: const TextStyle(color: Pal.error)),
                          ),
                        ),
                      const SizedBox(height: 18),
                      FilledButton(onPressed: _busy ? null : _login, child: Text(_busy ? 'جاري الدخول...' : 'دخول')),
                    ]),
                  ),
                ),
                const SizedBox(height: 20),
                const Text('نسخة $appVersionName', style: TextStyle(color: Pal.muted, fontSize: 12)),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
