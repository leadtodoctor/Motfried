import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/phone_setup.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/auto_record_help.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';
import 'chat_screen.dart';
import 'login_screen.dart';
import 'phone_setup_screen.dart';
import 'work_line_screen.dart';

/// The Setter's account: who they are, talking to the company, the phone's permissions, and leaving (sign out, or
/// untying the account from this phone to move to another one).
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key, this.onChanged});
  final VoidCallback? onChanged;
  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  int _setupMissing = 0;

  @override
  void initState() {
    super.initState();
    _loadSetup();
  }

  Future<void> _loadSetup() async {
    final s = await PhoneSetup.state();
    if (mounted) setState(() => _setupMissing = s?.missing ?? 0);
  }

  Future<void> _leave() async {
    await PhoneSetup.cancel();
    await Session.clear();
    if (!mounted) return;
    Navigator.of(context, rootNavigator: true).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false);
  }

  Future<void> _logout() async {
    if (!await confirm(context, 'تسجيل الخروج', 'هتخرج من حسابك على الهاتف ده. تقدر تدخل تاني في أي وقت.', yes: 'خروج')) return;
    await _leave();
  }

  Future<void> _unbind() async {
    final pw = TextEditingController();
    String? error;
    var busy = false;
    final done = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (d) => StatefulBuilder(
        builder: (d, set) => AlertDialog(
          title: const Text('إلغاء ربط الجهاز'),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text(
              'حسابك مربوط بالهاتف ده. لو ألغيت الربط هتخرج من الحساب هنا، وتقدر تدخل من هاتف تاني. اكتب كلمة المرور للتأكيد.',
              style: TextStyle(color: Pal.muted, height: 1.5),
            ),
            const SizedBox(height: 14),
            TextField(
              controller: pw,
              obscureText: true,
              autofocus: true,
              decoration: InputDecoration(hintText: 'كلمة المرور', prefixIcon: const Icon(Icons.lock_outline), errorText: error),
            ),
          ]),
          actions: [
            TextButton(onPressed: busy ? null : () => Navigator.pop(d, false), child: const Text('رجوع', style: TextStyle(color: Pal.muted))),
            TextButton(
              onPressed: busy
                  ? null
                  : () async {
                      if (pw.text.isEmpty) {
                        set(() => error = 'اكتب كلمة المرور');
                        return;
                      }
                      set(() {
                        busy = true;
                        error = null;
                      });
                      try {
                        await Api.post('/me/unbind-device', {'password': pw.text});
                        if (d.mounted) Navigator.pop(d, true);
                      } catch (e) {
                        set(() {
                          busy = false;
                          error = errorText(e);
                        });
                      }
                    },
              child: Text(busy ? 'جارٍ الإلغاء…' : 'ألغِ الربط', style: const TextStyle(color: Pal.error)),
            ),
          ],
        ),
      ),
    );
    pw.dispose();
    if (done != true || !mounted) return;
    toast(context, 'اتلغى ربط الهاتف ✓');
    await _leave();
  }

  Widget _group(String title, List<Widget> rows) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SectionTitle(title),
        Card(child: Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Column(children: rows))),
      ]);

  @override
  Widget build(BuildContext context) {
    final name = Session.name.isEmpty ? 'أهلاً' : Session.name;
    final plan = Session.planName;
    return SafeArea(
      child: RefreshIndicator(
        onRefresh: _loadSetup,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 24), children: staggered([
          const ScreenHeader('حسابي'),
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(24),
              gradient: const LinearGradient(begin: AlignmentDirectional.topStart, end: AlignmentDirectional.bottomEnd, colors: [Pal.high, Pal.card]),
              border: Border.all(color: Pal.border),
            ),
            child: Row(children: [
              Avatar(name, size: 64),
              const SizedBox(width: 14),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: Pal.heading)),
                  if (Session.companyName.isNotEmpty) Text(Session.companyName, style: const TextStyle(color: Pal.muted)),
                  if (Session.lastPhone.isNotEmpty)
                    Padding(padding: const EdgeInsets.only(top: 2), child: Text(Session.lastPhone, textDirection: TextDirection.ltr, style: mono.copyWith(color: Pal.muted, fontSize: 13))),
                  if (plan != null && plan.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Chip2(plan, color: Pal.primary)),
                ]),
              ),
            ]),
          ),
          _group('الإدارة', [
            ActionRow(
              icon: Icons.forum_outlined,
              title: 'تواصل مع الإدارة',
              subtitle: 'راسل مسؤول الشركة واستلم الرد هنا',
              onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ChatScreen())),
            ),
          ]),
          _group('الهاتف', [
            ActionRow(
              icon: Icons.admin_panel_settings_outlined,
              title: 'صلاحيات الهاتف',
              subtitle: _setupMissing > 0 ? 'ناقص $_setupMissing ${_setupMissing == 1 ? 'خطوة' : 'خطوات'} عشان المزامنة والتنبيهات تشتغل والتطبيق مقفول' : 'كل الصلاحيات جاهزة',
              color: _setupMissing > 0 ? Pal.warn : Pal.teal,
              onTap: () async {
                await Navigator.push(context, MaterialPageRoute(builder: (_) => const PhoneSetupScreen()));
                _loadSetup();
              },
            ),
            const Divider(indent: 66),
            ActionRow(
              icon: Icons.mic_none_rounded,
              title: 'تسجيل المكالمات تلقائيًا',
              subtitle: 'إزاي تشغّل مسجّل المكالمات في هاتفك',
              onTap: () => AutoRecordHelp.show(context),
            ),
            const Divider(indent: 66),
            ActionRow(
              icon: Icons.sim_card_outlined,
              title: 'خط العمل',
              subtitle: 'الشريحة اللي بتتحسب منها مكالماتك',
              onTap: () async {
                await Navigator.push(context, MaterialPageRoute(builder: (_) => const WorkLineScreen(pop: true)));
                widget.onChanged?.call();
              },
            ),
          ]),
          _group('الحساب', [
            ActionRow(
              icon: Icons.phonelink_erase_rounded,
              title: 'إلغاء ربط الجهاز',
              subtitle: 'لو هتنقل حسابك لهاتف تاني',
              color: Pal.warn,
              onTap: _unbind,
            ),
            const Divider(indent: 66),
            ActionRow(icon: Icons.logout_rounded, title: 'تسجيل الخروج', color: Pal.error, onTap: _logout, trailing: const SizedBox.shrink()),
          ]),
          const SizedBox(height: 18),
          Center(child: Text('متفرّد $appVersionName', style: const TextStyle(color: Pal.muted, fontSize: 12))),
        ])),
      ),
    );
  }
}
