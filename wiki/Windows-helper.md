# Windows helper

`MediaSuiteHelper.exe` is a small tray app for Windows PCs with [MPC-HC](https://github.com/clsid2/mpc-hc). It's one file,
with nothing to install. It uses only what ships with Windows (.NET Framework 4.8).

## What it does

- **Play on this PC**: on the media page in a Windows browser, choose **this pc** and press Play. The page opens an
  `hfsmedia://` link, and the helper plays the file in MPC-HC on this PC.
- **Music on this PC**: on the music page, **this pc** sends an album, a shuffle or "add to queue" to MPC-HC as one playlist.
- **Continue watching**: it saves where you stopped to the server every 10 seconds and when you close MPC-HC, under your HFS account.
- **Next episode**: near the end of an episode it shows an up-next card (Play now / Cancel) and opens the next episode.
- **Now playing on the pages**: while MPC-HC plays, your account's media pages (and the app) show a "PC · title" line with controls.
- **Remote**: `http://<this PC>:13580` on a phone on the same network controls MPC-HC, whatever it plays. The tray menu copies the address, and Settings shows it as a QR code.
- **Library on other devices**: `http://<this PC>:13581/media/` shows the media page on a phone or another computer at home,
  passed through to the server, and its Play plays here, on this PC. With a login saved in the helper's Settings, everything
  through this address is signed in as that account.
- **Updates**: the plugin carries the newest helper. When this PC's helper is older, the media and music pages offer **Update**,
  and the helper replaces itself and restarts. The helper's folder must be writable.

<img src="https://raw.githubusercontent.com/MikeLBN/hfs-media-suite/main/docs/screenshots/phone-remote.png" alt="The remote on a phone" width="300">

The remote on a phone, at `http://<this PC>:13580`.

## How it plays files

The helper never hands MPC-HC an address that asks for a sign-in. It plays each file one of two ways:

1. **From a Windows share**, when the server is a Windows PC that shares the media folders. The plugin tells the helper which share
   holds the file (it reads the HFS computer's own shares), and MPC-HC opens `\\server\share\…` directly. Subtitles next to the
   video load as usual.
2. **Streamed through the helper**, when no share can be reached: MPC-HC opens `http://127.0.0.1:13580/f/…` on this PC, and the
   helper fetches the file from HFS with its login. Subtitles next to the video are fetched too.

The helper waits up to 12 seconds for a share before it streams, since a share that isn't connected yet can be slow to answer.

## Setup

1. In MPC-HC: **View → Options → Player → Web Interface → Listen on port 13579**. The helper uses it for continue watching,
   the next episode and the remote. It never changes MPC-HC's settings.
2. Run `MediaSuiteHelper.exe`. It registers the `hfsmedia://` link for your Windows account only.
3. The first time a server wants a sign-in, the helper asks for an HFS user name and password. It keeps the password
   encrypted for your Windows account.

## Settings

Right-click the tray icon → **Settings**:

| Setting | What it's for |
|---|---|
| Server address | Your HFS address, like `192.168.1.10:8080` (typed with or without `http://`). Needed for the remote and the library on other devices; Play from a page works without it, because each link says which server it came from |
| User name, password | The HFS login the helper uses. Devices that open the library through this PC are signed in as this account |
| MPC-HC program | Found by itself; set it if you keep MPC-HC somewhere unusual |
| Remote port | 13580 by default |
| Library port | 13581 by default (the remote's port + 1) |

The tray menu also has **Open the library**, the remote's address, **Library on other devices**, **MPC-HC setup** (what's
missing, with the fix) and **Start with Windows**.

## Portable use

Put `MediaSuiteHelper.exe` in MPC-HC's folder (next to `mpc-hc64.exe` or `mpc-hc.exe`). It then uses that MPC-HC first, with
that MPC-HC's own ini and yt-dlp, and keeps its settings in `MediaSuiteHelper.settings.json` there, so the folder can move between PCs.
The saved password is tied to the Windows account, so another PC asks for it once.

## Files

| What | Where |
|---|---|
| Settings | `%APPDATA%\MediaSuiteHelper\settings.json` |
| Log | `%LOCALAPPDATA%\MediaSuiteHelper\helper.log` |
| Link registration | `HKEY_CURRENT_USER\Software\Classes\hfsmedia` |

## Web links

The media page's "open a link" pill can open a web video in MPC-HC on this PC. MPC-HC uses [yt-dlp](https://github.com/yt-dlp/yt-dlp)
for that; the helper's MPC-HC setup check tells you where to put `yt-dlp.exe`.
