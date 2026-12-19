#!/usr/bin/env bash
# GreenTube для macOS: настоящий YouTube без рекламы, со SponsorBlock,
# дизлайками и скачиванием видео и аудио.
#
#   desktop/build-mac.sh            собрать .dmg для Apple Silicon и Intel
#   desktop/build-mac.sh arm64      только для Apple Silicon (M1–M4)
#   desktop/build-mac.sh x64        только для Intel
#
# Нужны: macOS, Node.js 22+, curl, инструменты Xcode (xcode-select --install).
set -euo pipefail

DESKTOP="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CACHE="$DESKTOP/.cache"
OUT="$DESKTOP/out"

# yt-dlp: последняя версия, проверяется по SHA2-256SUMS того же релиза.
# В приложении yt-dlp затем сам обновляется раз в сутки.
YTDLP_URL="https://github.com/yt-dlp/yt-dlp/releases/latest/download"
# ffmpeg/ffprobe для macOS (статические сборки, LGPL): https://github.com/eugeneware/ffmpeg-static
FFMPEG_URL="https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1"
FFMPEG_SHA256_arm64="8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa"
FFPROBE_SHA256_arm64="d986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be"
FFMPEG_SHA256_x64="929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106"
FFPROBE_SHA256_x64="d4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186"

log() { printf '\033[1;32m[GreenTube]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[GreenTube] Ошибка:\033[0m %s\n' "$*" >&2; exit 1; }

case "${1:-all}" in
  all) ARCHES="arm64 x64" ;;
  arm64|x64) ARCHES="$1" ;;
  -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) die "Неизвестная архитектура: $1 (нужно arm64, x64 или ничего)" ;;
esac

[[ "$(uname -s)" == "Darwin" ]] || die "Сборка .dmg возможна только на macOS (или в GitHub Actions — см. desktop/README.md)."
for tool in curl node npm shasum codesign; do
  command -v "$tool" >/dev/null || die "Не найдена программа: $tool"
done
[[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]] || die "Нужен Node.js 22+, сейчас $(node -v). Установите: brew install node"

fetch() { # url dest [sha256]
  local url="$1" dest="$2" sum="${3:-}"
  if [[ -s "$dest" && ( -z "$sum" || "$(shasum -a 256 "$dest" | awk '{print $1}')" == "$sum" ) ]]; then
    return
  fi
  log "Скачиваю $url"
  curl -fsSL --retry 3 -o "$dest.part" "$url" || die "Не удалось скачать $url"
  if [[ -n "$sum" && "$(shasum -a 256 "$dest.part" | awk '{print $1}')" != "$sum" ]]; then
    rm -f "$dest.part"
    die "Контрольная сумма не совпала: $url"
  fi
  mv "$dest.part" "$dest"
}

mkdir -p "$CACHE" "$OUT"

# --- yt-dlp и ffmpeg внутрь приложения ---------------------------------------
curl -fsSL --retry 3 -o "$CACHE/yt-dlp-SHA2-256SUMS" "$YTDLP_URL/SHA2-256SUMS" || die "Не удалось скачать контрольные суммы yt-dlp"
YTDLP_SHA="$(awk '$2 == "yt-dlp_macos" {print $1}' "$CACHE/yt-dlp-SHA2-256SUMS")"
[[ -n "$YTDLP_SHA" ]] || die "Не нашёл контрольную сумму yt-dlp_macos"
fetch "$YTDLP_URL/yt-dlp_macos" "$CACHE/yt-dlp_macos" "$YTDLP_SHA"
fetch "https://raw.githubusercontent.com/yt-dlp/yt-dlp/master/LICENSE" "$CACHE/yt-dlp.LICENSE"

rm -rf "$DESKTOP/bin"
for arch in $ARCHES; do
  sha_ffmpeg_var="FFMPEG_SHA256_$arch"
  sha_ffprobe_var="FFPROBE_SHA256_$arch"
  fetch "$FFMPEG_URL/ffmpeg-darwin-$arch.gz" "$CACHE/ffmpeg-darwin-$arch.gz" "${!sha_ffmpeg_var}"
  fetch "$FFMPEG_URL/ffprobe-darwin-$arch.gz" "$CACHE/ffprobe-darwin-$arch.gz" "${!sha_ffprobe_var}"
  fetch "$FFMPEG_URL/darwin-$arch.LICENSE" "$CACHE/ffmpeg-darwin-$arch.LICENSE"

  bin="$DESKTOP/bin/$arch"
  mkdir -p "$bin"
  cp "$CACHE/yt-dlp_macos" "$bin/yt-dlp"
  gunzip -c "$CACHE/ffmpeg-darwin-$arch.gz" > "$bin/ffmpeg"
  gunzip -c "$CACHE/ffprobe-darwin-$arch.gz" > "$bin/ffprobe"
  cp "$CACHE/yt-dlp.LICENSE" "$bin/yt-dlp.LICENSE"
  cp "$CACHE/ffmpeg-darwin-$arch.LICENSE" "$bin/ffmpeg.LICENSE"
  chmod 755 "$bin/yt-dlp" "$bin/ffmpeg" "$bin/ffprobe"
  # Apple Silicon не запускает неподписанный код — подписываем ad-hoc то,
  # у чего нет действующей подписи (подпись yt-dlp не трогаем).
  for exe in yt-dlp ffmpeg ffprobe; do
    codesign --verify "$bin/$exe" 2>/dev/null || codesign --force --sign - "$bin/$exe"
  done
done

# --- Сборка --------------------------------------------------------------------
cd "$DESKTOP"
log "Устанавливаю зависимости"
npm ci

arch_flags=()
for arch in $ARCHES; do arch_flags+=("--$arch"); done
log "Собираю GreenTube ($ARCHES)"
rm -rf dist
# GREENTUBE_TARGET=dir — только .app без .dmg (для проверок в CI).
target="${GREENTUBE_TARGET:-dmg}"
npx electron-builder --mac "$target" "${arch_flags[@]}" --publish never
[[ "$target" == dmg ]] || exit 0

version="$(node -p 'require("./package.json").version')"
for arch in $ARCHES; do
  case "$arch" in
    arm64) name="GreenTube-$version-mac-AppleSilicon.dmg" ;;
    x64) name="GreenTube-$version-mac-Intel.dmg" ;;
  esac
  cp "dist/GreenTube-$version-mac-$arch.dmg" "$OUT/$name"
  log "Готово: desktop/out/$name"
done
