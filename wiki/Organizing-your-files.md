# Organizing your files

The plugin reads the folders you list in its settings. It recognizes most common layouts; these work best.

## Movies

```
Movies/
  Alien (1979)/
    Alien (1979).mkv
    Alien (1979).en.srt
  Heat (1995).mkv
```

The year helps matching. Release tags like `1080p`, `BluRay` or `x265` in the name are ignored.

## Series

```
Series/
  Dark/
    Season 1/
      Dark S01E01.mkv
      Dark S01E02.mkv
    Season 2/
      ...
```

Episodes are found by `S01E01` or `1x01` in the name, or by `Season 1` (or `S01`, or `Specials`) folders with numbered files.
A folder called `Series`, `Shows` or `TV` marks its contents as series; a folder called `Movies` marks movies.

## Extras

Folders like `Extras`, `Featurettes`, `Behind the scenes`, `Deleted scenes`, `Trailers` and `Samples`, and files ending in
`-trailer` or `-sample`, are left out of the library.

## Subtitles

Subtitle files next to the video with the same name, optionally with a language (`Dark S01E01.de.srt`, `Alien (1979).eng.forced.srt`),
are picked up by the Windows helper and the Android app.

## Posters and covers

A `poster.jpg`, `folder.jpg` or `cover.jpg` in a title's folder is used first. Otherwise the plugin looks the title up online.
For music, a cover image in the album folder or a cover inside the files is used, then (if switched on) MusicBrainz.

## When a title is matched wrong

Open the **status** page (from the movies page, or `/media/status`). It lists titles that couldn't be matched and lets you fix
them. On the movies page, a title's ☰ menu has **edit details** and **change cover**, for accounts that can edit the library.
