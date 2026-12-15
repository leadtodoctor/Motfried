import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';

const _kinds = <(String, String, IconData)>[
  ('app', 'مشكلة في التطبيق', Icons.phone_android_rounded),
  ('general', 'مشكلة عامة', Icons.report_problem_outlined),
  ('suggestion', 'اقتراح', Icons.lightbulb_outline_rounded),
];

String _kindLabel(String k) => _kinds.firstWhere((e) => e.$1 == k, orElse: () => _kinds.first).$2;

(String, Color) _statusOf(String s) => switch (s) {
      'reviewing' => ('قيد المراجعة', Pal.warn),
      'done' => ('تمت', Pal.teal),
      _ => ('تم الإرسال', Pal.accent),
    };

/// One complaint the employee sent before, with where it stands.
class SentComplaint {
  SentComplaint(Map<String, dynamic> j)
      : id = (j['id'] as num).toInt(),
        kind = '${j['kind'] ?? 'app'}',
        body = '${j['body'] ?? ''}',
        status = '${j['status'] ?? 'new'}',
        hasImage = j['hasImage'] == true,
        at = j['createdAt'] is num ? DateTime.fromMillisecondsSinceEpoch((j['createdAt'] as num).toInt()) : null;
  final int id;
  final String kind;
  final String body;
  final String status;
  final bool hasImage;
  final DateTime? at;
}

/// «الشكاوى والاقتراحات»: the employee writes what went wrong (in the app or in general) or what they suggest,
/// attaches a picture or a screenshot if they like, and sends it to the platform's management. Below, what they
/// sent before and where each one stands.
class ComplaintsScreen extends StatefulWidget {
  const ComplaintsScreen({super.key});
  @override
  State<ComplaintsScreen> createState() => _ComplaintsScreenState();
}

class _ComplaintsScreenState extends State<ComplaintsScreen> {
  static const _max = 3000;
  final _text = TextEditingController();
  String _kind = 'app';
  Uint8List? _image;
  String? _imageName;
  bool _sending = false;
  bool _picking = false;
  List<SentComplaint> _sent = [];
  bool _loadingSent = true;

  @override
  void initState() {
    super.initState();
    _loadSent();
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _loadSent() async {
    try {
      final r = await Api.get('/complaints');
      final items = ((r['items'] as List?) ?? const []).map((e) => SentComplaint(Map<String, dynamic>.from(e as Map))).toList();
      if (mounted) setState(() => _sent = items);
    } catch (_) {
      // the list is a convenience: the form still works offline-first
    } finally {
      if (mounted) setState(() => _loadingSent = false);
    }
  }

  Future<void> _pick() async {
    if (_picking) return;
    setState(() => _picking = true);
    try {
      final x = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 1920, maxHeight: 1920, imageQuality: 80);
      if (x == null) return;
      final bytes = await x.readAsBytes();
      if (bytes.length > 8 * 1024 * 1024) {
        if (mounted) toast(context, 'الصورة كبيرة جدًا، اختر صورة أصغر من 8 ميجابايت');
        return;
      }
      if (mounted) {
        setState(() {
          _image = bytes;
          _imageName = x.name;
        });
      }
    } catch (_) {
      if (mounted) toast(context, 'تعذّر فتح الصور، حاول مرة أخرى');
    } finally {
      if (mounted) setState(() => _picking = false);
    }
  }

  Future<void> _send() async {
    final body = _text.text.trim();
    if (body.isEmpty) {
      toast(context, 'اكتب المشكلة أو الاقتراح أولًا');
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() => _sending = true);
    try {
      final r = await Api.upload('/complaints', fields: {'kind': _kind, 'body': body}, fileField: 'image', fileBytes: _image, fileName: _imageName);
      if (!mounted) return;
      _text.clear();
      setState(() {
        _image = null;
        _imageName = null;
      });
      toast(context, '${r['message'] ?? 'وصلت رسالتك، شكرًا لك'}');
      _loadSent();
    } catch (e) {
      if (mounted) toast(context, errorText(e, 'تعذّر الإرسال، حاول مرة أخرى'));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Widget _kindPicker() => Wrap(spacing: 8, runSpacing: 8, children: [
        for (final k in _kinds)
          ChoiceChip(
            avatar: Icon(k.$3, size: 18, color: _kind == k.$1 ? Pal.onPrimary : Pal.muted),
            label: Text(k.$2),
            selected: _kind == k.$1,
            showCheckmark: false,
            selectedColor: Pal.primaryFill,
            labelStyle: TextStyle(color: _kind == k.$1 ? Pal.onPrimary : Pal.text, fontWeight: FontWeight.w700),
            onSelected: _sending ? null : (_) => setState(() => _kind = k.$1),
          ),
      ]);

  Widget _imageBox() {
    if (_image == null) {
      return OutlinedButton.icon(
        onPressed: _sending || _picking ? null : _pick,
        icon: _picking ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.add_photo_alternate_outlined),
        label: const Text('أرفق صورة أو لقطة شاشة (اختياري)'),
        style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(52)),
      );
    }
    return Stack(children: [
      ClipRRect(
        borderRadius: BorderRadius.circular(16),
        child: Container(
          color: Pal.card2,
          width: double.infinity,
          constraints: const BoxConstraints(maxHeight: 260),
          child: Image.memory(_image!, fit: BoxFit.contain),
        ),
      ),
      PositionedDirectional(
        top: 8,
        end: 8,
        child: Material(
          color: Colors.black54,
          shape: const CircleBorder(),
          child: IconButton(
            tooltip: 'احذف الصورة',
            icon: const Icon(Icons.close_rounded, color: Colors.white),
            onPressed: _sending ? null : () => setState(() => _image = null),
          ),
        ),
      ),
    ]);
  }

  Widget _sentCard(SentComplaint c) {
    final (label, color) = _statusOf(c.status);
    return Container(
      decoration: BoxDecoration(color: Pal.card, borderRadius: BorderRadius.circular(18), border: Border.all(color: Pal.border)),
      padding: const EdgeInsets.all(14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(_kindLabel(c.kind), style: TextStyle(fontWeight: FontWeight.w800, color: Pal.heading))),
          if (c.hasImage) Padding(padding: const EdgeInsetsDirectional.only(end: 6), child: Icon(Icons.image_outlined, size: 18, color: Pal.muted)),
          Chip2(label, color: color),
        ]),
        if (c.at != null) Text(prettyDate(c.at!), style: TextStyle(color: Pal.muted, fontSize: 12)),
        const SizedBox(height: 8),
        Text(c.body, maxLines: 4, overflow: TextOverflow.ellipsis, style: const TextStyle(height: 1.6)),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('الشكاوى والاقتراحات')),
      body: RefreshIndicator(
        onRefresh: _loadSent,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Text('واجهتك مشكلة في التطبيق أو في العمل، أو عندك اقتراح؟ اكتبها هنا وأرفق صورة إن أردت، وستصل مباشرةً إلى إدارة المنصة.',
              style: TextStyle(color: Pal.muted, fontSize: 13, height: 1.6)),
          const SectionTitle('نوع الرسالة'),
          _kindPicker(),
          const SectionTitle('التفاصيل'),
          TextField(
            controller: _text,
            enabled: !_sending,
            minLines: 6,
            maxLines: 12,
            maxLength: _max,
            textInputAction: TextInputAction.newline,
            keyboardType: TextInputType.multiline,
            decoration: InputDecoration(
              hintText: _kind == 'suggestion' ? 'اكتب اقتراحك وكيف سيساعدك في عملك' : 'اكتب ماذا حدث بالتفصيل: ماذا كنت تفعل، وماذا ظهر لك، ومتى',
              alignLabelWithHint: true,
            ),
          ),
          const SizedBox(height: 8),
          _imageBox(),
          const SizedBox(height: 16),
          GreenButton(_sending ? 'جارٍ الإرسال…' : 'إرسال', Icons.send_rounded, _sending ? null : _send),
          if (_loadingSent || _sent.isNotEmpty) const SectionTitle('رسائلك السابقة'),
          if (_loadingSent) const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
          for (var i = 0; i < _sent.length; i++)
            Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _sentCard(_sent[i]))),
        ]),
      ),
    );
  }
}
