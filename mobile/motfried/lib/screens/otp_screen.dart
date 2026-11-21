import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/api.dart';
import '../core/theme.dart';
import '../widgets/motion.dart';

/// Sign-in, step 2: the six-digit code sent to the account's email.
/// Pops with the session the server returned once the code is right.
class OtpScreen extends StatefulWidget {
  const OtpScreen({super.key, required this.otpToken, required this.email, this.minutes = 10});
  final String otpToken;
  final String email;
  final int minutes;

  @override
  State<OtpScreen> createState() => _OtpScreenState();
}

class _OtpScreenState extends State<OtpScreen> with SingleTickerProviderStateMixin {
  static const _len = 6;
  final _code = TextEditingController();
  final _focus = FocusNode();
  late final AnimationController _shake = AnimationController(vsync: this, duration: const Duration(milliseconds: 320));
  late String _token = widget.otpToken;
  bool _busy = false, _invalid = false;
  String? _error, _info;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _focus.requestFocus());
  }

  @override
  void dispose() {
    _code.dispose();
    _focus.dispose();
    _shake.dispose();
    super.dispose();
  }

  void _changed(String v) {
    final digits = v.replaceAll(RegExp(r'\D'), '');
    final clipped = digits.length > _len ? digits.substring(0, _len) : digits;
    if (clipped != v) {
      _code.value = TextEditingValue(text: clipped, selection: TextSelection.collapsed(offset: clipped.length));
    }
    setState(() {
      _invalid = false;
      _error = null;
    });
    if (clipped.length == _len) _verify();
  }

  Future<void> _verify() async {
    if (_busy || _code.text.length != _len) return;
    setState(() => _busy = true);
    try {
      final res = await Api.request('POST', '/login/verify', body: {'otp_token': _token, 'code': _code.text}, auth: false);
      if (mounted) Navigator.of(context).pop(res);
    } catch (e) {
      if (!mounted) return;
      final expired = e is ApiException && e.status == 401;
      setState(() {
        _invalid = true;
        _error = e is ApiException ? e.message : errorText(e);
        _code.clear();
      });
      _shake.forward(from: 0);
      HapticFeedback.mediumImpact();
      if (expired) {
        await Future<void>.delayed(const Duration(milliseconds: 1400));
        if (mounted) Navigator.of(context).pop();
      } else {
        _focus.requestFocus();
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _resend() async {
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      final res = await Api.request('POST', '/login/resend', body: {'otp_token': _token}, auth: false);
      _token = '${res['otp_token'] ?? _token}';
      if (mounted) setState(() => _info = 'أرسلنا رمزاً جديداً، والرمز السابق لم يعد يعمل');
    } catch (e) {
      if (mounted) setState(() => _error = e is ApiException ? e.message : errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _box(int i) {
    final text = _code.text;
    final filled = i < text.length;
    final active = _focus.hasFocus && i == text.length.clamp(0, _len - 1) && !_busy;
    final border = _invalid ? Pal.error : active ? Pal.accent : filled ? Pal.borderStrong : Pal.border;
    return AnimatedContainer(
      duration: const Duration(milliseconds: 140),
      width: 46,
      height: 56,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: _invalid ? Pal.error.withValues(alpha: 0.06) : filled ? Pal.card2 : Pal.card,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: border, width: active ? 2 : 1.5),
        boxShadow: active ? [BoxShadow(color: Pal.accent.withValues(alpha: 0.18), blurRadius: 0, spreadRadius: 3)] : null,
      ),
      child: Text(filled ? text[i] : '', style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: Pal.heading)),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(backgroundColor: Colors.transparent, elevation: 0, foregroundColor: Pal.heading),
      backgroundColor: Pal.bg,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Reveal(
              dy: 20,
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(20, 24, 20, 20),
                  child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Center(
                      child: Container(
                        width: 56,
                        height: 56,
                        decoration: const BoxDecoration(color: Pal.high, shape: BoxShape.circle),
                        child: const Icon(Icons.mark_email_read_outlined, color: Pal.accent, size: 28),
                      ),
                    ),
                    const SizedBox(height: 14),
                    const Text('أدخل رمز الدخول', textAlign: TextAlign.center, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 18, color: Pal.heading)),
                    const SizedBox(height: 6),
                    const Text('أرسلنا رمزاً من 6 أرقام إلى', textAlign: TextAlign.center, style: TextStyle(color: Pal.muted)),
                    const SizedBox(height: 2),
                    Text(widget.email, textAlign: TextAlign.center, textDirection: TextDirection.ltr, style: const TextStyle(fontWeight: FontWeight.w700, color: Pal.text)),
                    const SizedBox(height: 20),
                    // one hidden field holds the code (typing, Backspace, paste and the keyboard's code suggestion);
                    // the six boxes only show it
                    Stack(alignment: Alignment.center, children: [
                      Opacity(
                        opacity: 0,
                        child: SizedBox(
                          height: 56,
                          child: TextField(
                            controller: _code,
                            focusNode: _focus,
                            enabled: !_busy,
                            autofillHints: const [AutofillHints.oneTimeCode],
                            keyboardType: TextInputType.number,
                            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(_len)],
                            onChanged: _changed,
                            showCursor: false,
                            enableInteractiveSelection: true,
                          ),
                        ),
                      ),
                      GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () {
                          _focus.requestFocus();
                          SystemChannels.textInput.invokeMethod('TextInput.show');
                        },
                        child: AnimatedBuilder(
                          animation: _shake,
                          builder: (context, child) {
                            final t = _shake.value;
                            final dx = t == 0 ? 0.0 : 6 * (1 - t) * (((t * 8).floor().isEven) ? 1 : -1);
                            return Transform.translate(offset: Offset(dx, 0), child: child);
                          },
                          child: Directionality(
                            textDirection: TextDirection.ltr,
                            child: ListenableBuilder(
                              listenable: Listenable.merge([_code, _focus]),
                              builder: (context, child) => FittedBox(
                                child: Row(mainAxisSize: MainAxisSize.min, children: [
                                  for (var i = 0; i < _len; i++) ...[if (i > 0) const SizedBox(width: 8), _box(i)],
                                ]),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ]),
                    const SizedBox(height: 12),
                    Text('الرمز صالح ${widget.minutes} دقائق. افحص مجلد Spam إن لم تجده.', textAlign: TextAlign.center, style: const TextStyle(color: Pal.muted, fontSize: 12)),
                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(color: Pal.error.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(8)),
                        child: Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Pal.error)),
                      ),
                    ],
                    if (_info != null) ...[
                      const SizedBox(height: 12),
                      Text(_info!, textAlign: TextAlign.center, style: const TextStyle(color: Pal.teal)),
                    ],
                    const SizedBox(height: 18),
                    PressScale(
                      child: FilledButton(
                        onPressed: _busy || _code.text.length != _len ? null : _verify,
                        child: Text(_busy ? 'جارٍ التحقق...' : 'تأكيد ودخول'),
                      ),
                    ),
                    const SizedBox(height: 6),
                    Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                      TextButton(onPressed: _busy ? null : _resend, child: const Text('أرسل الرمز مرة أخرى')),
                      TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('رجوع')),
                    ]),
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
