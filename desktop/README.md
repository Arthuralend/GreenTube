<p align="center"><img src="build/icon.png" width="128" alt="GreenTube"></p>

<h1 align="center">GreenTube для Mac</h1>

<p align="center">Настоящий YouTube на Mac — с вашим аккаунтом, подписками и рекомендациями,<br>
но без рекламы, со SponsorBlock, дизлайками и кнопкой «Скачать». Как ReVanced, только для Mac.</p>

---

## Что умеет

| «Патч» | Что делает |
|---|---|
| **Блокировка рекламы** | вырезает рекламу из ответов YouTube; рекламные баннеры и запросы блокирует Ghostery Adblocker (фильтры EasyList и uBlock Origin); если ролик-реклама всё же запустится, он мгновенно проматывается; окно «Блокировщики рекламы запрещены» убирается |
| **SponsorBlock** | пропускает спонсорские вставки, саморекламу и просьбы подписаться |
| **Return YouTube Dislike** | показывает число дизлайков рядом с кнопкой |
| **Кнопка «Скачать»** | на странице видео: MP4 в 4K, 1440p, 1080p, 720p, 480p или только звук MP3/M4A |
| **Ваш аккаунт** | вход в Google, подписки, история, плейлисты, комментарии — всё как на youtube.com |

Всё включается и выключается в меню **GreenTube** (галочки), страница сразу
перезагружается с новыми настройками.

Работает на Mac с **Apple Silicon (M1–M4)** и **Intel**, macOS 12 и новее.

## Установка

1. Скачайте `.dmg` со страницы
   [Releases](https://github.com/arthuralend/greentube/releases) (или из вкладки
   **Actions**, см. ниже). Какой файл нужен:
   - ` → Об этом Mac` → «Чип Apple M…» — **`…-AppleSilicon.dmg`**;
   - «Процессор Intel…» — **`…-Intel.dmg`**.
2. Откройте `.dmg` и перетащите **GreenTube** в папку **Программы**.
3. Первый запуск. Приложение не заверено в Apple (это платная программа для
   разработчиков), поэтому macOS спросит разрешения:
   - откройте GreenTube — появится предупреждение, нажмите «Готово»;
   - зайдите в **Системные настройки → Конфиденциальность и безопасность**,
     внизу нажмите **«Всё равно открыть»** и подтвердите паролем.

   Или одной командой в Терминале:

   ```bash
   xattr -cr /Applications/GreenTube.app
   ```

4. Войдите в аккаунт кнопкой «Войти» на YouTube, как в браузере.

## Как скачивать

1. Откройте видео, под ним нажмите **«Скачать»** (рядом с «Поделиться»).
2. Выберите качество видео или «Только звук (MP3/M4A)».
3. Прогресс виден на иконке GreenTube в Dock. Когда файл готов, придёт уведомление —
   нажмите на него, чтобы открыть файл в Finder.

Файлы сохраняются в **Загрузки → GreenTube** (меню **GreenTube → Открыть папку загрузок**).

Видео до 1080p скачиваются в H.264 и открываются в QuickTime, на iPhone и iPad.
4K и 1440p YouTube отдаёт только в VP9/AV1 — такие файлы откройте в
[IINA](https://iina.io) или VLC.

## Горячие клавиши

| Клавиши | Действие |
|---|---|
| ⌘[ / ⌘] | назад / вперёд |
| ⇧⌘H | главная YouTube |
| ⌘N | новое окно |
| ⇧⌘C | скопировать ссылку на текущую страницу |
| ⌘R | обновить |

Ссылки на другие сайты открываются в вашем обычном браузере.

## Как собрать самому

### В GitHub Actions (Mac не нужен)

- **Actions → Build GreenTube for Mac → Run workflow** — через несколько минут во
  вкладке запуска появится архив `GreenTube-mac` с обоими `.dmg`.
  Workflow запускается из основной ветки репозитория (`main`).
- Чтобы выпустить релиз со ссылками для скачивания, создайте тег вида `mac-v1.0.0`:

```bash
git tag mac-v1.0.0
```

```bash
git push origin mac-v1.0.0
```

### На своём Mac

Нужны Node.js 22+ и инструменты разработчика Xcode:

```bash
xcode-select --install
```

```bash
brew install node
```

```bash
./desktop/build-mac.sh
```

Готовые файлы — в `desktop/out/`. Только для своего типа Mac:
`./desktop/build-mac.sh arm64` или `./desktop/build-mac.sh x64`.

Запустить без сборки, для разработки:

```bash
cd desktop && npm install && npm start
```

(в этом режиме для скачивания нужен `yt-dlp` в системе: `brew install yt-dlp ffmpeg`).

## Как это устроено

```
desktop/
├── src/main.js        окно с youtube.com, меню, блокировщик рекламы, запросы к SponsorBlock и RYD
├── src/preload.js     мост между страницей YouTube и приложением
├── src/page.js        «патчи» страницы: реклама, SponsorBlock, дизлайки, кнопка «Скачать»
├── src/downloader.js  скачивание через встроенные yt-dlp и ffmpeg
├── src/settings.js    настройки (~/Library/Application Support/GreenTube/settings.json)
├── build-mac.sh       сборка .dmg
└── make_icon.py       иконка приложения
```

- Это Electron-приложение. В окне открывается обычный `youtube.com`, а `page.js`
  встраивается в страницу раньше скриптов YouTube — так же, как ReVanced
  встраивает свои патчи в приложение YouTube.
- Реклама вырезается из ответов плеера (`adPlacements`, `playerAds`, `adSlots`) —
  тот же приём, что у uBlock Origin. Сетевые запросы к рекламным серверам
  блокирует [Ghostery Adblocker](https://github.com/ghostery/adblocker); фильтры
  обновляются раз в три дня.
- SponsorBlock запрашивается по префиксу хэша ID видео, поэтому сервер не знает,
  что именно вы смотрите. Дизлайки — с [Return YouTube Dislike](https://returnyoutubedislike.com).
- Скачивание: встроенный [yt-dlp](https://github.com/yt-dlp/yt-dlp) и
  [ffmpeg](https://ffmpeg.org). Движок JavaScript для yt-dlp — сам Electron в
  режиме Node.js. yt-dlp копируется в `~/Library/Application Support/GreenTube/bin`
  и раз в сутки обновляется сам.

## Частые проблемы

- **«Приложение повреждено» / не открывается** — см. пункт 3 установки.
- **Google не пускает в аккаунт** («Этот браузер или приложение может быть
  небезопасным») — Google ограничивает вход из встроенных браузеров. GreenTube
  для страниц входа представляется Firefox, обычно этого хватает. Если нет —
  попробуйте ещё раз позже или войдите через другой способ подтверждения.
- **Снова появилась реклама** — YouTube регулярно меняет сайт. Перезапустите
  приложение (обновятся фильтры) и проверьте, нет ли новой версии GreenTube.
- **Скачивание не удалось** — меню **GreenTube → Обновить yt-dlp** и попробуйте снова.
- **Нет кнопки «Скачать» или дизлайков** — YouTube изменил вёрстку страницы;
  нужна новая версия GreenTube (селекторы — в `src/page.js`).

## Лицензии

Код GreenTube для Mac — MIT. Внутри приложения: Electron (MIT),
Ghostery Adblocker (MPL-2.0), yt-dlp ([Unlicense](https://github.com/yt-dlp/yt-dlp/blob/master/LICENSE)),
ffmpeg (LGPL; тексты лицензий лежат рядом с бинарниками в `Contents/Resources/bin`).
Данные SponsorBlock — CC BY-NC-SA 4.0, сервис [sponsor.ajay.app](https://sponsor.ajay.app).

GreenTube не связан с Google, YouTube, ReVanced, SponsorBlock или Return YouTube Dislike.
Блокировка рекламы и скачивание могут нарушать условия использования YouTube;
скачивайте только то, на что у вас есть права.
