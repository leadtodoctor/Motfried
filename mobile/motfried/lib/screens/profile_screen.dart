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
import 'feedback_screen.dart';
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
  int _notes = 0;

  @override
  void initState() {
    super.initState();
    _loadSetup();
  }

  Future<void> _loadSetup() async {
    final s = await PhoneSetup.state();
    final notes = await unreadCallNotes();
    if (mounted) {
      setState(() {
        _setupMissing = s?.missing ?? 0;
        _notes = notes;
      });
    }
  }

  Future<void> _leave() async {
    await PhoneSetup.cancel();
    await Session.clear();
    if (!mounted) return;
    Navigator.of(context, rootNavigator: true).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false);
  }

  Future<void> _logout() async {
    if (!await confirm(context, 'تسجيل الخروج', 'ستخرج من حسابك على هذا الهاتف، ويمكنك الدخول مرة أخرى في أي وقت.', yes: 'خروج')) return;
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
            Text(
              'حسابك مرتبط بهذا الهاتف. عند إلغاء الربط ستخرج من الحساب هنا، ويمكنك الدخول من هاتف آخر. أدخل كلمة المرور للتأكيد.',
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
            TextButton(onPressed: busy ? null : () => Navigator.pop(d, false), child: Text('رجوع', style: TextStyle(color: Pal.muted))),
            TextButton(
              onPressed: busy
                  ? null
                  : () async {
                      if (pw.text.isEmpty) {
                        set(() => error = 'أدخل كلمة المرور');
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
              child: Text(busy ? 'جارٍ الإلغاء…' : 'إلغاء الربط', style: TextStyle(color: Pal.error)),
            ),
          ],
        ),
      ),
    );
    pw.dispose();
    if (done != true || !mounted) return;
    toast(context, 'أُلغي ربط الهاتف ✓');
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
              gradient: LinearGradient(begin: AlignmentDirectional.topStart, end: AlignmentDirectional.bottomEnd, colors: [Pal.high, Pal.card]),
              border: Border.all(color: Pal.border),
            ),
            child: Row(children: [
              Avatar(name, size: 64),
              const SizedBox(width: 14),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: Pal.heading)),
                  if (Session.companyName.isNotEmpty) Text(Session.companyName, style: TextStyle(color: Pal.muted)),
                  if (Session.lastPhone.isNotEmpty)
                    Padding(padding: const EdgeInsets.only(top: 2), child: Text(Session.lastPhone, textDirection: TextDirection.ltr, style: mono.copyWith(color: Pal.muted, fontSize: 13))),
                  if (plan != null && plan.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Chip2(plan, color: Pal.primary)),
                ]),
              ),
            ]),
          ),
          const SectionTitle('المظهر'),
          const _LookPicker(),
          _group('الإدارة', [
            ActionRow(
              icon: Icons.forum_outlined,
              title: 'تواصل مع الإدارة',
              subtitle: 'راسل مسؤول الشركة واستقبل الرد هنا',
              onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ChatScreen())),
            ),
            const Divider(indent: 66),
            ActionRow(
              icon: Icons.rate_review_outlined,
              title: 'ملاحظات الإدارة',
              subtitle: _notes > 0 ? 'لديك $_notes ${_notes == 1 ? 'ملاحظة جديدة' : 'ملاحظات جديدة'} على مكالماتك' : 'ملاحظات مسؤول الشركة على مكالماتك المسجّلة',
              color: _notes > 0 ? Pal.primary : Pal.accent,
              trailing: _notes > 0
                  ? Badge(backgroundColor: Pal.error, textColor: Colors.white, label: Text('$_notes'))
                  : null,
              onTap: () async {
                await Navigator.push(context, MaterialPageRoute(builder: (_) => const FeedbackScreen()));
                _loadSetup();
              },
            ),
          ]),
          _group('الهاتف', [
            ActionRow(
              icon: Icons.admin_panel_settings_outlined,
              title: 'صلاحيات الهاتف',
              subtitle: _setupMissing > 0 ? 'متبقٍّ $_setupMissing ${_setupMissing == 1 ? 'خطوة' : 'خطوات'} لتعمل المزامنة والتنبيهات والتطبيق مغلق' : 'كل الصلاحيات جاهزة',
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
              subtitle: 'طريقة تفعيل مسجّل المكالمات في هاتفك',
              onTap: () => AutoRecordHelp.show(context),
            ),
            const Divider(indent: 66),
            ActionRow(
              icon: Icons.sim_card_outlined,
              title: 'خط العمل',
              subtitle: 'الشريحة التي تُحتسب منها مكالماتك',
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
              subtitle: 'عند نقل حسابك إلى هاتف آخر',
              color: Pal.warn,
              onTap: _unbind,
            ),
            const Divider(indent: 66),
            ActionRow(icon: Icons.logout_rounded, title: 'تسجيل الخروج', color: Pal.error, onTap: _logout, trailing: const SizedBox.shrink()),
          ]),
          const SizedBox(height: 18),
          Center(child: Text('متفرّد $appVersionName', style: TextStyle(color: Pal.muted, fontSize: 12))),
        ])),
      ),
    );
  }
}

/// The Setter's own look: night or day, and the accent colour. Applied at once and kept on this phone.
class _LookPicker extends StatelessWidget {
  const _LookPicker();

  Widget _mode(BuildContext context, {required bool dark, required IconData icon, required String label}) {
    final on = AppLook.dark == dark;
    final d = MediaQuery.of(context).disableAnimations ? Duration.zero : const Duration(milliseconds: 280);
    return Expanded(
      child: Semantics(
        button: true,
        selected: on,
        label: label,
        child: GestureDetector(
          onTap: () => AppLook.set(dark: dark),
          child: AnimatedContainer(
            duration: d,
            curve: kEaseOut,
            height: 48,
            decoration: BoxDecoration(color: on ? Pal.primaryFill : Colors.transparent, borderRadius: BorderRadius.circular(14)),
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(icon, size: 20, color: on ? Pal.onPrimary : Pal.muted),
              const SizedBox(width: 8),
              Text(label, style: TextStyle(fontWeight: FontWeight.w800, color: on ? Pal.onPrimary : Pal.text)),
            ]),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final d = MediaQuery.of(context).disableAnimations ? Duration.zero : const Duration(milliseconds: 280);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            padding: const EdgeInsets.all(4),
            decoration: BoxDecoration(color: Pal.high, borderRadius: BorderRadius.circular(18)),
            child: Row(children: [
              _mode(context, dark: true, icon: Icons.dark_mode_rounded, label: 'ليلي'),
              const SizedBox(width: 4),
              _mode(context, dark: false, icon: Icons.light_mode_rounded, label: 'نهاري'),
            ]),
          ),
          const SizedBox(height: 16),
          Text('اللون الأساسي', style: TextStyle(color: Pal.muted, fontSize: 13, fontWeight: FontWeight.w700)),
          const SizedBox(height: 10),
          Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            for (final a in AppLook.accents)
              Semantics(
                button: true,
                selected: AppLook.accent.id == a.id,
                label: a.name,
                child: GestureDetector(
                  onTap: () => AppLook.set(accent: a),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    AnimatedContainer(
                      duration: d,
                      curve: kEaseOut,
                      width: 44,
                      height: 44,
                      padding: const EdgeInsets.all(4),
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(color: AppLook.accent.id == a.id ? Pal.heading : Colors.transparent, width: 2),
                      ),
                      child: Container(
                        decoration: BoxDecoration(shape: BoxShape.circle, color: AppLook.dark ? a.darkFill : a.lightFill),
                        child: AppLook.accent.id == a.id ? Icon(Icons.check_rounded, size: 20, color: AppLook.dark ? a.darkOn : a.lightOn) : null,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(a.name, style: TextStyle(fontSize: 11, color: AppLook.accent.id == a.id ? Pal.text : Pal.muted, fontWeight: FontWeight.w600)),
                  ]),
                ),
              ),
          ]),
        ]),
      ),
    );
  }
}
