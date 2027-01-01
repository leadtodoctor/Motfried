import 'package:flutter/material.dart';
import '../core/theme.dart';
import 'common.dart';

/// A list to pick one from (the colleagues a lead can be handed to, the doctors a client can go to), with a search by
/// name for a long one. Closes with the picked value.
class SearchPicker<T> extends StatefulWidget {
  const SearchPicker({super.key, required this.title, required this.subtitle, required this.noMatch, required this.items});
  final String title;
  final String subtitle;
  final String noMatch;
  final List<({T value, String name, String? note})> items;
  @override
  State<SearchPicker<T>> createState() => _SearchPickerState<T>();
}

class _SearchPickerState<T> extends State<SearchPicker<T>> {
  String _q = '';
  @override
  Widget build(BuildContext context) {
    final q = _q.trim();
    final list = q.isEmpty ? widget.items : widget.items.where((r) => r.name.contains(q) || (r.note ?? '').contains(q)).toList();
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 16, 16, 8 + MediaQuery.of(context).viewInsets.bottom),
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.7),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(widget.title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            const SizedBox(height: 4),
            Text(widget.subtitle, style: TextStyle(color: Pal.muted, fontSize: 12.5)),
            if (widget.items.length > 6) ...[
              const SizedBox(height: 10),
              TextField(onChanged: (v) => setState(() => _q = v), decoration: const InputDecoration(hintText: 'ابحث بالاسم', prefixIcon: Icon(Icons.search_rounded))),
            ],
            const SizedBox(height: 8),
            Flexible(
              child: list.isEmpty
                  ? Padding(padding: const EdgeInsets.all(16), child: Text(widget.noMatch, style: TextStyle(color: Pal.muted)))
                  : ListView(shrinkWrap: true, children: [
                      for (final r in list)
                        ListTile(
                          leading: Avatar(r.name),
                          title: Text(r.name),
                          subtitle: (r.note ?? '').isEmpty ? null : Text(r.note!, style: TextStyle(color: Pal.muted, fontSize: 12.5)),
                          onTap: () => Navigator.pop(context, r.value),
                        ),
                    ]),
            ),
          ]),
        ),
      ),
    );
  }
}
