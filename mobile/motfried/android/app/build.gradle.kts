import java.io.FileInputStream
import java.util.Properties

// The release signing key. Locally: android/key.properties (storeFile, storePassword, keyAlias, keyPassword).
// On CI: the MOTFRIED_* environment variables the workflow fills from GitHub Secrets. Without either, the release
// build falls back to the debug key and says so - every build would then carry a different signature, and phones
// refuse to install it over the previous one.
val keystoreProperties = Properties().apply {
    val f = rootProject.file("key.properties")
    if (f.exists()) FileInputStream(f).use { load(it) }
}
fun releaseValue(prop: String, env: String): String? =
    keystoreProperties.getProperty(prop)?.takeIf { it.isNotBlank() } ?: System.getenv(env)?.takeIf { it.isNotBlank() }
val releaseStoreFile = releaseValue("storeFile", "MOTFRIED_KEYSTORE_PATH")
val hasReleaseKey = releaseStoreFile != null && file(releaseStoreFile).exists() &&
    releaseValue("storePassword", "MOTFRIED_KEYSTORE_PASSWORD") != null &&
    releaseValue("keyAlias", "MOTFRIED_KEY_ALIAS") != null &&
    releaseValue("keyPassword", "MOTFRIED_KEY_PASSWORD") != null

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.motfried.sales"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        // Enable core library desugaring for call_log and other deps requiring Java 8+ APIs
        isCoreLibraryDesugaringEnabled = true
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.motfried.sales"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = 26
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = file(releaseStoreFile!!)
                storePassword = releaseValue("storePassword", "MOTFRIED_KEYSTORE_PASSWORD")
                keyAlias = releaseValue("keyAlias", "MOTFRIED_KEY_ALIAS")
                keyPassword = releaseValue("keyPassword", "MOTFRIED_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            // No R8 shrinking: it broke WorkManager's database (Room creates WorkDatabase_Impl by reflection), so the app
            // crashed at launch on every phone since the background upload arrived ("Failed to create an instance of class
            // androidx.work.impl.WorkDatabase"). The APK is a little larger, and every library works as it was written.
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfig = if (hasReleaseKey) {
                signingConfigs.getByName("release")
            } else {
                logger.warn("Motfried: no release key found - signing the release build with the debug key")
                signingConfigs.getByName("debug")
            }
        }
    }

    // Store the engine and the app's native code compressed inside the APK: a much smaller download for the Setter.
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    // Core library desugaring for Java 8+ APIs on older Android versions
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
    // The background call-log upload and follow-up notifications (SyncWorker): runs with the app closed, survives reboots.
    implementation("androidx.work:work-runtime:2.9.1")
    // FileProvider: hands a downloaded update to Android's installer (AppUpdater.kt)
    implementation("androidx.core:core:1.13.1")
}
