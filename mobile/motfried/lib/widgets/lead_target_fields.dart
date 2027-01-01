import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import 'search_picker.dart';

typedef _Campaign = ({int id, String name, String? service, int? doctorId, String? doctor, bool mine});
typedef _Doctor = ({int id, String name, String? city});

/// Where a lead added by hand goes: any campaign and any doctor of the company, linked to this employee or not (the
/// employee's own campaigns come first). Kept by the form's state, drawn by [LeadTargetFields].
class LeadTarget {
  List<_Campaign> _campaigns = [];
  List<_Doctor> _doctors = [];
  int? campaignId;
  /// Picked by the employee, and not the campaign's own; null leaves the lead to the campaign's.
  int? doctorId;

  Future<void> load() async {
    final r = await Api.get('/my/add-targets');
    List<Map<String, dynamic>> rows(String k) => ((r[k] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    int? id(Object? v) => (v as num?)?.toInt();
    _campaigns = [
      for (final c in rows('campaigns'))
        (id: id(c['id'])!, name: '${c['name'] ?? ''}', service: c['serviceName'] as String?, doctorId: id(c['doctorId']), doctor: c['doctorName'] as String?, mine: c['mine'] == true),
    ];
    _doctors = [for (final d in rows('doctors')) (id: id(d['id'])!, name: '${d['name'] ?? ''}', city: d['city'] as String?)];
    // the only one there is, or the only one the employee works on
    final own = _campaigns.where((c) => c.mine).toList();
    if (own.length == 1) {
      campaignId = own.first.id;
    } else if (_campaigns.length == 1) {
      campaignId = _campaigns.first.id;
    }
  }

  _Campaign? get _campaign => _campaigns.where((c) => c.id == campaignId).firstOrNull;

  void _pickCampaign(int id) {
    campaignId = id;
    if (_campaign?.doctorId == doctorId) doctorId = null;
  }

  void _pickDoctor(int id) => doctorId = id == _campaign?.doctorId ? null : id;

  /// A doctor with no campaign of their own is enough alone: the server keeps the lead under them.
  bool get _doctorAlone => doctorId != null && !_campaigns.any((c) => c.doctorId == doctorId);

  /// What is still to be picked, or null when the lead has its place.
  String? get missing {
    final t = Session.terms;
    if (campaignId != null || _doctorAlone) return null;
    return _campaigns.isEmpty ? 'اختر ${Terms.al(t.unit)}' : 'اختر ${Terms.al(t.campaign)} التي يتبعها ${Terms.al(t.client)}';
  }

  Map<String, dynamic> get body => {
        if (campaignId != null) 'campaignId': campaignId,
        if (doctorId != null) 'doctorId': doctorId,
      };
}

/// The two fields, each opening a list searched by name: the campaign, then the doctor, who is the campaign's own unless
/// the employee picks another.
class LeadTargetFields extends StatelessWidget {
  const LeadTargetFields({super.key, required this.target, required this.onChanged, this.readOnly = false});
  final LeadTarget target;
  final VoidCallback onChanged;
  final bool readOnly;

  Future<int?> _pick(BuildContext context, String title, String subtitle, List<({int value, String name, String? note})> items) =>
      showModalBottomSheet<int>(
        context: context,
        isScrollControlled: true,
        builder: (_) => SearchPicker<int>(title: title, subtitle: subtitle, noMatch: 'لا توجد نتيجة بهذا الاسم', items: items),
      );

  Future<void> _campaign(BuildContext context) async {
    final t = Session.terms;
    final d = target.doctorId;
    // a doctor picked first: their campaigns before the others
    final list = [...target._campaigns.where((c) => d != null && c.doctorId == d), ...target._campaigns.where((c) => d == null || c.doctorId != d)];
    final id = await _pick(context, 'اختر ${Terms.al(t.campaign)}', 'كل ${t['campaigns']} متاحة لك، حتى غير المرتبطة بك', [
      for (final c in list) (value: c.id, name: c.name, note: [c.doctor, c.service].whereType<String>().join(' — ')),
    ]);
    if (id == null) return;
    target._pickCampaign(id);
    onChanged();
  }

  Future<void> _doctor(BuildContext context) async {
    final id = await _pick(context, 'اختر ${Terms.al(Session.terms.unit)}', 'كل ${Session.terms.units} متاحة لك، حتى غير المرتبطة بك', [
      for (final d in target._doctors) (value: d.id, name: d.name, note: d.city),
    ]);
    if (id == null) return;
    target._pickDoctor(id);
    onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final t = Session.terms;
    final c = target._campaign;
    final doctor = target.doctorId == null ? c?.doctor : target._doctors.where((d) => d.id == target.doctorId).firstOrNull?.name;
    if (target._campaigns.isEmpty && target._doctors.isEmpty) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Text('لا توجد ${t['campaigns']} في النظام بعد؛ اطلب من المسؤول إضافتها.', style: TextStyle(color: Pal.warn, height: 1.6)),
      );
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (target._campaigns.isNotEmpty) ...[
        _Field(
          label: target._doctorAlone ? '${t.campaign} (اختياري)' : '${t.campaign} *',
          hint: 'اختر ${Terms.al(t.campaign)}',
          icon: Icons.campaign_rounded,
          value: c == null ? null : [c.name, c.service].whereType<String>().join(' — '),
          onTap: readOnly ? null : () => _campaign(context),
        ),
        const SizedBox(height: 12),
      ],
      if (target._doctors.isNotEmpty) ...[
        _Field(
          label: t.unit,
          // a campaign of several doctors: the client picks at the booking
          hint: c == null ? 'اختر ${Terms.al(t.unit)}' : 'يُحدَّد عند ${Terms.al(t.booking)}، أو اختره الآن',
          icon: Icons.person_pin_rounded,
          value: doctor,
          onTap: readOnly ? null : () => _doctor(context),
        ),
        const SizedBox(height: 12),
      ],
    ]);
  }
}

class _Field extends StatelessWidget {
  const _Field({required this.label, required this.hint, required this.icon, required this.value, required this.onTap});
  final String label;
  final String hint;
  final IconData icon;
  final String? value;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: InputDecorator(
          isEmpty: value == null,
          decoration: InputDecoration(labelText: label, hintText: hint, prefixIcon: Icon(icon, color: Pal.accent), suffixIcon: const Icon(Icons.arrow_drop_down_rounded)),
          child: value == null ? null : Text(value!, overflow: TextOverflow.ellipsis),
        ),
      );
}
