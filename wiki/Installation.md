# Installation

## What you need

- **HFS 3**, running on any computer (Windows, Linux or macOS). Get it from [HFS's releases](https://github.com/rejetto/hfs/releases).
- **FFmpeg with ffprobe** on the HFS computer. The plugin uses it for video stills, small poster copies and music tags. Without it the pages still work, with fewer pictures.
- An **HFS account** for everyone who uses the pages. The media pages always ask for a sign-in.

## 1. The plugin

1. Download `media-suite-plugin-1.0.N.zip` from the [latest release](https://github.com/MikeLBN/hfs-media-suite/releases/latest).
2. Unzip it into HFS's `plugins` folder. You should end up with `plugins/media-suite/plugin.js`.
   The `plugins` folder sits next to HFS's `config.yaml` (HFS shows its working folder at the top of its log).
3. Open HFS's Admin panel → **Plugins**. Switch **media-suite** on.
4. Open the plugin's settings (the gear next to it):
   - **ffmpeg executable**: the path to `ffmpeg.exe` (or `ffmpeg`), or its folder. `ffprobe` must sit next to it. Press **Test ffmpeg**.
   - **Video folders**: the HFS paths of your movie and series folders, one per line, like `/Movies/` and `/Series/`. These are paths in HFS's shared files, not disk paths.
   - **Music folders**: the HFS paths of your music, like `/Music/`.
5. Press **Rescan library** and **Rescan music**. Progress shows in HFS's log.
6. Open `http://<your server>/media/` in a browser and sign in.

   ![The sign-in page](https://raw.githubusercontent.com/MikeLBN/hfs-media-suite/main/docs/screenshots/sign-in.png)

With HFS's stock theme, the file pages also get **Movies & series** and **Music** buttons in the menu bar. You can switch them off in the plugin's settings.

![Buttons in HFS's menu bar](https://raw.githubusercontent.com/MikeLBN/hfs-media-suite/main/docs/screenshots/hfs-menu-bar.png)

See [Plugin settings](Plugin-settings) for the rest.

## 2. The Windows helper (optional)

For Windows PCs where you want movies and music to play in [MPC-HC](https://github.com/clsid2/mpc-hc):

1. Install MPC-HC and switch its web interface on: **View → Options → Player → Web Interface → Listen on port 13579**.
2. Download `MediaSuiteHelper.exe` from the release, or from the link the media page shows on a Windows PC.
3. Put it in a folder you keep (for example next to MPC-HC) and run it once. It sits in the tray. To have it start with Windows, tick **Start with Windows** in its tray menu.
4. On the media page on that PC, choose **this pc** and press Play.

The first time, the helper asks for an HFS login when the server wants one. Details: [Windows helper](Windows-helper).

## 3. The Android app (optional)

1. On the phone or TV, download `hfs-media-suite-1.0.N-arm64-v8a.apk` from the release (or the **universal** APK if you're not sure) and open it. Android asks once to allow installs from the browser.
2. Start the app and enter your server's address, like `http://192.168.1.10:8080`, with your HFS user name and password.

Later releases install over the old one. Details: [Android app](Android-app).

## Updating

- **Plugin**: unzip the new zip into HFS's `plugins` folder over the old one, replacing the files. HFS reloads it by itself. Keep the `plugins/media-suite/storage` folder: it holds the library, the artwork cache and everyone's continue-watching points. Settings are in HFS's own config.
- **Helper**: the media pages offer the update when the plugin carries a newer helper; press **Update**.
- **App**: install the new APK over the old one.
