// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val appUrlProp = (project.findProperty("appUrl") as String?)?.trim()
    ?.takeIf { it.isNotEmpty() }
    ?: System.getenv("ECHOCLIP_APP_URL")?.trim()?.takeIf { it.isNotEmpty() }
    ?: "https://example.com"

val appVersionNameProp = (project.findProperty("appVersionName") as String?)?.trim()
    ?.takeIf { it.isNotEmpty() }
    ?: "0.9.5"

val appVersionCodeProp = (project.findProperty("appVersionCode") as String?)?.toIntOrNull()
    ?: 905

android {
    namespace = "xyz.echoclip.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "xyz.echoclip.app"
        minSdk = 24
        targetSdk = 35
        versionCode = appVersionCodeProp
        versionName = appVersionNameProp
        buildConfigField("String", "APP_URL", "\"${appUrlProp.replace("\"", "")}\"")
    }

    signingConfigs {
        val ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
        if (!ksPath.isNullOrBlank() && file(ksPath).exists()) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: ""
                keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: "echoclip"
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD") ?: storePassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val releaseSign = signingConfigs.findByName("release")
            signingConfig = releaseSign ?: signingConfigs.getByName("debug")
        }
        debug {
            isMinifyEnabled = false
        }
    }

    buildFeatures {
        buildConfig = true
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
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.webkit:webkit:1.12.1")
}
