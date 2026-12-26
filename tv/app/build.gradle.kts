plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.greentube.tv"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.greentube.tv"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
    }

    // Ключ намеренно лежит в репозитории: благодаря ему новые сборки ставятся поверх старых,
    // где бы их ни собрали. Он не секретный, поэтому ставьте APK только из своего репозитория.
    signingConfigs {
        create("shared") {
            storeFile = file("greentube-tv.p12")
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
    splits {
        abi {
            isEnable = true
            reset()
            if (project.hasProperty("emulator")) {
                include("x86", "x86_64")
            } else {
                // Большинство ТВ и приставок — 32-битные, поэтому есть и универсальный APK.
                include("armeabi-v7a", "arm64-v8a")
                isUniversalApk = true
            }
        }
    }
    packaging {
        // yt-dlp, Python и ffmpeg запускаются как программы, поэтому должны быть распакованы.
        jniLibs.useLegacyPackaging = true
        // Универсальный APK иначе включил бы и x86, которого в телевизорах нет.
        if (!project.hasProperty("emulator")) jniLibs.excludes += listOf("lib/x86/**", "lib/x86_64/**")
    }
    buildFeatures.buildConfig = true
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint.abortOnError = false
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("androidx.media3:media3-ui:1.8.0")
    implementation("io.github.junkfood02.youtubedl-android:library:0.18.1")
    implementation("io.github.junkfood02.youtubedl-android:ffmpeg:0.18.1")
}
