# HFS Media Suite

Turns an [HFS](https://github.com/rejetto/hfs) (HTTP File Server) into a home media library: a movies and series page,
a music page, a Windows helper that plays in MPC-HC, and an Android app for phones and Android TV.
It works with HFS's stock theme; the media pages are the plugin's own and don't depend on any theme.

![Movies and series in HFS Media Suite](docs/screenshots/movies-and-series.png)

**Website:** https://mikelbn.github.io/hfs-media-suite/ · **Docs:** the [wiki](https://github.com/MikeLBN/hfs-media-suite/wiki) · **Downloads:** [Releases](https://github.com/MikeLBN/hfs-media-suite/releases/latest)

## What's in it

| Part | Folder | What it does |
|---|---|---|
| HFS plugin | `plugin/media-suite` | Movies and series at `/media` (posters, artwork, stills, seasons, continue watching, next episode), music at `/listen` (albums from tags and folders, covers, a player in the browser), a status page, buttons in HFS's menu bar |
| Windows helper | `helper` | `MediaSuiteHelper.exe`, a tray app: "Play on this PC" opens movies, episodes and music in MPC-HC, saves where you stopped, plays the next episode, a remote for your phone, and the library for other devices through this PC. Updates itself from the plugin |
| Android app | `android` | The media pages in an app with a real player (libmpv: MKV, HEVC, AV1, HDR tone mapping, styled subtitles), continue watching, next episode, subtitle styling, Android TV |

## Screenshots

| | |
|---|---|
| ![A movie's page](docs/screenshots/title.png) | ![The music page](docs/screenshots/music.png) |
| A movie's page: artwork, details, cast and crew | Music: albums from tags and folders, with a player |
| ![An album](docs/screenshots/album.png) | ![The status page](docs/screenshots/status.png) |
| An album | The status page: scans, tools and matching |

| | | |
|---|---|---|
| ![On a phone](docs/screenshots/phone-movies.png) | ![Music on a phone](docs/screenshots/phone-music.png) | ![The remote](docs/screenshots/phone-remote.png) |
| The pages on a phone | Music on a phone | The Windows helper's remote |

HFS's stock theme gets two buttons in its menu bar:

![Buttons in HFS's menu bar](docs/screenshots/hfs-menu-bar.png)

The screenshots use public-domain movies and made-up music, and are taken by GitHub Actions in a real HFS (`tools/screenshots`).

## Quick start

1. Download `media-suite-plugin-1.0.N.zip` from [Releases](https://github.com/MikeLBN/hfs-media-suite/releases/latest)
   and unzip it into HFS's `plugins` folder, so you get `plugins/media-suite/plugin.js`.
2. In HFS's Admin panel, open **Plugins**, switch on **media-suite** and open its settings: set your video folders
   (HFS paths, like `/Movies/` and `/Series/`), your music folders, and the ffmpeg path.
3. Open `http://<your server>/media/` and sign in with an HFS account.

Then, optionally, run **MediaSuiteHelper.exe** on Windows PCs with MPC-HC, and install the APK on Android phones and TVs.
Step by step: [Installation](https://github.com/MikeLBN/hfs-media-suite/wiki/Installation).

## Requirements

- HFS 3 (tested with the current release in every build)
- FFmpeg with ffprobe, on the HFS computer, for stills, covers and music tags
- Windows helper: Windows 10 or 11 (.NET Framework 4.8, part of Windows) and [MPC-HC](https://github.com/clsid2/mpc-hc) with its web interface on
- Android app: Android 8 or newer

## Building

GitHub Actions builds, tests and releases everything on every push to `main` (versions `v1.0.N`):
the plugin runs in a real HFS with the stock theme, the helper is built with the C# compiler that ships with Windows
and its tests run on Windows, and the APKs are built with Gradle. See [Building](https://github.com/MikeLBN/hfs-media-suite/wiki/Building).

## Disclaimer

**Made by Claude, Anthropic's AI model, directed by MikeLBN.** MikeLBN decided what it should do and steered the changes; Claude wrote the code.

It is provided "as is", without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose and noninfringement. In no event shall MikeLBN, or anyone else involved in making it, be liable for any claim, damages, loss of data or other liability arising from the software or from using it. You use it at your own risk, so keep backups of anything that matters.

It is not an official product of Anthropic, of HFS or of any company whose products it works with. Names and trademarks belong to their owners.

## Dependencies

- [HFS](https://github.com/rejetto/hfs) by rejetto (GPL-3.0), the file server the plugin runs in
- [FFmpeg](https://ffmpeg.org) with ffprobe, installed separately on the HFS computer
- Online lookups by the plugin: Cinemeta (the public metadata service of [Stremio](https://www.stremio.com)) for matching movies and series, posters and details, [Wikidata](https://www.wikidata.org) for cast and crew, and, when switched on, [MusicBrainz](https://musicbrainz.org) and the [Cover Art Archive](https://coverartarchive.org) for album covers
- Windows helper: .NET Framework 4.8 (part of Windows), [MPC-HC](https://github.com/clsid2/mpc-hc), optionally [yt-dlp](https://github.com/yt-dlp/yt-dlp) for web links; its QR code follows [QR Code generator](https://github.com/nayuki/QR-Code-generator) by Project Nayuki (MIT)
- Android app: [Kotlin](https://kotlinlang.org) (Apache 2.0), the Android Gradle Plugin, and [libmpv for Android](https://github.com/jarnedemeulemeester/libmpv-android), which includes [mpv](https://mpv.io), [FFmpeg](https://ffmpeg.org), [libass](https://github.com/libass/libass) and [libplacebo](https://code.videolan.org/videolan/libplacebo), each under its own license (GPL/LGPL among them)
- Build: [GitHub Actions](https://github.com/features/actions) with actions/checkout, setup-node, setup-java, gradle/actions, upload/download-artifact and [softprops/action-gh-release](https://github.com/softprops/action-gh-release)
