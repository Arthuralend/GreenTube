#!/usr/bin/env bash
# Сборка GreenTube для телефонов Android (arm64). Результат — phone/out/*.apk
# Нужны JDK 17+, Gradle 8.14 и Android SDK (переменная ANDROID_HOME).
set -euo pipefail
cd "$(dirname "$0")"
gradle -q -p ../tv :phone:assembleRelease
version="$(sed -n 's/.*versionName = "\(.*\)"/\1/p' build.gradle.kts)"
rm -rf out; mkdir out
cp build/outputs/apk/release/phone-release.apk "out/GreenTube-Android-$version-arm64.apk"
ls -lh out
