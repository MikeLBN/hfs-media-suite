# Plugin settings

All of these are on the plugin's page in HFS's Admin panel (**Plugins → media-suite → settings**).

## General

| Setting | What it does | Default |
|---|---|---|
| Buttons in HFS's menu bar | Adds **Movies & series** and **Music** to the menu bar of HFS's file pages | on |
| Who can edit the library | **HFS admins only** (accounts with Admin access, directly or through a group), or **every signed-in account**. Editing means changing titles, years and covers, hiding titles and rescanning from the pages | HFS admins only |

## Tools, used by both libraries

| Setting | What it does | Default |
|---|---|---|
| ffmpeg executable | `ffmpeg` or its folder; `ffprobe` must be next to it. **Test ffmpeg** checks it and makes one still | none |
| Automatic rescan | Off, every 3, 6 or 12 hours, or once a day at a set time. Rescans pick up new, moved and deleted files | off |
| Daily rescan time | 24-hour time on the HFS computer | 04:00 |

## Movies and series

| Setting | What it does | Default |
|---|---|---|
| Page address | Where the page opens. The Android app expects `/media` | `/media` |
| Video folders | HFS paths, one per line | `/Movies/`, `/Series/` |
| Stills and image cache | One frame per movie or series (and per episode when opened), and small cached posters. Needs ffmpeg | on |

## Music

| Setting | What it does | Default |
|---|---|---|
| Page address | Where the music page opens. Don't use the address of an HFS folder | `/listen` |
| Music folders | HFS paths, one per line | `/music/` |
| Covers from the internet | Looks up a cover on MusicBrainz and the Cover Art Archive when an album has none | on |

## Where things are kept

The library, the artwork cache and everyone's "continue watching" points are kept in HFS's storage folder for the plugin
(`plugins/media-suite/storage`). Settings are in HFS's `config.yaml` under `plugins_config`.
