#!/usr/bin/env bash
# Проверка GreenTube TV на эмуляторе Android TV со страницей-заглушкой (без YouTube).
# Использование: test/emulator.sh <app-debug.apk> <clip.webm>
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
pkg=app.greentube.tv.debug
failed=0
node "$here/server.js" "$2" 8099 & trap 'kill %1' EXIT

why() { # кто и когда закрывал приложение
  echo "--- события приложения"
  adb logcat -d -b events,system,main | grep -E "$pkg|ActivityTaskManager: START|lowmemorykiller|WebViewUpdate|webview.*(update|chang)" \
    | grep -E "am_proc|am_kill|wm_finish|wm_(on_)?(pause|stop|destroy|resume|restart)|Killing|Force stopping|START|lowmemory|WebView|has died|wm_task" | tail -60 | cut -c1-260
}
key() { adb shell input keyevent "$@"; sleep 1; }
shot() { adb exec-out screencap -p > "/tmp/$1.png" && ffmpeg -loglevel error -y -i "/tmp/$1.png" -vf scale=960:-1 -q:v 7 "/tmp/$1.jpg" && echo "IMG $1 $(base64 -w0 "/tmp/$1.jpg")"; }
expect() { # описание, шаблон, секунд
  for _ in $(seq "${3:-10}"); do
    if adb logcat -d -s GreenTubeTest | grep -qE "$2"; then echo "OK   $1"; return; fi
    sleep 1
  done
  echo "FAIL $1 (нет: $2)"; failed=1
}

# На свежем эмуляторе сервисы Google перезапускаются в первые минуты, и система убивает
# вместе с ними любое приложение с WebView (оно берёт у них шрифты). Для теста они не нужны.
adb shell pm disable-user --user 0 com.google.android.gms
sleep 5
adb install -r -g "$1"
adb shell cmd locale set-app-locales "$pkg" --user current --locales ru || true
adb shell dumpsys webviewupdate | grep -i "current webview" || true
adb logcat -c
adb shell am start -W -n "$pkg/app.greentube.tv.MainActivity" --es testServer http://10.0.2.2:8099
expect "страница открылась" '"type":"ready"' 60
report() { for _ in $(seq 25); do sleep 1; text="$(curl -s http://127.0.0.1:8099/report)"; [[ -n "$text" ]] && echo "ЗАМЕР $1: ${text//$'\n'/; }"; [[ "$text" == *листание* ]] && break; done
  if [[ "$text" == *"видно 1920x1080"* ]]; then echo "OK   страница $1 видна целиком"; else echo "FAIL страница $1 обрезана"; failed=1; fi; }
report "1080p"
adb shell am force-stop "$pkg"
adb shell am start -W -n "$pkg/app.greentube.tv.MainActivity" --es testServer http://10.0.2.2:8099 --es light 1 >/dev/null
report "720p"; shot 0-light
key DPAD_RIGHT; key DPAD_CENTER; key BACK
for _ in 1 2 3; do key BACK; done
top="$(adb shell dumpsys activity activities | grep -E "topResumedActivity" || true)"
if [[ "$top" == *"$pkg"* ]]; then echo "OK   «Назад» не закрывает приложение"; else
  echo "FAIL «Назад» закрыл приложение; на экране: $top"
  shot fail
  why
  exit 1
fi
shot 1-home

adb shell am start -a android.intent.action.VIEW -d https://youtu.be/abcdefghijk "$pkg/app.greentube.tv.MainActivity"
expect "ссылка открыла видео" '"videoId":"abcdefghijk","title":"Тестовое видео","playing":true' 20
expect "SponsorBlock пропустил вставку" 'toast: (Пропущено|Skipped)' 15
key MEDIA_FAST_FORWARD
expect "перемотка с пульта" 'toast: 0:[0-9]+ / 1:00' 5
shot 2-watch

key --longpress DPAD_CENTER
expect "удержание OK открыло панель" 'panel open: Тестовое видео' 5
sleep 2; shot 3-panel
key DPAD_CENTER; shot 4-download-menu
key DPAD_CENTER
expect "видео скачалось" 'toast: (Скачано|Downloaded)' 150
adb logcat -d -s GreenTube GreenTubeTest | grep -iE "toast|fail|error" | tail -20
adb shell ls -la "/sdcard/Android/data/$pkg/files/Movies"

key MENU; key DPAD_DOWN; key DPAD_DOWN; key DPAD_CENTER; sleep 2; shot 5-downloads
key DPAD_CENTER; sleep 4; shot 6-player
adb shell dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"
key BACK; key BACK; key BACK; key MENU; for _ in 1 2 3 4 5; do key DPAD_DOWN; done; shot 7-panel-bottom
key DPAD_CENTER; for _ in 1 2 3 4; do key DPAD_DOWN; done; shot 9-settings; key DPAD_CENTER; shot 10-quality
key DPAD_UP; key DPAD_UP; key DPAD_UP; for _ in 1 2 3; do key DPAD_DOWN; done; key DPAD_CENTER
expect "качество 720p выбрано" 'toast: Качество видео: 720p' 5; sleep 6
key MENU; for _ in 1 2 3 4 5; do key DPAD_DOWN; done; key DPAD_CENTER; for _ in 1 2 3 4 5 6; do key DPAD_DOWN; done; key DPAD_CENTER
expect "диагностика открылась" 'diagnostics: ' 5; shot 8-diagnostics
adb logcat -d -s GreenTubeTest | grep "diagnostics:" | tail -1 | sed 's/.*diagnostics:/ЗАМЕР диагностика:/'
if adb logcat -d -b crash | grep -q "$pkg"; then echo "FAIL приложение падало"; adb logcat -d -b crash | tail -40; failed=1; fi
[[ $failed == 0 ]] || why
exit $failed
