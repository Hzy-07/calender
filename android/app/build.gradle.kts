plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "org.doublehundred.calendaragent"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.doublehundred.calendaragent"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0-a1"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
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
        buildConfig = true
    }

    // Web demo 静态产物由 `node scripts/build-webview.mjs` 生成到 assets/，不提交
    androidResources {
        noCompress += listOf("html", "js", "css")
    }
}

dependencies {
    // WebViewAssetLoader / WebViewClientCompat
    implementation("androidx.webkit:webkit:1.12.1")
}
