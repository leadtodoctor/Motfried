# The app parses JSON with org.json and Compose handles its own keep rules via the
# AGP-bundled configuration, so only the reflective Tink/security-crypto internals
# used by EncryptedSharedPreferences need protecting from the shrinker.
-keep class com.google.crypto.tink.** { *; }
-dontwarn com.google.crypto.tink.**

# Keep the app's own data model field names stable for readable crash reports.
-keepnames class com.leadtodoctor.sales.data.** { *; }
