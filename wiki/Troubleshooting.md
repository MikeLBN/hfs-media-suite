# Troubleshooting

## The pages

**`/media` shows HFS's file list or "not found".**
The plugin isn't running. In HFS's Admin panel → Plugins, check that **media-suite** is there and switched on, and look at HFS's log for errors.
The folder must be `plugins/media-suite` with `plugin.js` directly inside it.

**The library is empty.**
Check **Video folders** in the plugin's settings: they are HFS paths (as in the address bar, like `/Movies/`), not disk paths.
Press **Rescan library** and watch HFS's log. The status page (`/media/status`) shows what was scanned.

**No stills or covers.**
Set the **ffmpeg executable** and press **Test ffmpeg**. `ffprobe` must sit next to `ffmpeg`. Online artwork needs the HFS computer to reach the internet.

**I can't edit titles or covers.**
By default only HFS admins can. Give the account Admin access in HFS, or set **Who can edit the library** to every signed-in account.

**The sign-in page says the user name or password is wrong, but they're right.**
The account may be disabled, expired, or limited to some networks in HFS (Admin → Accounts).

**No Movies & series and Music buttons on HFS's file pages.**
They're in the stock theme's menu bar. Check **Buttons in HFS's menu bar** in the plugin's settings. A theme without HFS's menu bar won't show them; open `/media` directly.

## The Windows helper

**"The Media Suite helper isn't running on this computer."**
Start `MediaSuiteHelper.exe`. If it runs, check that nothing else uses port 13580 (the tray menu says so if the port is taken).

**Play does nothing.**
Your browser may ask whether to open the `hfsmedia` link: allow it. Run the helper once so it registers the link.

**MPC-HC opens but continue watching and the next episode don't work.**
Switch MPC-HC's web interface on: View → Options → Player → Web Interface → Listen on port 13579. The tray menu's **MPC-HC setup** shows what's missing.

**Subtitles show only as "SubRip" or by format.**
The file was streamed through the helper, not opened from a Windows share. Sharing the media folders on the HFS computer (and
being able to open them from this PC) gives MPC-HC the files directly. The log (`%LOCALAPPDATA%\MediaSuiteHelper\helper.log`) says why it streamed.

**"Library on other devices" says the helper doesn't know your server.**
Enter your HFS address in the helper's Settings, or play something once from the media page on that PC.

**Update fails.**
The helper's folder must be writable. Otherwise download `MediaSuiteHelper.exe` from the media page and replace the old one.

## The Android app

**"isn't answering".**
Check the address (with the port, like `http://192.168.1.10:8080`) and that the phone is on the same network as the server.

**"didn't accept the saved login".**
Open settings → change server and enter the user name and password again.

**A video won't play.**
The app plays almost everything mpv can. Check that the account may download that file in HFS: the app plays through HFS's own file permissions.
