# Not used: R8 is off for this app (see build.gradle.kts). Kept so a future switch back keeps readable names
# and WorkManager's database; add these lines to proguardFiles if shrinking is turned on again.
-dontobfuscate
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
