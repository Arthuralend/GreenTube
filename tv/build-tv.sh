#!/usr/bin/env bash
# Сборка GreenTube для Android TV / Google TV. Результат — tv/out/*.apk
# Нужны JDK 17+, Gradle 8.14 и Android SDK (переменная ANDROID_HOME).
set -euo pipefail
cd "$(dirname "$0")"
gradle -q :app:assembleRelease
version="$(sed -n 's/.*versionName = "\(.*\)"/\1/p' app/build.gradle.kts)"
rm -rf out; mkdir out
apks=app/build/outputs/apk/release
cp "$apks/app-universal-release.apk" "out/GreenTube-TV-$version.apk"
cp "$apks/app-armeabi-v7a-release.apk" "out/GreenTube-TV-$version-32bit.apk"
cp "$apks/app-arm64-v8a-release.apk" "out/GreenTube-TV-$version-64bit.apk"
ls -lh out
