import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Signing details come from keystore.properties, which is git-ignored and held only
// by the release manager. Without it the project still builds - release just stays
// unsigned - so a fresh clone is never blocked on secrets it cannot have.
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) keystorePropsFile.inputStream().use { load(it) }
}
val hasReleaseKeystore = keystoreProps.getProperty("storeFile") != null

android {
    namespace = "com.leadtodoctor.sales"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.leadtodoctor.sales"
        minSdk = 26
        targetSdk = 34
        versionCode = 64
        versionName = "1.27.0"

        // Production backend, hosted on Railway.
        buildConfigField("String", "API_BASE_URL", "\"https://lead-to-doctor-backend-production.up.railway.app\"")
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (hasReleaseKeystore) {
                signingConfig = signingConfigs.getByName("release")
            }
        }

        // A build that talks to a local dev server instead of production, so testing a
        // new feature never touches real reps' real data. Gets its own applicationId
        // suffix so it installs side-by-side with the real app on the same test phone,
        // rather than overwriting it. Point -PstagingApiUrl at wherever the backend is
        // actually running (e.g. `http://<this machine's LAN IP>:3000` when running
        // `npm start` locally and testing over the same Wi-Fi as the phone); the default
        // below is just a starting guess and will usually need overriding.
        // What the reps get. The app used to ship as the debug variant - debuggable, no
        // R8, Compose's development checks on - which is most of why it felt heavy.
        // "prod" is the release configuration signed with the debug key, so it installs
        // over what every phone already has instead of forcing an uninstall.
        create("prod") {
            initWith(getByName("release"))
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += listOf("release")
        }
        // The same optimised build pointed at a local server, for trying it on a phone.
        create("stagingprod") {
            initWith(getByName("prod"))
            applicationIdSuffix = ".staging"
            versionNameSuffix = "-staging"
            matchingFallbacks += listOf("release")
            val stagingApiUrl = (project.findProperty("stagingApiUrl") as String?)
                ?: "http://192.168.1.10:3000"
            buildConfigField("String", "API_BASE_URL", "\"$stagingApiUrl\"")
        }

        create("staging") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".staging"
            versionNameSuffix = "-staging"
            matchingFallbacks += listOf("debug")
            val stagingApiUrl = (project.findProperty("stagingApiUrl") as String?)
                ?: "http://192.168.1.10:3000"
            buildConfigField("String", "API_BASE_URL", "\"$stagingApiUrl\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    composeOptions {
        kotlinCompilerExtensionVersion = "1.5.14"
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.4")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.4")
    implementation("androidx.activity:activity-compose:1.9.1")
    implementation(platform("androidx.compose:compose-bom:2024.06.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.material:material")
    implementation("androidx.navigation:navigation-compose:2.7.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
}

// The optimised staging build shares the staging source set: the manifest there is what
// lets it talk plain HTTP to a local server, and the "(تجربة)" app name comes with it.
android.sourceSets.getByName("stagingprod").setRoot("src/staging")
