# HFS Media Suite

HFS Media Suite turns an [HFS](https://github.com/rejetto/hfs) file server into a home media library.
![Movies and series](https://raw.githubusercontent.com/MikeLBN/hfs-media-suite/main/docs/screenshots/movies-and-series.png)

It has three parts, and only the first is required:

- **The HFS plugin** adds a movies and series page (`/media`), a music page (`/listen`) and a status page. It works with HFS's stock theme and with any other theme, because the media pages are its own.
- **The Windows helper** (`MediaSuiteHelper.exe`) plays movies, episodes and music from those pages in MPC-HC on a Windows PC, remembers where you stopped, plays the next episode, and gives you a remote on your phone.
- **The Android app** shows the media pages with a real video player, on phones and on Android TV.

## Start here

1. [Installation](Installation): the plugin, then the helper and the app if you want them
2. [Organizing your files](Organizing-your-files): how movies, series and music are recognized
3. [Plugin settings](Plugin-settings): every setting on the plugin's page in HFS's Admin panel

## The parts in detail

- [Media pages](Media-pages): what you can do on `/media`, `/listen` and the status page
- [Windows helper](Windows-helper): Play on this PC, the remote, the library on other devices, updates
- [Android app](Android-app): sign-in, the player, subtitles, Android TV

## When something doesn't work

- [Troubleshooting](Troubleshooting)
- [Building](Building) from source

Downloads are on the [Releases](https://github.com/MikeLBN/hfs-media-suite/releases/latest) page, and the project's website is at https://mikelbn.github.io/hfs-media-suite/.
