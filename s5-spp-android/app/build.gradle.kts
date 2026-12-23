plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.s5spp.tester"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.s5spp.tester"
        minSdk = 26
        targetSdk = 35
        val ciRunNumber = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull()
        val propVersionCode = (project.findProperty("appVersionCode") as String?)?.toIntOrNull()
        val propVersionName = project.findProperty("appVersionName") as String?
        // Monotonic timestamp-based versionCode (10-second ticks since 2024-01-01T00:00:00Z).
        // Prevents INSTALL_FAILED_VERSION_DOWNGRADE when GITHUB_RUN_NUMBER resets on a new repo
        // or when mixing CI builds with local Android Studio builds.
        val timeVersionCode = ((System.currentTimeMillis() / 10_000L) - 170_406_720L)
            .coerceIn(1_000_000L, 2_000_000_000L)
            .toInt()
        versionCode = propVersionCode ?: timeVersionCode
        versionName = propVersionName ?: ciRunNumber?.let { "1.0.$it" } ?: "1.0.0"
    }

    signingConfigs {
        val envStorePath = System.getenv("ANDROID_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }
        val keystoreFile = if (envStorePath != null) file(envStorePath) else file("debug.keystore")
        val keystorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")?.takeIf { it.isNotBlank() } ?: "android"
        val keystoreAlias = System.getenv("ANDROID_KEY_ALIAS")?.takeIf { it.isNotBlank() } ?: "androiddebugkey"
        val keystoreKeyPassword = System.getenv("ANDROID_KEY_PASSWORD")?.takeIf { it.isNotBlank() } ?: keystorePassword

        if (keystoreFile.exists()) {
            getByName("debug") {
                storeFile = keystoreFile
                storePassword = keystorePassword
                keyAlias = keystoreAlias
                keyPassword = keystoreKeyPassword
                enableV1Signing = true
                enableV2Signing = true
            }
        }
    }

    buildTypes {
        getByName("debug") {
            signingConfig = signingConfigs.getByName("debug")
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // No external third-party libraries (pure Android SDK + Kotlin stdlib)
}
