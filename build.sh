#!/usr/bin/env bash
# GreenTube — сборка YouTube без рекламы и с кнопкой скачивания на базе ReVanced.
#
#   ./build.sh путь/к/youtube.apk      собрать GreenTube
#   ./build.sh --versions              показать версии YouTube, которые поддерживают патчи
#   ./build.sh --list                  показать все патчи YouTube и их опции
#
# Нужны: Java 17+ и curl. Подробности — в README.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
# shellcheck source=greentube.conf
source "$ROOT/greentube.conf"

YT_PACKAGE="com.google.android.youtube"
TOOLS="$ROOT/.tools"
OUT="$ROOT/out"

log()  { printf '\033[1;32m[GreenTube]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[GreenTube] Ошибка:\033[0m %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; }

check_java() {
  command -v java >/dev/null || die "Не найдена Java. Установите JDK 17 или новее."
  local major
  major="$(java -XshowSettings:properties -version 2>&1 | awk -F'= ' '/java.specification.version/{print $2}')"
  [[ "${major%%.*}" -ge 17 ]] 2>/dev/null || die "Нужна Java 17+, найдена: ${major:-неизвестно}."
}

download() { # url dest
  local url="$1" dest="$2"
  log "Скачиваю $url"
  local code
  code="$(curl -sSL --retry 3 -o "$dest.part" -w '%{http_code}' "$url" || true)"
  if [[ "$code" != "200" ]]; then
    rm -f "$dest.part"
    if [[ "$code" == "451" ]]; then
      die "GitHub отдал 451 (заблокировано по DMCA): $url
Скачайте .rvp вручную (см. README, раздел «Где взять патчи») и запустите:
  PATCHES_RVP=/путь/к/patches.rvp ./build.sh ..."
    fi
    die "Не удалось скачать (HTTP ${code:-нет ответа}): $url"
  fi
  mv "$dest.part" "$dest"
}

fetch_cli() {
  CLI_JAR="$TOOLS/revanced-cli-$CLI_VERSION-all.jar"
  [[ -s "$CLI_JAR" ]] || {
    mkdir -p "$TOOLS"
    download "https://github.com/ReVanced/revanced-cli/releases/download/v$CLI_VERSION/revanced-cli-$CLI_VERSION-all.jar" "$CLI_JAR"
  }
}

fetch_patches() {
  if [[ -n "$PATCHES_RVP" ]]; then
    [[ -s "$PATCHES_RVP" ]] || die "Файл патчей не найден: $PATCHES_RVP"
    RVP="$(cd "$(dirname "$PATCHES_RVP")" && pwd)/$(basename "$PATCHES_RVP")"
    return
  fi
  RVP="$TOOLS/patches-$PATCHES_VERSION.rvp"
  [[ -s "$RVP" ]] || {
    mkdir -p "$TOOLS"
    local placeholder='@VERSION@'
    download "${PATCHES_URL//"$placeholder"/$PATCHES_VERSION}" "$RVP"
  }
}

cli() { java -jar "$CLI_JAR" "$@" 2> >(grep -v '^Picked up ' >&2); }

supported_versions() {
  cli list-patches --packages --versions --filter-package-name "$YT_PACKAGE" -b -p "$RVP" \
    | awk '/^[[:space:]]+[0-9]+(\.[0-9]+)+$/{gsub(/[[:space:]]/,""); print}' \
    | sort -t. -k1,1n -k2,2n -k3,3n -u
}

build() {
  local apk="$1"
  [[ -s "$apk" ]] || die "APK не найден: $apk"
  [[ "$apk" == *.apk ]] || die "Нужен обычный .apk (не .apkm/.xapk/.apks). Если у вас бандл — см. README."

  local versions
  versions="$(supported_versions | tr '\n' ' ')"
  [[ -n "$versions" ]] && log "Патчи поддерживают YouTube версий: $versions"

  local args=(patch -b -p "$RVP")

  # Форма ${a[@]+...} нужна для bash 3.2 (macOS): иначе пустой массив + set -u = ошибка.
  for p in ${ENABLE_PATCHES[@]+"${ENABLE_PATCHES[@]}"}; do args+=(-e "$p"); done
  for p in ${DISABLE_PATCHES[@]+"${DISABLE_PATCHES[@]}"}; do args+=(-d "$p"); done

  # Брендинг: опции (-O) указываются перед -e соответствующего патча.
  local icon="$ROOT/$ICON_DIR"
  [[ -d "$icon" ]] || die "Нет папки с иконкой: $icon (запустите: python3 tools/make_icons.py)"
  args+=(-O "App name=$APP_NAME" -O "Custom icon=$icon" -e "Custom branding")

  if [[ -n "$PACKAGE_NAME" ]]; then
    args+=(-O "Package name=$PACKAGE_NAME" -e "Change package name")
  fi

  mkdir -p "$(dirname "$ROOT/$KEYSTORE")" "$OUT"
  [[ -f "$ROOT/$KEYSTORE" ]] || log "Ключ подписи не найден — будет создан: $KEYSTORE (сохраните его!)"
  args+=(
    --keystore "$ROOT/$KEYSTORE"
    --keystore-password "$KEYSTORE_PASSWORD"
    --keystore-entry-alias "$KEYSTORE_ALIAS"
    --keystore-entry-password "$KEYSTORE_ENTRY_PASSWORD"
    --signer "$SIGNER"
  )

  local base out log_file
  base="$(basename "$apk" .apk)"
  out="$OUT/$APP_NAME-$base.apk"
  log_file="$OUT/$APP_NAME-$base.log"
  args+=(-o "$out" -t "$OUT/tmp" --purge "$apk")

  log "Патчу $apk → $out"
  set +e
  cli "${args[@]}" 2>&1 | tee "$log_file"
  local status=${PIPESTATUS[0]}
  set -e

  [[ $status -eq 0 && -s "$out" ]] || die "revanced-cli завершился с ошибкой (код $status). Лог: $log_file"
  # CLI не падает, если отдельный патч не применился, — проверяем лог сами.
  if grep -q '" failed:' "$log_file"; then
    grep '" failed:' "$log_file" >&2
    die "Часть патчей не применилась (см. выше и $log_file). Скорее всего, версия YouTube не поддерживается."
  fi

  log "Готово: $out"
  log "Установите на телефон также GmsCore (вход в аккаунт) и YTDLnis (скачивание) — см. README."
}

main() {
  case "${1:-}" in
    ""|-h|--help) usage; exit 0 ;;
  esac
  check_java
  fetch_cli
  fetch_patches
  case "$1" in
    --versions) supported_versions ;;
    --list) cli list-patches --options --descriptions --filter-package-name "$YT_PACKAGE" -b -p "$RVP" ;;
    -*) die "Неизвестный параметр: $1" ;;
    *) build "$1" ;;
  esac
}

main "$@"
