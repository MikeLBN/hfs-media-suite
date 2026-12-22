plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.hfsmediasuite.player"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.hfsmediasuite.player"
        minSdk = 26
        targetSdk = 36
        // every GitHub build gets a higher number, so the phone accepts it as an update
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1.0." + (System.getenv("GITHUB_RUN_NUMBER") ?: "0")
    }

    // GitHub Actions signs every release with one fixed key, kept in the repository's secrets
    // (ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD), so each build installs over the last one.
    // Without them (a fork, a local build) the APK is signed with the debug key.
    val keystore = System.getenv("ANDROID_KEYSTORE_FILE")?.let { file(it) }?.takeIf { it.exists() }
    signingConfigs {
        if (keystore != null) create("release") {
            storeFile = keystore
            storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias = "hfsmediasuite"
            keyPassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    // a separate APK per phone type keeps each download small; "universal" works on any
    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "armeabi-v7a", "x86_64")
            isUniversalApk = true
        }
    }

    buildFeatures { buildConfig = true }
    lint { abortOnError = false; checkReleaseBuilds = false }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    packaging {
        jniLibs { useLegacyPackaging = true }
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

dependencies {
    // libmpv (mpv + ffmpeg + libass + libplacebo) for Android
    implementation("dev.jdtech.mpv:libmpv:1.0.0")
}
