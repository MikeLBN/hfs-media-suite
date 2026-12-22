# Android app

The app shows the media pages from your server, with its own video player behind Play. It runs on phones, tablets and Android TV (Android 8 or newer).

<img src="https://raw.githubusercontent.com/MikeLBN/hfs-media-suite/main/docs/screenshots/phone-movies.png" alt="The movies page on a phone" width="280"> <img src="https://raw.githubusercontent.com/MikeLBN/hfs-media-suite/main/docs/screenshots/phone-music.png" alt="The music page on a phone" width="280">

The media pages on a phone: the app shows these same pages, with its own player behind Play.

## Install

Every release has APKs:

- `hfs-media-suite-1.0.N-arm64-v8a.apk`: most phones and TVs
- `hfs-media-suite-1.0.N-universal.apk`: any device, if you're not sure
- `armeabi-v7a` and `x86_64` builds for older or unusual devices

Download it on the device and open it. Android asks once to allow installs from the browser. Later releases install over the old one.

## First start

Enter your server's address (like `http://192.168.1.10:8080`) and your HFS user name and password. They're kept encrypted on the device.
When HFS forgets the sign-in after a while, the app signs in again by itself and reloads the page.

The app opens the movies and series page, so keep the plugin's page address at `/media`.

## The player

The player is [mpv](https://mpv.io) (libmpv): MKV, HEVC and 10-bit, AV1, DTS and TrueHD, styled (ASS) and picture subtitles, and HDR tone-mapped on ordinary screens.

- Tap for controls; double-tap left or right to go 10 s back or on
- Speed, audio and subtitle buttons top right (with subtitle timing)
- Swipe up or down on the left for brightness (player only), on the right for volume
- Picture-in-picture
- Where you stop is saved on the server, the same place the web page and the Windows helper use

## Next episode

Near the end of an episode a **next episode** card shows (at the credits when the file's chapters mark them, otherwise 30 s before
the end) and plays the next one after a countdown (10 s by default). **Play next** goes at once, **watch the credits** stays.
With **play the next episode by itself** off, the card only offers it.

## Languages and subtitles

**Settings → languages** sets your audio and subtitle languages in order, and when subtitles show: always, only when the audio
isn't in your subtitle languages, only signs and songs (forced), or off.

**Settings → subtitle style** sets font (including your own .ttf/.otf/.ttc), size, letter spacing, colors with opacity, outline,
shadow or a background box, and the distance from the edge. Changes show at once.

## Settings

Open them with the gear in the player, by holding the back button on the media page, or by long-pressing the app icon → **settings**
(**change server** there goes straight to the address).

## Android TV

The same APK installs on Android TV and shows in the TV's app row. The remote's arrows and OK move around the media page.
In the player: OK plays or pauses, left and right go 10 s back or on, up or down shows the controls, back hides them and then
leaves, and the remote's media buttons do what they say. Menu opens the settings.

## Signing

Releases are signed with one key kept in the repository's secrets, so each release installs over the last. A build without that key
(a fork, a local build) is signed with Android's debug key and can't update an installed release.
