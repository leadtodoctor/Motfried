import 'dart:ui' show FontFeature;
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import '../widgets/motion.dart';

/// «لوحة الوردية»: a night-shift console. Deep ink-blue surfaces, an amber "on air" accent for whatever is live
/// (the call, the target, the chosen tab), mint for done, coral for trouble.
class Pal {
  static const ink = Color(0xFF07111F);
  static const bg = Color(0xFF0B1626);
  static const card = Color(0xFF122137);
  static const card2 = Color(0xFF172943);
  static const high = Color(0xFF1F3555);
  static const text = Color(0xFFE6EDF6);
  static const heading = Color(0xFFFFFFFF);
  static const muted = Color(0xFF8798B2);
  static const border = Color(0x1AFFFFFF);
  static const borderStrong = Color(0xFF2E4A72);
  static const accent = Color(0xFF7CC4FF);
  static const primary = Color(0xFFFFB547);
  static const primaryFill = Color(0xFFFFB547);
  static const onPrimary = Color(0xFF1C1300);
  static const teal = Color(0xFF34D399);
  static const onTeal = Color(0xFF032319);
  static const warn = Color(0xFFFB923C);
  static const error = Color(0xFFF87171);
  static const whatsapp = Color(0xFF25D366);
}

/// Tajawal: an open, geometric Arabic face that stays readable at small sizes on a dark screen.
TextTheme _textTheme(TextTheme base) {
  return GoogleFonts.tajawalTextTheme(base).apply(bodyColor: Pal.text, displayColor: Pal.text);
}

ThemeData buildTheme() {
  final base = ThemeData(brightness: Brightness.dark, useMaterial3: true);
  final text = _textTheme(base.textTheme);
  final buttonText = text.labelLarge?.copyWith(fontWeight: FontWeight.w800, fontSize: 15);
  return base.copyWith(
    scaffoldBackgroundColor: Pal.bg,
    canvasColor: Pal.bg,
    colorScheme: const ColorScheme.dark(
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
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: RisePageTransitions(),
      TargetPlatform.iOS: RisePageTransitions(),
    }),
    progressIndicatorTheme: const ProgressIndicatorThemeData(color: Pal.primaryFill, linearTrackColor: Pal.high),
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
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18), side: const BorderSide(color: Pal.border)),
    ),
    listTileTheme: const ListTileThemeData(iconColor: Pal.muted, textColor: Pal.text),
    chipTheme: ChipThemeData(
      backgroundColor: Pal.card,
      selectedColor: Pal.primaryFill,
      side: const BorderSide(color: Pal.border),
      labelStyle: const TextStyle(color: Pal.text, fontWeight: FontWeight.w600),
      secondaryLabelStyle: const TextStyle(color: Pal.onPrimary, fontWeight: FontWeight.w800),
      checkmarkColor: Pal.onPrimary,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(99)),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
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
      hintStyle: const TextStyle(color: Pal.muted),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Pal.border)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Pal.border)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Pal.primaryFill, width: 1.5)),
      labelStyle: const TextStyle(color: Pal.muted),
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
        side: const BorderSide(color: Pal.borderStrong),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      ),
    ),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: Pal.primary, textStyle: buttonText)),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Pal.onPrimary : Pal.muted),
      trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Pal.primaryFill : Pal.high),
    ),
    dividerColor: Pal.border,
    dividerTheme: const DividerThemeData(color: Pal.border, space: 1),
  );
}

/// Numbers keep one width per digit so columns of figures line up.
const mono = TextStyle(fontFeatures: [FontFeature.tabularFigures()], letterSpacing: 0.2);
