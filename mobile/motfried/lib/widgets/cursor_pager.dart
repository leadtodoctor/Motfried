import 'package:flutter/material.dart';

import '../core/theme.dart';

/// A long list read from the server one page at a time with the cursor each page returns (keyset pages: no page is
/// skipped or shown twice when rows are added meanwhile). The screen shows [items] in a lazy list and calls [more] as the
/// rep nears its end ([nearEnd]).
class CursorPager<T> extends ChangeNotifier {
  CursorPager(this.fetch);

  /// One page: the rows and the cursor of the next page (null at the end). [cursor] is '' for the first page.
  final Future<(List<T>, String?)> Function(String cursor) fetch;

  List<T> items = [];
  String? _next;
  bool loading = false;
  bool get hasMore => _next != null;
  Object? error;
  /// Bumped on every [reset]: the answer to an older query is dropped.
  int _gen = 0;

  /// The first page, from scratch (a new search, a pull to refresh). The rows shown stay until it answers.
  Future<void> reset() async {
    final gen = ++_gen;
    loading = true;
    error = null;
    notifyListeners();
    try {
      final (rows, next) = await fetch('');
      if (gen != _gen) return;
      items = rows;
      _next = next;
    } catch (e) {
      if (gen != _gen) return;
      error = e;
    }
    loading = false;
    notifyListeners();
  }

  /// Empties the list without asking the server (a search shorter than it allows).
  void clear() {
    _gen++;
    items = [];
    _next = null;
    loading = false;
    error = null;
    notifyListeners();
  }

  /// The next page, once, if there is one.
  Future<void> more() async {
    final cursor = _next;
    if (cursor == null || loading) return;
    final gen = _gen;
    loading = true;
    error = null;
    notifyListeners();
    try {
      final (rows, next) = await fetch(cursor);
      if (gen != _gen) return;
      items = [...items, ...rows];
      _next = next;
    } catch (e) {
      if (gen != _gen) return;
      error = e;
    }
    loading = false;
    notifyListeners();
  }

  /// For a NotificationListener around the list: asks for the next page while the rep is within a screen of the end.
  bool nearEnd(ScrollNotification n) {
    // after a failed page it waits for the retry button rather than asking again on every scroll
    if (n.metrics.axis == Axis.vertical && n.metrics.extentAfter < 600 && error == null) more();
    return false;
  }
}

/// The end of a paged list: a small spinner while the next page loads, a retry when it failed, nothing otherwise.
class PagerFooter extends StatelessWidget {
  const PagerFooter(this.pager, {super.key, required this.onRetry});
  final CursorPager<dynamic> pager;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) {
    if (pager.items.isEmpty) return const SizedBox.shrink();
    if (pager.loading) {
      return const Padding(padding: EdgeInsets.all(16), child: Center(child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4))));
    }
    if (pager.error != null && pager.hasMore) {
      return Center(child: TextButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh_rounded), label: Text('تعذّر تحميل المزيد، أعد المحاولة', style: TextStyle(color: Pal.warn))));
    }
    return const SizedBox(height: 8);
  }
}
