<p align="center"><img src="branding/preview.png" width="128" alt="GreenTube"></p>

<h1 align="center">GreenTube</h1>

<p align="center">YouTube без рекламы, с кнопкой скачивания видео и аудио.<br>
Для Android — на основе <a href="https://revanced.app/">ReVanced</a>,
для Mac — настоящий YouTube с такими же «патчами».</p>

---

> **Нужен готовый APK для телефона, без сборки?** Он описан в [phone/README.md](phone/README.md).
>
> **Нужна версия для телевизора (Android TV, Google TV)?** Она описана в [tv/README.md](tv/README.md).
>
> **Нужна версия для Mac?** Она описана в [desktop/README.md](desktop/README.md):
> настоящий YouTube с вашим аккаунтом, без рекламы, со SponsorBlock, дизлайками
> и скачиванием видео и аудио; `.dmg` для Apple Silicon и Intel.
> Ниже — сборка для Android на основе ReVanced из официального APK YouTube.

## Что умеет

| Функция | Как сделано |
|---|---|
| Нет рекламы в видео | патч ReVanced **Video ads** |
| Нет баннеров, промо и рекламных полок | патч **Hide ads** |
| Пропуск спонсорских вставок | патч **SponsorBlock** |
| Счётчик дизлайков | патч **Return YouTube Dislike** |
| Фоновое воспроизведение и «картинка в картинке» | патч **Remove background playback restrictions** |
| **Скачивание видео и аудио** | патч **Downloads**: кнопка «Скачать» в плеере передаёт ролик в [YTDLnis](https://ytdlnis.org) (на основе yt-dlp), где выбирается формат: видео (MP4/WebM, нужное качество) или только аудио (M4A/MP3/Opus) |
| Вход в свой аккаунт без root | патч **GmsCore support** + приложение ReVanced GmsCore |
| Своё имя и иконка | патч **Custom branding** с именем «GreenTube» и иконкой из `branding/icon` |

## Как это устроено

GreenTube — это **не форк исходников YouTube**, а рецепт сборки. Скрипт `build.sh` берёт
официальный APK YouTube, скачивает инструменты ReVanced (`revanced-cli` и набор
патчей `.rvp`) и применяет к APK выбранные патчи, имя и иконку. Получается
подписанный вашим ключом `GreenTube-*.apk`.

Так же работает и сам ReVanced: он не распространяет готовые модифицированные
приложения, а даёт патчи, которые каждый применяет к своей копии. Поэтому и здесь
в репозитории нет APK — их собираете вы сами, для себя.

```
YouTube.apk ──► revanced-cli + patches.rvp ──► GreenTube.apk
                (настройки: greentube.conf)
```

## Что понадобится

- Компьютер с Linux, macOS или Windows (через WSL/Git Bash), **Java 17+** и `curl`
  (на Mac — см. раздел [«Сборка APK на Mac»](#сборка-apk-на-mac)).
- Телефон на Android 8+.

## Сборка

### 1. Узнайте, какие версии YouTube поддерживаются

```bash
./build.sh --versions
```

Скрипт сам скачает `revanced-cli` и патчи в папку `.tools/` и выведет список
поддерживаемых версий (на момент написания — до **20.40.45**). Берите самую новую
из списка: с другой версией патчи могут не примениться.

### 2. Скачайте APK YouTube нужной версии

Например, на APKMirror. Выбирайте вариант **APK** (не «BUNDLE»/`.apkm`), архитектура —
под ваш телефон или `universal`, DPI — `nodpi`.

### 3. Соберите

```bash
./build.sh ~/Downloads/com.google.android.youtube_20.40.45.apk
```

Готовый файл появится в `out/GreenTube-*.apk`, рядом — лог сборки.
Список всех патчей и их опций: `./build.sh --list`.

> **Сохраните `keystore/greentube.keystore`.** Им подписывается приложение.
> Если ключ потеряется, следующую версию GreenTube нельзя будет поставить поверх —
> придётся удалять старую вместе с настройками.

### Сборка APK на Mac

Этот раздел — про сборку **Android**-версии на компьютере Mac. Версия, которая
работает на самом Mac, описана в [desktop/README.md](desktop/README.md).

```bash
brew install --cask temurin
```

```bash
git clone https://github.com/arthuralend/greentube.git && cd greentube
```

```bash
./build.sh --versions
```

Дальше всё как выше: `./build.sh ~/Downloads/youtube.apk`, готовый файл —
в `out/`. Перекиньте его на телефон (AirDrop не подойдёт — через Telegram,
облако, кабель или `adb install`). Встроенный в macOS bash 3.2 подходит.

### Где взять патчи, если скачивание не работает

В 2026 году репозиторий `ReVanced/revanced-patches` на GitHub временно блокировался
по DMCA-жалобе (GitHub отдаёт код **451**), разработка шла на
[зеркале в GitLab](https://gitlab.com/revanced/revanced-patches). Если `build.sh`
сообщает об ошибке 451:

1. Посмотрите актуальную ссылку на скачивание патчей на [revanced.app](https://revanced.app/)
   или в [ReVanced/where-is-revanced-patches](https://github.com/ReVanced/where-is-revanced-patches).
2. Скачайте файл `patches-*.rvp` и укажите путь к нему:

```bash
PATCHES_RVP=~/Downloads/patches-6.1.0.rvp ./build.sh ~/Downloads/youtube.apk
```

Версия патчей должна подходить к `revanced-cli` (для CLI 6.x — патчи 6.x).
Обе версии задаются в `greentube.conf`.

## Установка на телефон

Поставьте три приложения:

1. **ReVanced GmsCore** — нужен, чтобы входить в аккаунт Google.
   Скачайте с [GitHub ReVanced/GmsCore](https://github.com/ReVanced/GmsCore/releases),
   установите и разрешите ему работу в фоне (отключите оптимизацию батареи).
2. **GreenTube** — файл `out/GreenTube-*.apk`. Он ставится рядом с обычным YouTube,
   ничего удалять не нужно.
3. **YTDLnis** — загрузчик видео и аудио. Скачайте с [ytdlnis.org](https://ytdlnis.org)
   или из F-Droid/IzzyOnDroid.

## Как скачивать видео и аудио

1. В GreenTube откройте ролик и нажмите кнопку загрузки (стрелка вниз) в плеере
   или обычную кнопку «Скачать» под видео.
2. Ссылка откроется в YTDLnis. Выберите:
   - **Видео** — качество и формат (например, 1080p MP4);
   - **Аудио** — только звук (M4A, MP3, Opus).
3. Файл сохранится в папку загрузок телефона.

Настройки — в GreenTube: **Настройки → ReVanced → Плеер → Внешний загрузчик**.
Там можно включить/выключить кнопку в плеере и выбрать другой загрузчик
(Seal, NewPipe и т. п.). По умолчанию выбран YTDLnis.

## Сборка в GitHub Actions

Workflow `.github/workflows/build.yml` собирает GreenTube в облаке по кнопке
**Actions → Build GreenTube → Run workflow**: укажите прямую ссылку на APK YouTube
и, при необходимости, на `.rvp`.

- Работает **только в приватном репозитории**: в публичном APK стал бы доступен всем
  для скачивания, а раздавать модифицированный YouTube нельзя. В публичном
  репозитории workflow остановится с ошибкой — собирайте локально.
- Чтобы обновления вставали поверх, добавьте секреты репозитория:
  `KEYSTORE_BASE64` (результат `base64 -w0 keystore/greentube.keystore`, на Mac —
  `base64 -i keystore/greentube.keystore`) и, если
  задавали, `KEYSTORE_PASSWORD`, `KEYSTORE_ENTRY_PASSWORD`. Если секрета нет,
  при первом запуске новый ключ выгрузится отдельным артефактом на 1 день —
  сохраните его как секрет.

## Настройка

Всё меняется в `greentube.conf`:

- `APP_NAME` — имя приложения на рабочем столе;
- `ICON_DIR` — папка с иконкой; свою иконку сгенерирует `python3 tools/make_icons.py`
  (нужен Pillow) — правьте цвета и рисунок прямо в скрипте;
- `ENABLE_PATCHES` / `DISABLE_PATCHES` — какие патчи включить или выключить;
- `PACKAGE_NAME` — своё имя пакета (по умолчанию не меняется);
- `CLI_VERSION`, `PATCHES_VERSION` — версии инструментов ReVanced.

## Без компьютера

Если компьютера нет, то же самое можно сделать прямо на телефоне в приложении
[ReVanced Manager](https://revanced.app/): выбрать APK YouTube, отметить те же
патчи, в «Custom branding» указать имя GreenTube. Иконку из `branding/icon` для
этого нужно скопировать на телефон.

## Частые проблемы

- **«Часть патчей не применилась»** — версия YouTube не из списка `--versions`.
- **«App not installed» при обновлении** — APK подписан другим ключом; нужен тот же
  `keystore/greentube.keystore`.
- **Не входит в аккаунт / видео не грузятся** — не установлен или усыплён GmsCore.
- **Кнопка «Скачать» ничего не делает** — не установлен YTDLnis или выбран другой
  загрузчик в настройках.

## Правовое

GreenTube — сборочный скрипт для личного использования. Он не содержит кода YouTube
и не распространяет модифицированные APK. Блокировка рекламы и скачивание могут
нарушать условия использования YouTube; скачивайте только то, на что у вас есть
права (свои ролики, контент со свободной лицензией и т. п.). GreenTube не связан
с Google, YouTube или командой ReVanced.
