#!/usr/bin/env bash
# Проверка GreenTube для телефона на эмуляторе со страницей-заглушкой (без YouTube).
# Использование: phone/test/emulator.sh <phone-debug.apk> <clip.webm>
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
pkg=app.greentube.phone.debug
act="$pkg/app.greentube.phone.MainActivity"
failed=0
node "$root/tv/test/server.js" "$2" 8099 & trap 'kill %1' EXIT

ok() { echo "OK   $1"; }
fail() { echo "FAIL $1"; failed=1; }
shot() { adb exec-out screencap -p > "/tmp/$1.png" && ffmpeg -loglevel error -y -i "/tmp/$1.png" -vf scale=-1:900 -q:v 7 "/tmp/$1.jpg" && echo "IMG $1 $(base64 -w0 "/tmp/$1.jpg")"; }
expect() { # описание, шаблон, секунд
  for _ in $(seq "${3:-10}"); do
    if adb logcat -d -s GreenTubeTest | grep -qE "$2"; then ok "$1"; return; fi
    sleep 1
  done
  fail "$1 (нет: $2)"
}
tap() { # текст или описание элемента на экране
  for _ in 1 2 3 4 5 6; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
    xy="$(adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -E "(text|content-desc)=\"[^\"]*($1)" | head -1 | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p')"
    if [[ -n "$xy" ]]; then set -- $xy; adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); sleep 1; return; fi
    sleep 1
  done
  fail "на экране нет «$1»"; shot "missing-$RANDOM"
}
beat() { curl -s http://127.0.0.1:8099/last; }
plays() { # видео действительно идёт: время меняется
  sleep 2; a="$(beat)"; sleep 4; b="$(beat)"
  if [[ "$a" != "$b" && "$b" == *playing ]]; then ok "$1 ($a → $b)"; else fail "$1 ($a → $b)"; fi
}
measure() { # имя: 8 секунд считаем кадры
  curl -s "http://127.0.0.1:8099/mark?set=$1" >/dev/null; sleep "${2:-8}"
  smooth="$(curl -s "http://127.0.0.1:8099/smooth?mark=$1")"; echo "ЗАМЕР $1: $smooth"
}
stands() { sleep 2; a="$(beat)"; if [[ "$a" == *paused ]]; then ok "$1"; else fail "$1 ($a)"; fi; }

adb install -r -g "$1" >/dev/null
adb shell cmd locale set-app-locales "$pkg" --user current --locales ru || true
adb shell settings put system accelerometer_rotation 0
# Подсказка системы о полном экране перехватила бы «Назад».
adb shell settings put secure immersive_mode_confirmations confirmed
adb shell dumpsys webviewupdate | grep -i "current webview" || true
adb shell input keyevent HOME; sleep 2; adb shell input swipe 540 1900 540 500 300; sleep 3; shot 0-icon
adb logcat -c
adb shell am start -W -n "$act" --es testServer http://10.0.2.2:8099 >/dev/null
expect "страница открылась" '"type":"ready"' 60
shot 1-home

adb shell am start -a android.intent.action.VIEW -d https://youtu.be/abcdefghijk "$act" >/dev/null
expect "ссылка открыла видео" '"videoId":"abcdefghijk","title":"Тестовое видео","playing":true' 20
expect "SponsorBlock пропустил вставку" 'toast: Пропущено' 15
shot 2-watch

tap Fullscreen
expect "полный экран" 'fullscreen: on' 5; sleep 2; shot 3-fullscreen
adb shell input keyevent BACK
expect "выход из полного экрана" 'fullscreen: off' 5
sleep 2
adb logcat -c; tap Fullscreen; expect "снова полный экран" 'fullscreen: on' 5
adb shell input keyevent SLEEP; plays "экран выключен из полного экрана, звук идёт"
adb shell input keyevent WAKEUP; adb shell wm dismiss-keyguard; sleep 3

tap 'Меню GreenTube'; expect "панель открылась" 'panel open: Тестовое видео' 5; sleep 1; shot 4-panel
adb shell input keyevent BACK

measure window
# Замер включает сам переход в маленькое окно: зависает обычно он.
curl -s "http://127.0.0.1:8099/mark?set=enter" >/dev/null; sleep 1
adb shell input keyevent HOME
expect "маленькое окно" 'pip: true' 8
sleep 6; smooth="$(curl -s 'http://127.0.0.1:8099/smooth?mark=enter')"
if [[ "$smooth" == *"размера 0" ]]; then ok "страница не перевёрстывается"; else fail "страница перевёрстывается"; fi
echo "ЗАМЕР enter: $(curl -s 'http://127.0.0.1:8099/smooth?mark=enter')"
measure pip
plays "в маленьком окне видео идёт"; shot 5-pip
adb shell input keyevent SLEEP
plays "при выключенном экране звук идёт"
adb shell cmd media_session dispatch pause; stands "пауза с экрана блокировки"
adb shell cmd media_session dispatch play; plays "продолжение с экрана блокировки"
adb shell input keyevent WAKEUP; adb shell wm dismiss-keyguard; sleep 1
adb shell cmd statusbar expand-notifications; sleep 2; shot 6-notification; adb shell cmd statusbar collapse

adb shell "am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT 'Смотри https://youtu.be/abcdefghijk?si=x' $act" >/dev/null
expect "«Поделиться» принято" 'share: abcdefghijk' 8; sleep 1; shot 7-share
tap 1080p
expect "видео скачалось" 'toast: Скачано' 150
adb logcat -d -s GreenTube GreenTubeTest | grep -iE "toast|fail|error" | tail -12
tap 'Меню GreenTube'; tap 'Скачать'; tap 'MP3'
for _ in $(seq 60); do files="$(adb shell ls -la /sdcard/Download/GreenTube)"; [[ "$files" == *.mp3* ]] && break; sleep 1; done
echo "$files"
if [[ "$files" == *.webm* ]]; then ok "видео в «Загрузках»"; else fail "видео нет в «Загрузках»"; fi
if [[ "$files" == *.mp3* ]]; then ok "MP3 в «Загрузках»"; else fail "MP3 нет в «Загрузках»"; fi
sleep 7

tap 'Меню GreenTube'; tap 'Мои загрузки'; sleep 1; shot 8-downloads
tap '▶ Clip '; sleep 4; shot 9-player
stands "видео на сайте уступило звук плееру"
adb shell input keyevent HOME; sleep 4
if adb shell dumpsys media_session | grep -A12 'androidx.media3.session' | grep -qE "state=(PlaybackState \{state=)?(PLAYING|3)"; then ok "скачанное играет в фоне"; else fail "скачанное не играет в фоне"; adb shell dumpsys media_session | grep -E "package=|state=" | head; fi

if adb logcat -d -b crash | grep -q "$pkg"; then fail "приложение падало"; adb logcat -d -b crash | tail -40; fi
if [[ $failed != 0 ]]; then
  echo "--- события приложения"
  adb logcat -d -b events,system,main | grep -E "$pkg" | grep -E "am_proc|am_kill|wm_|Killing|has died|ForegroundService" | tail -40 | cut -c1-240
fi
exit $failed
