#!/usr/bin/env bash
# GreenTube для macOS: YouTube без рекламы, со скачиванием видео и аудио.
# Собирается из FreeTube + патч GreenTube + yt-dlp и ffmpeg внутри приложения.
#
#   desktop/build-mac.sh            собрать .dmg для Apple Silicon и Intel
#   desktop/build-mac.sh arm64      только для Apple Silicon (M1–M4)
#   desktop/build-mac.sh x64        только для Intel
#
# Нужны: macOS, Node.js 22+, git, curl, python3 с Pillow (pip3 install pillow).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=desktop.conf
source "$ROOT/desktop/desktop.conf"

WORK="$ROOT/desktop/.work"
SRC="$WORK/freetube"
CACHE="$WORK/cache"
OUT="$ROOT/desktop/out"

log() { printf '\033[1;32m[GreenTube]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[GreenTube] Ошибка:\033[0m %s\n' "$*" >&2; exit 1; }

case "${1:-all}" in
  all) ARCHES="arm64 x64" ;;
  arm64|x64) ARCHES="$1" ;;
  -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) die "Неизвестная архитектура: $1 (нужно arm64, x64 или ничего)" ;;
esac

[[ "$(uname -s)" == "Darwin" ]] || die "Сборка .dmg возможна только на macOS (или в GitHub Actions — см. README)."
for tool in git curl node python3 shasum codesign; do
  command -v "$tool" >/dev/null || die "Не найдена программа: $tool"
done
node_major="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$node_major" -ge 22 ]] || die "Нужен Node.js 22+, сейчас $(node -v). Установите: brew install node"
python3 -c 'import PIL' 2>/dev/null || die "Нужен Pillow: pip3 install pillow"

pnpm() { npx -y "pnpm@$PNPM_VERSION" "$@"; }

sha256_ok() { # file expected
  [[ "$(shasum -a 256 "$1" | awk '{print $1}')" == "$2" ]]
}

fetch() { # url dest [sha256]
  local url="$1" dest="$2" sum="${3:-}"
  if [[ -s "$dest" && ( -z "$sum" || "$(shasum -a 256 "$dest" | awk '{print $1}')" == "$sum" ) ]]; then
    return
  fi
  log "Скачиваю $url"
  curl -fsSL --retry 3 -o "$dest.part" "$url" || die "Не удалось скачать $url"
  if [[ -n "$sum" ]] && ! sha256_ok "$dest.part" "$sum"; then
    rm -f "$dest.part"
    die "Контрольная сумма не совпала: $url"
  fi
  mv "$dest.part" "$dest"
}

# --- 1. Исходники FreeTube + патч GreenTube --------------------------------
log "Готовлю FreeTube $FREETUBE_TAG"
rm -rf "$SRC"
mkdir -p "$WORK" "$CACHE" "$OUT"
git -c advice.detachedHead=false clone -q --depth 1 --branch "$FREETUBE_TAG" "$FREETUBE_REPO" "$SRC"
[[ "$(git -C "$SRC" rev-parse HEAD)" == "$FREETUBE_COMMIT" ]] \
  || die "Тег $FREETUBE_TAG указывает не на ожидаемый коммит — проверьте desktop.conf."
git -C "$SRC" apply "$ROOT/desktop/patches/greentube.patch"
python3 "$ROOT/desktop/branding.py" "$SRC"

# --- 2. yt-dlp и ffmpeg внутрь приложения -----------------------------------
fetch "$YTDLP_URL/SHA2-256SUMS" "$CACHE/yt-dlp-SHA2-256SUMS.new"
YTDLP_SHA="$(awk '$2 == "yt-dlp_macos" {print $1}' "$CACHE/yt-dlp-SHA2-256SUMS.new")"
rm -f "$CACHE/yt-dlp-SHA2-256SUMS.new"
[[ -n "$YTDLP_SHA" ]] || die "Не нашёл контрольную сумму yt-dlp_macos"
fetch "$YTDLP_URL/yt-dlp_macos" "$CACHE/yt-dlp_macos" "$YTDLP_SHA"
fetch "https://raw.githubusercontent.com/yt-dlp/yt-dlp/master/LICENSE" "$CACHE/yt-dlp.LICENSE"

for arch in $ARCHES; do
  sha_ffmpeg_var="FFMPEG_SHA256_$arch"
  sha_ffprobe_var="FFPROBE_SHA256_$arch"
  fetch "$FFMPEG_URL/ffmpeg-darwin-$arch.gz" "$CACHE/ffmpeg-darwin-$arch.gz" "${!sha_ffmpeg_var}"
  fetch "$FFMPEG_URL/ffprobe-darwin-$arch.gz" "$CACHE/ffprobe-darwin-$arch.gz" "${!sha_ffprobe_var}"
  fetch "$FFMPEG_URL/darwin-$arch.LICENSE" "$CACHE/ffmpeg-darwin-$arch.LICENSE"

  bin="$SRC/greentube-bin/$arch"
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

# --- 3. Сборка --------------------------------------------------------------
cd "$SRC"
log "Устанавливаю зависимости FreeTube"
pnpm install --frozen-lockfile

for arch in $ARCHES; do
  log "Собираю GreenTube для $arch"
  if [[ "$arch" == "arm64" ]]; then pnpm run build:arm64; else pnpm run build; fi
done

version="$(node -p 'require("./package.json").version')"
for dmg in build/*.dmg; do
  case "$dmg" in
    *-arm64.dmg) name="GreenTube-$version-mac-AppleSilicon.dmg" ;;
    *) name="GreenTube-$version-mac-Intel.dmg" ;;
  esac
  cp "$dmg" "$OUT/$name"
  log "Готово: desktop/out/$name"
done
