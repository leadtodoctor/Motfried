import 'dart:ui' show FontFeature;
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import '../widgets/motion.dart';

/// The web app's light look: lavender page, white cards, deep-indigo headings and buttons, violet accent.
/// Same values as web/styles/tokens.css, so the phone and the dashboard read as one product.
class Pal {
  static const bg = Color(0xFFF8F6FF);
  static const card = Color(0xFFFFFFFF);
  static const card2 = Color(0xFFF5F3FF);
  static const high = Color(0xFFEDE9FE);
  static const text = Color(0xFF1A1433);
  static const heading = Color(0xFF2D1B69);
  static const muted = Color(0xFF6F6A8F);
  static const border = Color(0x242D1B69);
  static const borderStrong = Color(0xFFC4B5FD);
  static const accent = Color(0xFF7C3AED);
  static const primary = Color(0xFF5B21B6);
  static const primaryFill = Color(0xFF2D1B69);
  static const onPrimary = Color(0xFFFFFFFF);
  static const teal = Color(0xFF059669);
  static const onTeal = Color(0xFFFFFFFF);
  static const warn = Color(0xFFB45309);
  static const error = Color(0xFFB91C1C);
  static const whatsapp = Color(0xFF25D366);
}

/// Google Sans, as on the web. Its Latin glyphs lead and IBM Plex Sans Arabic covers the Arabic text, which is the web's own font stack.
/// If Google Sans is not available to the font package, the Arabic face carries everything.
TextTheme _textTheme(TextTheme base) {
  final arabicFamily = GoogleFonts.ibmPlexSansArabic().fontFamily;
  try {
    return GoogleFonts.getTextTheme('Google Sans', base).apply(
      bodyColor: Pal.text,
      displayColor: Pal.text,
      fontFamilyFallback: [if (arabicFamily != null) arabicFamily],
    );
  } catch (_) {
    return GoogleFonts.ibmPlexSansArabicTextTheme(base).apply(bodyColor: Pal.text, displayColor: Pal.text);
  }
}

ThemeData buildTheme() {
  final base = ThemeData(brightness: Brightness.light, useMaterial3: true);
  final text = _textTheme(base.textTheme);
  final buttonText = text.labelLarge?.copyWith(fontWeight: FontWeight.w700, fontSize: 15);
  return base.copyWith(
    scaffoldBackgroundColor: Pal.bg,
    colorScheme: const ColorScheme.light(
      primary: Pal.primaryFill,
      onPrimary: Pal.onPrimary,
      secondary: Pal.teal,
      surface: Pal.card,
      onSurface: Pal.text,
      error: Pal.error,
      outline: Pal.border,
    ),
    textTheme: text,
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: RisePageTransitions(),
      TargetPlatform.iOS: RisePageTransitions(),
    }),
    progressIndicatorTheme: const ProgressIndicatorThemeData(color: Pal.primaryFill),
    appBarTheme: AppBarTheme(
      backgroundColor: Pal.bg,
      foregroundColor: Pal.heading,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: text.titleLarge?.copyWith(fontWeight: FontWeight.w700, color: Pal.heading),
    ),
    cardTheme: CardThemeData(
      color: Pal.card,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: Pal.border)),
    ),
    dialogTheme: DialogThemeData(backgroundColor: Pal.card, surfaceTintColor: Colors.transparent, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16))),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Pal.card2,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Pal.border)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Pal.border)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Pal.accent, width: 1.5)),
      labelStyle: const TextStyle(color: Pal.muted),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: Pal.primaryFill,
        foregroundColor: Pal.onPrimary,
        minimumSize: const Size.fromHeight(52),
        textStyle: buttonText,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: Pal.heading,
        minimumSize: const Size(0, 48),
        textStyle: buttonText,
        side: const BorderSide(color: Pal.borderStrong),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
    ),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: Pal.primary, textStyle: buttonText)),
    dividerColor: Pal.border,
  );
}

/// Numbers keep one width per digit so columns of figures line up (the web's tabular numerals).
const mono = TextStyle(fontFeatures: [FontFeature.tabularFigures()], letterSpacing: 0.2);
