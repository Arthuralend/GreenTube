<p align="center"><img src="../branding/preview.png" width="128" alt="GreenTube"></p>

<h1 align="center">GreenTube для Mac</h1>

<p align="center">YouTube на Mac без рекламы, со скачиванием видео и аудио в один клик.<br>
Основан на <a href="https://freetubeapp.io/">FreeTube</a> — открытом клиенте YouTube.</p>

---

## Что умеет

- **Без рекламы и без слежки.** Видео загружаются напрямую, без рекламы YouTube
  и без входа в аккаунт Google. Подписки, история и плейлисты хранятся у вас на Mac.
- **Скачивание видео и аудио.** Кнопка со стрелкой вниз на странице видео:
  - видео в MP4 — 4K, 1440p, 1080p, 720p или 480p;
  - только звук — MP3 или M4A (с обложкой и названием).
- **Удобства FreeTube:** SponsorBlock (пропуск спонсорских вставок), «картинка в
  картинке», фоновое воспроизведение, темы оформления, импорт подписок из YouTube.
- Работает на Mac с **Apple Silicon (M1–M4)** и **Intel**, macOS 12 и новее.

## Установка

1. Скачайте `.dmg` со страницы
   [Releases](https://github.com/arthuralend/greentube/releases) (или из вкладки
   **Actions**, см. ниже). Какой файл нужен:
   - ` → Об этом Mac` → «Чип Apple M…» — берите **`…-AppleSilicon.dmg`**;
   - «Процессор Intel…» — берите **`…-Intel.dmg`**.
2. Откройте `.dmg` и перетащите **GreenTube** в папку **Программы**.
3. Первый запуск. Приложение не заверено в Apple (это платная программа для
   разработчиков), поэтому macOS спросит разрешения:
   - откройте GreenTube — появится предупреждение, нажмите «Готово»;
   - зайдите в **Системные настройки → Конфиденциальность и безопасность**,
     внизу нажмите **«Всё равно открыть»** и подтвердите паролем.

   Можно и одной командой в Терминале:

   ```bash
   xattr -cr /Applications/GreenTube.app
   ```

## Как скачивать

1. Откройте видео и нажмите кнопку **со стрелкой вниз** (рядом с «Поделиться»).
2. Выберите качество видео или «Только звук (MP3/M4A)».
3. Прогресс виден на иконке GreenTube в Dock. Когда файл готов, придёт уведомление —
   нажмите на него, чтобы открыть файл в Finder.

Файлы сохраняются в **Загрузки → GreenTube**.

Видео до 1080p скачиваются в H.264 и открываются в QuickTime, на iPhone и iPad.
4K и 1440p YouTube отдаёт только в VP9/AV1 — такие файлы откройте в
[IINA](https://iina.io) или VLC.

## Перенос подписок из YouTube

**Настройки → Данные → Импортировать подписки**. Файл подписок YouTube выгружается через
[Google Takeout](https://takeout.google.com) (раздел «YouTube и YouTube Music»).

## Как собрать самому

### В GitHub Actions (без Mac под рукой)

- **Actions → Build GreenTube for Mac → Run workflow** — через ~15 минут во
  вкладке запуска появится архив `GreenTube-mac` с обоими `.dmg`.
- Чтобы выпустить релиз со ссылками для скачивания, создайте тег вида `mac-v1.0.0`:

```bash
git tag mac-v1.0.0
```

```bash
git push origin mac-v1.0.0
```

### На своём Mac

Нужны Node.js 22+, Python 3 с Pillow и инструменты разработчика Xcode
(`xcode-select --install`):

```bash
brew install node python
```

```bash
pip3 install pillow
```

```bash
./desktop/build-mac.sh
```

Готовые файлы — в `desktop/out/`. Только для своего типа Mac:
`./desktop/build-mac.sh arm64` или `./desktop/build-mac.sh x64`.

### Что делает скрипт

1. Скачивает FreeTube версии из `desktop/desktop.conf` и проверяет коммит.
2. Применяет `desktop/patches/greentube.patch`: кнопку скачивания, имя GreenTube,
   свой идентификатор приложения (настройки не смешиваются с FreeTube).
3. Рисует иконку и логотипы GreenTube (`desktop/branding.py`).
4. Кладёт внутрь приложения [yt-dlp](https://github.com/yt-dlp/yt-dlp) и
   [ffmpeg](https://ffmpeg.org) (проверяя контрольные суммы).
5. Собирает `.dmg` через electron-builder.

### Как устроено скачивание

Кнопка передаёт ID видео в main-процесс Electron (`src/main/downloader.js` в патче),
он запускает встроенный yt-dlp. Движок JavaScript, который нужен yt-dlp для
YouTube, — сам Electron в режиме Node.js, отдельно ничего ставить не надо.
yt-dlp копируется в `~/Library/Application Support/GreenTube/bin` и раз в сутки
обновляется сам — YouTube часто меняется, и старый yt-dlp перестаёт работать.
Если в настройках задан прокси, скачивание тоже идёт через него.

## Частые проблемы

- **«Приложение повреждено» / не открывается** — см. пункт 3 установки.
- **Скачивание не удалось** — обновите yt-dlp вручную:

  ```bash
  ~/Library/Application\ Support/GreenTube/bin/yt-dlp -U
  ```

- **Видео не грузятся** — в **Настройках → Общие** попробуйте переключить
  «Предпочитаемый движок API» (локальный / Invidious).

## Обновление FreeTube

Поменяйте `FREETUBE_TAG` и `FREETUBE_COMMIT` в `desktop/desktop.conf`. Если патч
не применяется, перенесите изменения вручную и пересоздайте его
(`git diff > desktop/patches/greentube.patch` в папке с исходниками FreeTube).

## Лицензии

GreenTube для Mac — производная работа от FreeTube и распространяется, как и он,
по лицензии [AGPL-3.0](https://github.com/FreeTubeApp/FreeTube/blob/development/LICENSE).
Полные исходники — это FreeTube из `desktop/desktop.conf` плюс файлы из этой папки.
Внутри приложения: yt-dlp ([Unlicense](https://github.com/yt-dlp/yt-dlp/blob/master/LICENSE)),
ffmpeg (LGPL, тексты лицензий лежат рядом с бинарниками в `Contents/Resources/bin`).

GreenTube не связан с Google, YouTube или командой FreeTube. Скачивайте только то,
на что у вас есть права: свои ролики, контент со свободной лицензией и т. п.
