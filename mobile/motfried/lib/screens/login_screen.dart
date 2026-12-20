import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/recording_queue.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/motion.dart';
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
  final _passFocus = FocusNode();
  bool _busy = false, _show = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    // The number used last time is filled in: after a wrong password or an expired session only the password is typed again.
    _phone.text = Session.lastPhone;
    if (widget.expired) _error = 'انتهت الجلسة، يرجى إدخال كلمة المرور مرة أخرى';
    if (_phone.text.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _passFocus.requestFocus();
      });
    }
  }

  @override
  void dispose() {
    _phone.dispose();
    _pass.dispose();
    _passFocus.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    if (_phone.text.trim().isEmpty || _pass.text.isEmpty) {
      setState(() => _error = 'أدخل الإيميل أو رقم الهاتف، وكلمة المرور');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    await Session.saveLastPhone(_phone.text);
    try {
      // Email or phone + password signs in directly; the Setter goes on to choosing the work line.
      // the account works on one phone: this phone's id (and its maker and model, for the company to recognise it)
      final dev = await RecordingChannel.device();
      final deviceName = [dev['manufacturer'], dev['model']].whereType<Object>().map((e) => '$e').where((s) => s.isNotEmpty).join(' ');
      final res = await Api.request('POST', '/login', body: {
        'identifier': _phone.text.trim(),
        'password': _pass.text,
        'deviceId': await Session.deviceId(),
        if (deviceName.isNotEmpty) 'deviceName': deviceName,
      }, auth: false);
      final user = (res['user'] as Map?) ?? {};
      final company = (res['company'] as Map?) ?? {};
      // what another account left unsent on this phone is dropped before anything is sent under this one
      await Session.claimFor(user['id'] != null ? '${user['id']}:${company['id'] ?? ''}' : 'login:${_phone.text.trim().toLowerCase()}');
      await Session.save(token: '${res['token']}', name: '${user['name'] ?? ''}', company: '${company['name'] ?? ''}');
      // only calls from when this account joined its company count; earlier ones on this phone belong to someone else
      await Session.saveJoinedAt(user['joinedAt']);
      // Keep the subscription state the server returned; gate work behind it.
      await Session.saveEntitlement(res['entitlement'] as Map<String, dynamic>?);
      final terms = company['terms'];
      await Session.saveTerms(terms is Map ? Map<String, dynamic>.from(terms) : null);
      await Session.saveCallRecording(company['callRecording']);
      await Session.savePlanFollowup(company['planFollowup']);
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
      // the email or number stays as typed; only the password is cleared and focused for another try
      final wrong = e is ApiException && (e.status == 401 || e.status == 400);
      setState(() => _error = wrong ? 'كلمة المرور غير صحيحة، أو الإيميل / رقم الهاتف غير مسجّل' : errorText(e));
      if (wrong && mounted) {
        _pass.clear();
        _passFocus.requestFocus();
      }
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
          title: const Text('يجب تغيير كلمة المرور'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(controller: next, obscureText: true, decoration: const InputDecoration(labelText: 'كلمة المرور الجديدة')),
            if (err != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(err!, style: TextStyle(color: Pal.error))),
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
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Pal.heroTop, Pal.bg, Pal.bg, Pal.ink],
            stops: [0, 0.35, 0.7, 1],
          ),
        ),
        child: Stack(children: [
          Positioned.fill(child: DriftingGlow(colors: [Pal.primaryFill.withValues(alpha: 0.2), Pal.accent.withValues(alpha: 0.25)])),
          SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Reveal(
                  dy: 28,
                  duration: const Duration(milliseconds: 900),
                  child: Container(
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(28), boxShadow: [BoxShadow(color: Pal.primaryFill.withValues(alpha: 0.33), blurRadius: 48, offset: Offset(0, 16))]),
                    child: ClipRRect(borderRadius: BorderRadius.circular(28), child: Image.asset('assets/logo.png', width: 112, height: 112)),
                  ),
                ),
                const SizedBox(height: 16),
                Reveal(delay: Duration(milliseconds: 120), child: Text('متفرّد', style: TextStyle(color: Pal.heading, fontSize: 30, fontWeight: FontWeight.w800))),
                const SizedBox(height: 4),
                Reveal(delay: Duration(milliseconds: 200), child: Text('تطبيق فريق المبيعات', style: TextStyle(color: Pal.muted))),
                const SizedBox(height: 28),
                Reveal(
                  delay: const Duration(milliseconds: 300),
                  child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Text('دخول موظف المبيعات', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 18, color: Pal.heading)),
                      const SizedBox(height: 16),
                      TextField(
                        controller: _phone,
                        keyboardType: TextInputType.emailAddress,
                        autocorrect: false,
                        enableSuggestions: false,
                        textDirection: TextDirection.ltr,
                        decoration: const InputDecoration(labelText: 'الإيميل أو رقم الهاتف', hintText: 'name@mail.com أو 01X XXXX XXXX', prefixIcon: Icon(Icons.person_outline)),
                      ),
                      const SizedBox(height: 14),
                      TextField(
                        controller: _pass,
                        focusNode: _passFocus,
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
                            child: Text(_error!, style: TextStyle(color: Pal.error)),
                          ),
                        ),
                      const SizedBox(height: 18),
                      PressScale(child: FilledButton(onPressed: _busy ? null : _login, child: Text(_busy ? 'جارٍ الدخول…' : 'دخول'))),
                    ]),
                  ),
                  ),
                ),
                const SizedBox(height: 20),
                Reveal(delay: Duration(milliseconds: 420), child: Text('نسخة $appVersionName', style: TextStyle(color: Pal.muted, fontSize: 12))),
              ]),
            ),
          ),
          ),
        ]),
      ),
    );
  }
}
