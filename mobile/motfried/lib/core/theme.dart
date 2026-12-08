import 'dart:ui' show FontFeature;
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// One accent the Setter can pick: its fill and the text on it, for the dark and the light look, and the colour it takes
/// as text on a light page (a bright fill is too pale to read there).
class Accent {
  const Accent(this.id, this.name, this.darkFill, this.darkOn, this.lightFill, this.lightOn);
  final String id;
  final String name;
  final Color darkFill;
  final Color darkOn;
  final Color lightFill;
  final Color lightOn;
}

/// The looks the Setter can choose in «حسابي ← المظهر»: night or day, and one of five accents. Saved on the phone.
class AppLook {
  static const accents = [
    Accent('amber', 'كهرماني', Color(0xFFFFB547), Color(0xFF1C1300), Color(0xFFB45309), Color(0xFFFFFFFF)),
    Accent('blue', 'أزرق', Color(0xFF60A5FA), Color(0xFF04172F), Color(0xFF1D4ED8), Color(0xFFFFFFFF)),
    Accent('cyan', 'فيروزي', Color(0xFF22D3EE), Color(0xFF032830), Color(0xFF0E7490), Color(0xFFFFFFFF)),
    Accent('violet', 'بنفسجي', Color(0xFFA78BFA), Color(0xFF1A0F3D), Color(0xFF6D28D9), Color(0xFFFFFFFF)),
    Accent('rose', 'وردي', Color(0xFFFB7185), Color(0xFF3B0712), Color(0xFFBE123C), Color(0xFFFFFFFF)),
  ];

  static bool dark = true;
  static Accent accent = accents.first;
  /// Bumped on every change; the app rebuilds itself when it moves.
  static final changes = ValueNotifier<int>(0);

  static Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    dark = p.getBool('lookDark') ?? true;
    final id = p.getString('lookAccent');
    accent = accents.firstWhere((a) => a.id == id, orElse: () => accents.first);
    Pal._apply();
  }

  static Future<void> set({bool? dark, Accent? accent}) async {
    if (dark != null) AppLook.dark = dark;
    if (accent != null) AppLook.accent = accent;
    Pal._apply();
    final p = await SharedPreferences.getInstance();
    await p.setBool('lookDark', AppLook.dark);
    await p.setString('lookAccent', AppLook.accent.id);
    changes.value++;
  }
}

/// The colours every screen reads. Night: deep ink-blue surfaces. Day: soft grey-white surfaces with darker text and
/// deeper status colours so they stay readable in sunlight. The accent (chosen tab, main buttons, targets) is the Setter's.
class Pal {
  static Color ink = const Color(0xFF07111F);
  static Color bg = const Color(0xFF0B1626);
  static Color card = const Color(0xFF122137);
  static Color card2 = const Color(0xFF172943);
  static Color high = const Color(0xFF1F3555);
  static Color heroTop = const Color(0xFF1B3050);
  static Color text = const Color(0xFFE6EDF6);
  static Color heading = const Color(0xFFFFFFFF);
  static Color muted = const Color(0xFF8798B2);
  static Color border = const Color(0x1AFFFFFF);
  static Color borderStrong = const Color(0xFF2E4A72);
  static Color shadow = const Color(0x99030812);
  static Color accent = const Color(0xFF7CC4FF);
  static Color primary = const Color(0xFFFFB547);
  static Color primaryFill = const Color(0xFFFFB547);
  static Color onPrimary = const Color(0xFF1C1300);
  static Color teal = const Color(0xFF34D399);
  static Color onTeal = const Color(0xFF032319);
  static Color warn = const Color(0xFFFB923C);
  static Color error = const Color(0xFFF87171);
  static const whatsapp = Color(0xFF25D366);

  static void _apply() {
    final a = AppLook.accent;
    if (AppLook.dark) {
      ink = const Color(0xFF07111F);
      bg = const Color(0xFF0B1626);
      card = const Color(0xFF122137);
      card2 = const Color(0xFF172943);
      high = const Color(0xFF1F3555);
      heroTop = const Color(0xFF1B3050);
      text = const Color(0xFFE6EDF6);
      heading = const Color(0xFFFFFFFF);
      muted = const Color(0xFF8798B2);
      border = const Color(0x1AFFFFFF);
      borderStrong = const Color(0xFF2E4A72);
      shadow = const Color(0x99030812);
      accent = const Color(0xFF7CC4FF);
      teal = const Color(0xFF34D399);
      onTeal = const Color(0xFF032319);
      warn = const Color(0xFFFB923C);
      error = const Color(0xFFF87171);
      primary = a.darkFill;
      primaryFill = a.darkFill;
      onPrimary = a.darkOn;
    } else {
      ink = const Color(0xFFEEF2F8);
      bg = const Color(0xFFF4F6FA);
      card = const Color(0xFFFFFFFF);
      card2 = const Color(0xFFFFFFFF);
      high = const Color(0xFFE3E9F2);
      heroTop = const Color(0xFFE8EEF7);
      text = const Color(0xFF16202E);
      heading = const Color(0xFF0B1626);
      muted = const Color(0xFF5A6A80);
      border = const Color(0x1F0B1626);
      borderStrong = const Color(0xFFC3CEDD);
      shadow = const Color(0x260B1626);
      accent = const Color(0xFF0369A1);
      teal = const Color(0xFF047857);
      onTeal = const Color(0xFFFFFFFF);
      warn = const Color(0xFFC2410C);
      error = const Color(0xFFB91C1C);
      primary = a.lightFill;
      primaryFill = a.lightFill;
      onPrimary = a.lightOn;
    }
  }
}

/// Tajawal: an open, geometric Arabic face that stays readable at small sizes on a dark screen.
TextTheme _textTheme(TextTheme base) {
  // bundled with the app (pubspec fonts), never downloaded
  return base.apply(fontFamily: 'Tajawal', bodyColor: Pal.text, displayColor: Pal.text);
}

ThemeData buildTheme() {
  final base = ThemeData(brightness: AppLook.dark ? Brightness.dark : Brightness.light, useMaterial3: true, fontFamily: 'Tajawal');
  final text = _textTheme(base.textTheme);
  final buttonText = text.labelLarge?.copyWith(fontWeight: FontWeight.w800, fontSize: 15);
  return base.copyWith(
    scaffoldBackgroundColor: Pal.bg,
    canvasColor: Pal.bg,
    colorScheme: ColorScheme(
      brightness: AppLook.dark ? Brightness.dark : Brightness.light,
      onError: Colors.white,
      primary: Pal.primaryFill,
      onPrimary: Pal.onPrimary,
      secondary: Pal.teal,
      onSecondary: Pal.onTeal,
      surface: Pal.card,
      onSurface: Pal.text,
      surfaceContainerHighest: Pal.high,
      error: Pal.error,
      outline: Pal.borderStrong,
    ),
    textTheme: text,
    // Android's own zoom transition: Flutter draws it from a snapshot of the page, where the old fade-and-scale repainted
    // the whole screen through a transparency layer on every frame (heavy on low-end phones)
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: ZoomPageTransitionsBuilder(),
      TargetPlatform.iOS: ZoomPageTransitionsBuilder(),
    }),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: Pal.primaryFill, linearTrackColor: Pal.high),
    appBarTheme: AppBarTheme(
      backgroundColor: Pal.bg,
      foregroundColor: Pal.heading,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: text.titleLarge?.copyWith(fontWeight: FontWeight.w800, color: Pal.heading),
    ),
    cardTheme: CardThemeData(
      color: Pal.card,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18), side: BorderSide(color: Pal.border)),
    ),
    listTileTheme: ListTileThemeData(iconColor: Pal.muted, textColor: Pal.text),
    chipTheme: ChipThemeData(
      backgroundColor: Pal.card,
      selectedColor: Pal.primaryFill,
      side: BorderSide(color: Pal.border),
      labelStyle: TextStyle(color: Pal.text, fontWeight: FontWeight.w600),
      secondaryLabelStyle: TextStyle(color: Pal.onPrimary, fontWeight: FontWeight.w800),
      checkmarkColor: Pal.onPrimary,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(99)),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: Pal.card,
      surfaceTintColor: Colors.transparent,
      showDragHandle: true,
      dragHandleColor: Pal.borderStrong,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(26))),
    ),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: Pal.high,
      contentTextStyle: text.bodyMedium?.copyWith(color: Pal.text, fontWeight: FontWeight.w600),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
    ),
    dialogTheme: DialogThemeData(backgroundColor: Pal.card, surfaceTintColor: Colors.transparent, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22))),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Pal.card,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      prefixIconColor: Pal.muted,
      hintStyle: TextStyle(color: Pal.muted),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: Pal.border)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: Pal.border)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: Pal.primaryFill, width: 1.5)),
      labelStyle: TextStyle(color: Pal.muted),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: Pal.primaryFill,
        foregroundColor: Pal.onPrimary,
        disabledBackgroundColor: Pal.high,
        disabledForegroundColor: Pal.muted,
        minimumSize: const Size.fromHeight(52),
        textStyle: buttonText,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: Pal.text,
        minimumSize: const Size(0, 48),
        textStyle: buttonText,
        side: BorderSide(color: Pal.borderStrong),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      ),
    ),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: Pal.primary, textStyle: buttonText)),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Pal.onPrimary : Pal.muted),
      trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Pal.primaryFill : Pal.high),
    ),
    dividerColor: Pal.border,
    dividerTheme: DividerThemeData(color: Pal.border, space: 1),
  );
}

/// Numbers keep one width per digit so columns of figures line up.
const mono = TextStyle(fontFeatures: [FontFeature.tabularFigures()], letterSpacing: 0.2);
