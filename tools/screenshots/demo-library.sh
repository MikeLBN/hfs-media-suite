#!/usr/bin/env bash
# Makes a small demo library for screenshots: public-domain and openly licensed films, a public-domain series,
# and music by made-up artists (tones, with tags and plain covers). The videos are a few seconds of plain color.
#   demo-library.sh <folder>
set -eu
D="$1"
vid() { mkdir -p "$(dirname "$1")"; ffmpeg -loglevel error -y -f lavfi -i "color=c=0x1d2230:s=320x180:d=3" -f lavfi -i "anullsrc=r=48000:cl=stereo" -t 3 -c:v libx264 -preset ultrafast -c:a aac -shortest "$1"; }
for t in "Nosferatu (1922)" "Metropolis (1927)" "The General (1926)" "Sherlock Jr. (1924)" "The Kid (1921)" "Safety Last! (1923)" \
         "Night of the Living Dead (1968)" "His Girl Friday (1940)" "Charade (1963)" "Detour (1945)" "The Little Shop of Horrors (1960)" \
         "The Cabinet of Dr. Caligari (1920)" "Battleship Potemkin (1925)" "The Phantom of the Opera (1925)" "Carnival of Souls (1962)"; do
  vid "$D/Movies/$t/$t.mkv"
done
for e in 01 02 03 04; do vid "$D/Series/Flash Gordon (1954)/Season 1/Flash Gordon S01E$e.mkv"; done
for e in 01 02 03; do vid "$D/Series/The Cisco Kid (1950)/Season 1/The Cisco Kid S01E$e.mkv"; done
song() { # dir artist album n title color
  mkdir -p "$1"
  [ -f "$1/cover.jpg" ] || ffmpeg -loglevel error -y -f lavfi -i "gradients=s=600x600:c0=$6:c1=0x101218:x0=0:y0=0:x1=600:y1=600:d=1" \
    -vf "drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='$3':fontcolor=white@0.92:fontsize=46:x=44:y=h-140,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='$2':fontcolor=white@0.6:fontsize=28:x=46:y=h-80" \
    -frames:v 1 "$1/cover.jpg"
  ffmpeg -loglevel error -y -f lavfi -i "sine=frequency=$((200 + $4 * 40)):duration=4" -c:a libmp3lame -b:a 96k \
    -metadata artist="$2" -metadata album_artist="$2" -metadata album="$3" -metadata track="$4" -metadata title="$5" -metadata date=2024 -metadata genre="Electronic" \
    "$1/$(printf %02d "$4") $5.mp3"
}
n=0; for t in "Lantern Light" "Paper Boats" "Slow Harbor" "Night Ferry" "Low Tide"; do n=$((n+1)); song "$D/Music/Northbound Echo/Harbor Lights" "Northbound Echo" "Harbor Lights" $n "$t" 0x2f6f8f; done
n=0; for t in "Copper Sky" "Dust and Rail" "Long Road Home" "Signal Fire"; do n=$((n+1)); song "$D/Music/Mira Vale/Copper Sky" "Mira Vale" "Copper Sky" $n "$t" 0xb0603a; done
n=0; for t in "Glass Garden" "Afterglow" "Orbit" "Static Bloom"; do n=$((n+1)); song "$D/Music/The Quiet Static/Glass Garden" "The Quiet Static" "Glass Garden" $n "$t" 0x6c4fa0; done
n=0; for t in "First Light" "Morning Run" "Open Window"; do n=$((n+1)); song "$D/Music/Mira Vale/First Light" "Mira Vale" "First Light" $n "$t" 0x3f8f5a; done
n=0; for t in "Fieldnotes" "Weather Report" "Shortwave" "Map Room"; do n=$((n+1)); song "$D/Music/Paper Satellites/Fieldnotes" "Paper Satellites" "Fieldnotes" $n "$t" 0xa08a2f; done
find "$D" -type f | wc -l
