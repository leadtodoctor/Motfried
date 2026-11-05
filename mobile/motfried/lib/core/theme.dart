import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// Obsidian dark palette, taken from the Stitch design system «متفرّد (Motfried)».
class Pal {
  static const bg = Color(0xFF131315);
  static const card = Color(0xFF1C1B1D);
  static const card2 = Color(0xFF201F21);
  static const high = Color(0xFF2A2A2C);
  static const text = Color(0xFFE5E1E4);
  static const muted = Color(0xFF8C919D);
  static const border = Color(0x80424752);
  static const primary = Color(0xFFAAC7FF);
  static const primaryFill = Color(0xFF5590EE);
  static const onPrimary = Color(0xFF002F65);
  static const teal = Color(0xFF75D8BC);
  static const onTeal = Color(0xFF00382B);
  static const warn = Color(0xFFFFB77B);
  static const error = Color(0xFFFFB4AB);
  static const whatsapp = Color(0xFF25D366);
}

ThemeData buildTheme() {
  final base = ThemeData(brightness: Brightness.dark, useMaterial3: true);
  final text = GoogleFonts.cairoTextTheme(base.textTheme).apply(bodyColor: Pal.text, displayColor: Pal.text);
  return base.copyWith(
    scaffoldBackgroundColor: Pal.bg,
    colorScheme: const ColorScheme.dark(
      primary: Pal.primary,
      onPrimary: Pal.onPrimary,
      secondary: Pal.teal,
      surface: Pal.card,
      error: Pal.error,
    ),
    textTheme: text,
    appBarTheme: AppBarTheme(
      backgroundColor: Pal.bg,
      elevation: 0,
      centerTitle: false,
      titleTextStyle: text.titleLarge?.copyWith(fontWeight: FontWeight.w700),
    ),
    cardTheme: CardThemeData(
      color: Pal.card,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: const BorderSide(color: Pal.border)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Pal.card2,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(8), borderSide: const BorderSide(color: Pal.border)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(8), borderSide: const BorderSide(color: Pal.border)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(8), borderSide: const BorderSide(color: Pal.primary)),
      labelStyle: const TextStyle(color: Pal.muted),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: Pal.primaryFill,
        foregroundColor: Pal.onPrimary,
        minimumSize: const Size.fromHeight(52),
        textStyle: GoogleFonts.cairo(fontWeight: FontWeight.w700, fontSize: 15),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: Pal.text,
        minimumSize: const Size(0, 48),
        side: const BorderSide(color: Pal.border),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Pal.card,
      indicatorColor: const Color(0x335590EE),
      labelTextStyle: WidgetStatePropertyAll(GoogleFonts.cairo(fontSize: 12, fontWeight: FontWeight.w600)),
    ),
    dividerColor: Pal.border,
  );
}

const mono = TextStyle(fontFamily: 'monospace', letterSpacing: 0.2);
