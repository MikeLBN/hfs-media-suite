#!/usr/bin/env bash
# Runs the plugin in a real HFS with the stock theme and checks the pages and the API.
#   plugin/tests/stock-hfs.sh <path to hfs's src/index.js>
set -eu
HFS="$1"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
W="$(mktemp -d)"; trap 'kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; rm -rf "$W"' EXIT
PORT=18080; B="http://127.0.0.1:$PORT"
mkdir -p "$W/plugins" "$W/media/Movies/Alien (1979)" "$W/media/Series/Dark/Season 1" "$W/media/music/Artist/Album"
cp -r "$REPO/plugin/media-suite" "$W/plugins/media-suite"
head -c 4096 /dev/urandom > "$W/media/Movies/Alien (1979)/Alien (1979).mkv"
head -c 4096 /dev/urandom > "$W/media/Series/Dark/Season 1/Dark S01E01.mkv"
head -c 4096 /dev/urandom > "$W/media/Series/Dark/Season 1/Dark S01E02.mkv"
head -c 4096 /dev/urandom > "$W/media/music/Artist/Album/01 Song.mp3"
cat > "$W/config.yaml" <<YAML
port: $PORT
open_browser_at_start: false
enable_plugins: [media-suite]
accounts:
  admin: { password: adminpw, admin: true }
  viewer: { password: viewerpw }
vfs:
  can_see: true
  can_read: true
  children:
    - { name: Movies, source: "$W/media/Movies" }
    - { name: Series, source: "$W/media/Series" }
    - { name: music, source: "$W/media/music" }
plugins_config:
  media-suite: { stills: "off", musicOnlineCovers: "off" }
YAML
node "$HFS" --cwd "$W" > "$W/hfs.log" 2>&1 & PID=$!
for i in $(seq 90); do curl -fs "$B/~/media-suite/login" -o /dev/null && break; sleep 1; done # the plugin has loaded
fail() { echo "FAIL: $*"; echo "---- hfs log"; tail -40 "$W/hfs.log"; exit 1; }
ok() { echo "ok   $*"; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

# not signed in: the pages send you to the suite's own sign-in page
loc=$(curl -s -o /dev/null -w '%{redirect_url}' "$B/media/")
[[ "$loc" == *"/~/media-suite/login?return=%2Fmedia%2F" ]] || fail "media page without login redirects to the sign-in page (got '$loc')"; ok "sign-in redirect"
curl -fs "$B/~/media-suite/login" | grep 'Sign in' >/dev/null || fail "sign-in page"; ok "sign-in page"
[[ $(code "$B/~/media-suite/catalog") == 403 ]] || fail "API needs a login"; ok "API needs a login"

# stock HFS file page loads the menu buttons script
curl -fs -A "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36" "$B/" | grep 'media-suite/menu.js' >/dev/null || fail "stock theme page loads menu.js"; ok "stock theme loads menu.js"
curl -fs "$B/~/plugins/media-suite/menu.js" | grep appendMenuBar >/dev/null || fail "menu.js served"; ok "menu.js served"

login() { rm -f "$W/$1.jar"; [[ $(code -c "$W/$1.jar" -H 'content-type: application/json' -H 'x-hfs-anti-csrf: 1' -X POST --data "{\"username\":\"$1\",\"password\":\"$2\"}" "$B/~/api/login") == 200 ]] || fail "login $1"; }
login admin adminpw; ok "HFS login (the sign-in page's call)"
login viewer viewerpw
A=(-b "$W/admin.jar" -c "$W/admin.jar"); V=(-b "$W/viewer.jar")

page=$(curl -fs "${A[@]}" "$B/media/") || fail "media page"
echo "$page" | grep 'account.js' >/dev/null || fail "media page html"; ! echo "$page" | grep -qi 'theme/night.js' || fail "no theme files"; ok "media page"
curl -fs "${A[@]}" "$B/listen/" | grep 'music.js' >/dev/null || fail "music page"; ok "music page"
curl -fs "${A[@]}" "$B/media/status" | grep 'status.js' >/dev/null || fail "status page"; ok "status page"
for f in remote.js remote.css keys.js account.js helper-update.js; do [[ $(code "${A[@]}" "$B/~/media-suite/$f") == 200 ]] || fail "$f"; done; ok "shared scripts"
[[ $(curl -fs "${A[@]}" "$B/~/media-suite/whoami") == *'"user":"admin"'* ]] || fail "whoami"; ok "whoami"

# scan and the catalog
curl -fs "${A[@]}" -X POST -H 'x-hfs-anti-csrf: 1' "$B/~/media-suite/scan" > /dev/null || fail "scan"
for i in $(seq 30); do cat=$(curl -fs "${A[@]}" "$B/~/media-suite/catalog"); echo "$cat" | grep 'Dark S01E02' >/dev/null && break; sleep 1; done
echo "$cat" | grep 'Alien (1979).mkv' >/dev/null && echo "$cat" | grep 'Dark S01E02' >/dev/null || fail "catalog has the films and episodes: $cat"; ok "catalog"
echo "$cat" | grep '"admin":true' >/dev/null || fail "admin can edit"; ok "admin can edit"
vc=$(curl -fs "${V[@]}" "$B/~/media-suite/catalog"); echo "$vc" | grep '"admin":false' >/dev/null || fail "a plain account can't edit by default"; ok "plain account can't edit"
[[ $(code "${V[@]}" -X POST -H 'x-hfs-anti-csrf: 1' "$B/~/media-suite/scan") == 403 ]] || fail "plain account can't rescan"; ok "plain account can't rescan"

curl -fs "${A[@]}" -X POST -H 'x-hfs-anti-csrf: 1' "$B/~/media-suite/music/scan" > /dev/null || fail "music scan"
for i in $(seq 30); do m=$(curl -fs "${A[@]}" "$B/~/media-suite/music/status"); echo "$m" | grep '"scanning":false' >/dev/null && break; sleep 1; done
ok "music scan"

grep -qi 'error' "$W/hfs.log" && { echo "---- HFS log has errors:"; grep -i error "$W/hfs.log"; } || true
echo "all good"
