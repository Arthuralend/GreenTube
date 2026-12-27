plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.greentube.phone"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.greentube.phone"
        minSdk = 24
        targetSdk = 34
        versionCode = 3
        versionName = "1.0.2"
        // Все телефоны последних лет — arm64. Для проверки на эмуляторе: -Pemulator.
        ndk { abiFilters += if (project.hasProperty("emulator")) listOf("x86", "x86_64") else listOf("arm64-v8a") }
    }

    // Тот же открытый ключ, что у версии для ТВ (почему он в репозитории — см. tv/README.md).
    signingConfigs {
        create("shared") {
            storeFile = rootProject.file("app/greentube-tv.p12")
            storePassword = "greentube"
            keyAlias = "greentube-tv"
            keyPassword = "greentube"
        }
    }
    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            signingConfig = signingConfigs.getByName("shared")
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("shared")
        }
    }
    // yt-dlp, Python и ffmpeg запускаются как программы, поэтому должны быть распакованы.
    packaging.jniLibs.useLegacyPackaging = true
    buildFeatures.buildConfig = true
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint.abortOnError = false
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies { implementation(project(":core")) }
