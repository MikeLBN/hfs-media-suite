'use strict';
// not signed in: the suite's own sign-in page (HFS's login, works with any theme), which comes back here afterwards
function toLogin(ctx) { ctx.status = 302; ctx.redirect('/~/media-suite/login?return=' + encodeURIComponent(ctx.path)); ctx.stop(); return true; }
/*
 * HFS Media Suite — films, series and music for HFS 3.
 *
 *   /media    films and series: catalog, artwork, stills; played on a Windows PC through the Windows helper,
 *             or in the Android app   (endpoints /~/media-suite/…)
 *   /listen   music: albums from tags and folders, covers, played in the browser or on this PC through the helper
 *             (/~/media-suite/music/…)
 *
 * One settings page; ffmpeg and automatic rescans are shared by both libraries.
 * Libraries are kept in the plugin's storage folder (music in storage/music).
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const os = require('node:os');

// a disk path on this computer -> the Windows share that holds it (the deepest one): { share, path } with path inside the share
function shareFor(source, shares) {
  const norm = p => String(p || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  const file = norm(source);
  let best = null;
  for (const s of shares || []) {
    const root = norm(s.path);
    if (!root || !s.name || /[\\/:*?"<>|]/.test(s.name)) continue;
    if (!file.startsWith(root + '\\')) continue;
    if (!best || root.length > best.root.length) best = { root, share: s.name };
  }
  if (!best) return null;
  const rest = String(source).replace(/\//g, '\\').slice(best.root.length + 1);
  return rest ? { share: best.share, path: rest } : null;
}
exports.shareFor = shareFor;

exports.description = 'HFS Media Suite: movies and series (/media) and music (/listen) libraries, with a Windows helper for MPC-HC and an Android app';
exports.version = 1;
exports.apiRequired = 11.6;
exports.frontend_js = ['menu.js']; // HFS's own file pages: buttons to the media pages in the menu bar

exports.config = {
  menuLinks: { type: "boolean", label: "Buttons in HFS's menu bar", defaultValue: true, frontend: true, helperText: "Adds \"Movies & series\" and \"Music\" to the menu bar of HFS's file pages" },
  editors: { type: "select", label: "Who can edit the library", defaultValue: "admins", options: { "HFS admins only": "admins", "Every signed-in account": "all" }, helperText: "Editing details and covers, hiding titles, rescanning from the pages" },
  sharedTitle: { type: "show_html", html: "<h3 style=\"margin:22px 0 2px;font-weight:400;font-size:1.05em;opacity:.85\">Tools — used by both libraries</h3>" },
  ffmpegPath: { type: "real_path", label: "ffmpeg executable", helperText: "ffmpeg.exe or its folder; ffprobe must sit next to it. Makes video stills and covers, and reads music tags.", showIf: values => values.stills !== 'off' },
  ffmpegTest: { type: "show_html", showIf: values => values.stills !== 'off', html: "<div style=\"display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:8px 0\"><button type=\"button\" style=\"background:#435464;color:#fff;border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:10px 16px;font:inherit;cursor:pointer\" onclick=\"(async b=>{const t=b.nextElementSibling;b.disabled=true;t.textContent='Testing… (save settings first if you changed the path)';try{const r=await fetch('/~/media-suite/ffmpeg-check',{method:'POST',credentials:'same-origin',headers:{'x-hfs-anti-csrf':'1'}});const j=await r.json();if(!r.ok)throw Error(j.error||'HTTP '+r.status);t.textContent=(j.ok?'✓ ':'✕ ')+j.ffmpeg+(j.test?' — '+j.test:'')+' · '+j.stills+' stills, '+j.posters+' posters cached'+(j.queue?' · '+j.queue+' queued':'');}catch(e){t.textContent='Failed: '+e.message}finally{b.disabled=false}})(this)\">Test ffmpeg</button><span aria-live=\"polite\" style=\"font-size:.85em;opacity:.8\">Checks ffmpeg and makes one still</span></div>" },
  autoRescan: { type: "select", label: "Automatic rescan", defaultValue: "off", options: { "Off (only the button below)": "off", "Every 3 hours": "3", "Every 6 hours": "6", "Every 12 hours": "12", "Once a day, at a set time": "daily" }, helperText: "Rescans both libraries; picks up new, moved and deleted files" },
  autoRescanTime: { type: "string", label: "Daily rescan time", defaultValue: "04:00", helperText: "24-hour time on the HFS computer, e.g. 04:00", showIf: values => values.autoRescan === 'daily' },
  videoTitle: { type: "show_html", html: "<h3 style=\"margin:22px 0 2px;font-weight:400;font-size:1.05em;opacity:.85\">Movies and series</h3>" },
  mediaPagePath: { type: "string", label: "Page address", defaultValue: "/media", frontend: true, helperText: "Where the media page opens. The plugin serves it itself; no HFS folder is needed for it." },
  roots: { type: "string", multiline: true, label: "Video folders (HFS paths)", defaultValue: "/Movies/\n/Series/", helperText: "One or more HFS virtual folders, one per line" },
  stills: { type: "select", label: "Stills and image cache (ffmpeg)", defaultValue: "on", options: { "On: stills from your videos + small cached posters": "on", Off: "off" }, helperText: "Grabs one frame per movie/series (and episodes when opened) and stores posters as small WebP files. Runs one job at a time in the background." },
  rescanControl: { type: "show_html", html: "<div style=\"display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:8px 0\"><button type=\"button\" style=\"background:#435464;color:#fff;border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:10px 16px;font:inherit;cursor:pointer\" onclick=\"(async b=>{const t=b.nextElementSibling;b.disabled=true;t.textContent='Starting scan…';try{const r=await fetch('/~/media-suite/scan',{method:'POST',credentials:'same-origin',headers:{'x-hfs-anti-csrf':'1'}});const j=await r.json();if(!r.ok)throw Error(j.error||'HTTP '+r.status);t.textContent=j.scanning?'Scan started — see HFS plugin logs':'Scan requested';}catch(e){t.textContent='Failed: '+e.message}finally{b.disabled=false}})(this)\">Rescan library</button><span aria-live=\"polite\" style=\"font-size:.85em;opacity:.7\">Progress and errors appear in HFS plugin logs</span></div>" },
  musicTitle: { type: "show_html", html: "<h3 style=\"margin:22px 0 2px;font-weight:400;font-size:1.05em;opacity:.85\">Music</h3>" },
  listenPath: { type: "string", label: "Page address", defaultValue: "/listen", frontend: true, helperText: "Where the music page opens, e.g. /listen. The plugin serves it itself. Don't use the address of an HFS folder (like /music)." },
  musicRoots: { type: "string", multiline: true, label: "Music folders (HFS paths)", defaultValue: "/music/", helperText: "One or more HFS virtual folders, one per line" },
  musicOnlineCovers: { type: "select", label: "Covers from the internet", defaultValue: "on", options: { "On: MusicBrainz / Cover Art Archive when an album has no cover": "on", "Off: only covers in your folders and files": "off" } },
  musicRescanControl: { type: "show_html", html: "<div style=\"display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:8px 0\"><button type=\"button\" style=\"background:#435464;color:#fff;border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:10px 16px;font:inherit;cursor:pointer\" onclick=\"(async b=>{const t=b.nextElementSibling;b.disabled=true;t.textContent='Starting scan…';try{const r=await fetch('/~/media-suite/music/scan',{method:'POST',credentials:'same-origin',headers:{'x-hfs-anti-csrf':'1'}});const j=await r.json();if(!r.ok)throw Error(j.error||'HTTP '+r.status);t.textContent='Scan started — progress in the HFS plugin log';}catch(e){t.textContent='Failed: '+e.message}finally{b.disabled=false}})(this)\">Rescan music</button><span aria-live=\"polite\" style=\"font-size:.85em;opacity:.7\">Progress and errors appear in the HFS plugin log</span></div>" },
};

// the page opened through the Media Suite helper on a Windows PC (its address on the home network): "this pc" means that PC.
// The helper says so, with the PC's name, in this header; a made-up header only makes the page look for a helper that isn't there.
const viaPcName = ctx => String(ctx.get('x-media-suite-pc') || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40);
function markPage(ctx, html) {
  const name = viaPcName(ctx);
  if (!name) return html;
  return html.replace(/<html(\s|>)/i, `<html class="via-pc" data-pc-name="${name}"$1`);
}

// who may edit the library from the pages: HFS admins (the account or one of its groups), or every signed-in account
function canEditLibrary(api, ctx) {
  const user = api.getCurrentUsername(ctx);
  if (!user || !api.getAccount(user)) return false;
  if (api.getConfig('editors') === 'all') return true;
  const admin = (name, seen) => { const a = api.getAccount(name); if (!a || seen.has(name)) return false; seen.add(name); return !!a.admin || (a.belongs || []).some(g => admin(g, seen)); };
  return admin(user, new Set());
}

// the suite's sign-in page, for anyone (the pages send people here when they aren't signed in)
function serveLogin(ctx) {
  if (ctx.path !== '/~/media-suite/login' || (ctx.method !== 'GET' && ctx.method !== 'HEAD')) return false;
  ctx.status = 200; ctx.type = 'text/html; charset=utf-8'; ctx.set('cache-control', 'no-cache');
  ctx.body = fs.createReadStream(path.join(__dirname, 'public', 'login', 'index.html')); ctx.stop();
  return true;
}

// the music library's setting names → the names on this settings page
const MUSIC_KEYS = { roots: 'musicRoots', onlineCovers: 'musicOnlineCovers', pagePath: 'listenPath' };

exports.init = api => {
  const log = m => api.log('HFS Media Suite: ' + m);

  // each library reads its settings under its own short names
  const mediaApi = Object.create(api);
  Object.defineProperty(mediaApi, 'getConfig', { value: k => api.getConfig(k === 'pagePath' ? 'mediaPagePath' : k) });
  const musicApi = Object.create(api);
  Object.defineProperty(musicApi, 'getConfig', { value: k => api.getConfig(MUSIC_KEYS[k] || k) });
  Object.defineProperty(musicApi, 'storageDir', { value: path.join(api.storageDir, 'music') });

  const video = startVideo(mediaApi);
  const audio = startMusic(musicApi);
  return {
    // the two libraries answer different addresses, so asking both in turn is safe
    async middleware(ctx) {
      if (serveLogin(ctx)) return;
      await video.middleware?.(ctx);
      if (ctx.isStopped) return; // films and series answered (HFS sets this when ctx.stop() was called)
      await audio.middleware?.(ctx);
    },
    unload() { try { video.unload?.(); } finally { audio.unload?.(); } },
  };
};

/* =====================================================================================
 * films and series
 * ===================================================================================== */
const startVideo = (() => {
/* =====================================================================================
 * Library rules
 * ===================================================================================== */

const VIDEO = /\.(mp4|mkv|avi|mov|m4v|webm|wmv|mpg|mpeg|ts)$/i;
const POSTER_FILE = /^(poster|folder|cover|front)\.(jpe?g|png|webp)$/i;

// Catalog invariant: only video files belong in the Movies / Series library.
// Keep this guard at scanning, migration, API and UI boundaries to prevent regression.
const EXCLUDED_CATEGORY = /(?:^|\/)(?:music|audio|pictures?|photos?|images?)(?:\/|$)/i;

// Bonus material is not library content: featurettes, deleted scenes, trailers, interviews…
// (folder names follow the common Plex/Jellyfin conventions; "Specials" stays — it is season 0).
const EXTRA_DIR = /^(?:featurettes?|extras?|bonus(?:[ ._-]+(?:features?|material))?|behind[ ._-]+the[ ._-]+scenes|deleted[ ._-]+scenes|interviews?|trailers?|samples?|making[ ._-]+of)$/i;
const EXTRA_FILE = /^(?:sample|trailer|collection[ ._-]+preroll|preroll|menu[ ._-]+art\b.*|deleted[ ._-]+scenes?(?:[ ._-]+\d+)?)$|[ ._-](?:sample|trailer)$|-(?:trailer|sample|featurette|behindthescenes|deleted|interview|scene|short)$/i;

const MAX_FOLDERS = 50000;
const MAX_FILES = 200000;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const decodeText = s => { try { return decodeURIComponent(String(s || '')); } catch { return String(s || ''); } };
const stemOf = name => decodeText(name).split(/[?#]/)[0].replace(/\.[^.\/]+$/, '');

function isExtra(name, dir = '') {
  const segments = decodeText(dir).split('/').filter(Boolean);
  if (segments.some(s => EXTRA_DIR.test(s.trim()))) return true;
  return EXTRA_FILE.test(stemOf(name).trim());
}
const isLibraryVideo = (name, dir = '') =>
  VIDEO.test(decodeText(name).split(/[?#]/)[0]) && !EXCLUDED_CATEGORY.test(decodeText(dir)) && !isExtra(name, dir);

const normalRoot = p => '/' + String(p).trim().replace(/^\/+|\/+$/g, '') + '/';
const safePath = p => typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !p.includes('\\') && !p.includes('\0')
  && !p.includes('?') && !p.includes('#')
  && !p.split('/').some(s => { try { const d = decodeURIComponent(s); return d === '.' || d === '..' || d.includes('/'); } catch { return true; } });
const add = (dir, name) => dir + encodeURIComponent(name.replace(/\/$/, '')) + (name.endsWith('/') ? '/' : '');
const isFolderEntry = e => Boolean(e.isFolder || e.is_folder || e.type === 'folder' || e.type === 'dir' || e.d === true || e.n?.endsWith('/'));

/* =====================================================================================
 * Series identity (unchanged from v15: series IDs and their artwork stay stable)
 * ===================================================================================== */

const seasonDir = s => /^(?:season[ ._-]*0*\d{1,3}|s0*\d{1,3}|specials?)$/i.test(s);
const genericDir = s => /^(?:series|shows?|tv|television|movies?|media|video|videos|downloads?|library|complete|episodes?)$/i.test(s);
const cleanName = s => decodeText(s).replace(/\.(?:mkv|mp4|avi|mov|m4v|webm|wmv|mpg|mpeg|ts)$/i, '').replace(/[._]+/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ')
  .replace(/\b(?:19\d{2}|20\d{2})\b(?=\s*(?:2160p|1080p|720p|480p|WEB|BluRay|DVDRip|$))/ig, ' ')
  .replace(/\b(?:2160p|1080p|720p|480p|WEB[ -]?DL|WEBRip|BluRay|BDRip|REMUX|HDRip|DVDRip|HDTV|DSNP|AMZN|NF|HMAX|FLUX|HEVC|H\.?265|H\.?264|x265|x264|DDP(?:5\.?1)?|Atmos|DOVI|DV|HDR10?|EAC3|AAC)\b.*$/i, ' ')
  .replace(/\s+/g, ' ').replace(/^[\s-]+|[\s-]+$/g, '').trim();
const stableLabel = s => cleanName(s).replace(/\b(?:19\d{2}|20\d{2})$/, '').trim();
// "/Series/Narcos S01/" or "Narcos Season 02" is a season, not a separate series.
const stripSeasonSuffix = s => String(s || '').replace(/(?:[\s._-]+|\s*\(\s*)(?:season[\s._-]*0*\d{1,3}|s0*\d{1,3})(?:\s*\))?\s*$/i, '').replace(/\s*\(\s*$/, '').trim();
const showLabel = s => stripSeasonSuffix(stableLabel(s));
const idTitle = s => stableLabel(s).normalize('NFKD').toLowerCase().replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
const withoutSeason = s => {
  let t = decodeText(s).replace(/\.(?:mkv|mp4|avi|mov|m4v|webm|wmv|mpg|mpeg|ts)$/i, '');
  t = t.replace(/(?:[\s._-]+|\s*\(\s*)(?:season[\s._-]*0*\d{1,3}|s0*\d{1,3})(?:\s*\))?\s*$/i, '');
  return showLabel(t).replace(/\s*\(\s*$/, '').trim();
};

function episodeParts(name, uri) {
  const n = decodeText(name).replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ');
  const dir = decodeText(uri).split('/').filter(Boolean);
  const m = n.match(/(?:^|\W)S(\d{1,3})\s*[- ._]*E(\d{1,3})(?:\s*[- ._]*E?\d{1,3})?/i) || n.match(/(?:^|\W)(\d{1,2})\s*x\s*(\d{1,3})(?:\W|$)/i);
  if (m) return { season: Number(m[1]), episode: Number(m[2]), marker: m.index || 0 };
  const seasonName = [...dir].reverse().find(s => seasonDir(s) || /\b(?:season|s)\s*0*\d{1,3}\s*$/i.test(s));
  const sm = seasonName?.match(/(?:season|s)\s*0*(\d{1,3})/i);
  const season = sm ? Number(sm[1]) : /^special/i.test(seasonName || '') ? 0 : null;
  if (season !== null) {
    const ep = n.match(/^(?:episode|ep)[\s._-]*0*(\d{1,3})(?:\W|$)/i) || n.match(/^(\d{1,3})(?:\W|$)/)
      || n.match(/(?:^|[ ._-])(?:episode|ep)[ ._-]*0*(\d{1,3})(?:\W|$)/i) || n.match(/(?:^|[ ._-])0*(\d{1,3})[ ._-]+(?:-|[A-Za-z])/i);
    if (ep) return { season, episode: Number(ep[1]), marker: 0 };
  }
  return null;
}

// A Movies directory wins over all filename guesses; Series/TV directories mark series.
function categoryOf(parts) {
  const normalized = s => String(s || '').toLowerCase().replace(/[._-]+/g, ' ').trim();
  const movie = parts.findIndex(s => /^(movies?|films?|cinema)$/i.test(normalized(s)));
  if (movie !== -1) return { kind: 'movie', index: movie };
  const tv = parts.findIndex(s => /^(series|tv|tv shows?|shows?|television)$/i.test(normalized(s)));
  return tv !== -1 ? { kind: 'series', index: tv } : { kind: null, index: -1 };
}

/* =====================================================================================
 * Movie titles (v16): year-aware, so "2012 (2009)" and "1917" keep their names
 * ===================================================================================== */

const THIS_YEAR = new Date().getFullYear();
const YEAR = /(?<![\dA-Za-z])(19\d{2}|20\d{2})(?![\dA-Za-z])/g; // not inside "EDGE2020"
const plausibleYear = y => Number(y) >= 1900 && Number(y) <= THIS_YEAR + 1;
// Release/encoding tags: everything from the first one on is noise.
const RELEASE_TAG = /(?:^|[\s-])(?:\d{3,4}p|2160|1080|720|576|480|4k\s?uhd|uhd|web[\s-]?dl|web[\s-]?rip|webrip|blu[\s-]?ray|bdrip|brrip|bdremux|remux|hdrip|dvdrip|dvdscr|hdtv|pdtv|hdcam|x26[45]|h\s?26[45]|hevc|avc|xvid|divx|10\s?bit|8\s?bit|dts(?:[\s-]?hd)?|truehd|ddp?\s?\d(?:\s\d)?|dd\+|e?ac3|aac\d?|atmos|hdr(?:10\+?)?|dovi|tigole|qxr|yify|yts|rarbg)(?=[\s-]|$)/i;
// Edition and release words that trail a title ("American Gangster Unrated"). Only stripped from the
// end, so real titles that contain them ("Uncut Gems", "Internal Affairs") are untouched.
const EDITION_TAIL = /\s+(?:unrated(?:\s(?:cut|version|edition))?|uncut|uncensored|extended(?:\s(?:cut|edition|version))?|director'?s\s(?:cut|edition)|theatrical(?:\s(?:cut|version))?|final\scut|ultimate\s(?:cut|edition)|special\sedition|collector'?s\sedition|\d+(?:th)?\sanniversary(?:\sedition)?|anniversary\sedition|criterion(?:\scollection)?|remastered|restored|repack|proper|rerip|internal|limited|imax(?:\sedition|\senhanced)?|open\smatte|v\d|multi|dual(?:\saudio)?|subbed|dubbed|pl|plsub|lektor|dubbing|napisy|eng|ita|ger|fre|spa|mkv|mp4|avi)$/i;

function tidy(s) {
  return s.replace(/[._]+/g, ' ')
    .replace(/\[[^\]]*\]|\{[^}]*\}|\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function cleanTitle(raw) {
  let t = tidy(raw);
  const tag = t.match(RELEASE_TAG);
  if (tag && tag.index > 0) t = t.slice(0, tag.index);
  t = t.replace(/-[A-Za-z0-9]+$/, m => (/\d/.test(m) && m.length < 10 ? '' : m)); // "-n0m1" release group
  t = t.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 4 && EDITION_TAIL.test(' ' + t); i++) {
    const shorter = (' ' + t).replace(EDITION_TAIL, '').trim();
    if (!shorter) break; // the word is the title itself ("Dual", "Proper")
    t = shorter;
  }
  return t.replace(/\s+/g, ' ').replace(/^[\s\-–,:+]+|[\s\-–,:+]+$/g, '').trim();
}
/** "2001 - A Space Odyssey (1968) V2 (2160p …)" → { title: "2001 - A Space Odyssey", year: "1968" } */
function parseMovieName(text) {
  const stem = stemOf(text);
  // 1) a year in brackets is authoritative: "Title (2009)"
  const bracketed = [...stem.matchAll(/[([{]\s*(19\d{2}|20\d{2})\s*[)\]}]/g)].filter(m => plausibleYear(m[1]));
  if (bracketed.length) {
    const m = bracketed[0];
    const title = cleanTitle(stem.slice(0, m.index));
    if (title) return { title, year: m[1] };
  }
  // 2) otherwise the last bare year that has a title before it: "Blade.Runner.2049.2017.1080p"
  const flat = stem.replace(/[._]+/g, ' ');
  const bare = [...flat.matchAll(YEAR)].filter(m => plausibleYear(m[1]) && m.index > 0 && cleanTitle(flat.slice(0, m.index)));
  if (bare.length) {
    const m = bare[bare.length - 1];
    return { title: cleanTitle(flat.slice(0, m.index)), year: m[1] };
  }
  // 3) no year at all: "Final.Destination.2.1080p.BluRay"
  return { title: cleanTitle(stem) || tidy(stem), year: '' };
}
// Scene-style scrambled names ("sonido-dh-1080p", "tl-ti", "chrono-bobbyz1080rp") carry no usable title.
const scrambled = stem => /^[a-z0-9]+(?:[-_][a-z0-9]+)+(?:\.\d{3,4}p?)?$/.test(stem.trim());
/** File name first; the movie's own dated folder ("Movies/Heat (1995)/heat.mkv") fills in what the file lacks. */
function movieIdentity(name, dir) {
  const fromFile = parseMovieName(name);
  if (fromFile.year) return fromFile;
  const parts = decodeText(dir).split('/').filter(Boolean);
  const own = parts[parts.length - 1];
  if (!own || categoryOf([own]).kind || genericDir(own)) return fromFile;
  const fromDir = parseMovieName(own + '.dir');
  if (!fromDir.year || !fromDir.title) return fromFile;
  const fileId = idTitle(fromFile.title), dirId = idTitle(fromDir.title);
  // Same film (file title is the folder title, or part of it), or a scrambled file name: trust the folder.
  if ((fileId && dirId.includes(fileId)) || scrambled(stemOf(name))) return fromDir;
  return fromFile; // e.g. "Kung Fu Panda 4.mkv" inside "Kung Fu Panda (2008)" stays itself
}

function inferIdentity(name, uri, roots) {
  const parts = decodeText(uri).split('/').filter(Boolean);
  const category = categoryOf(parts);
  const ep = episodeParts(name, uri);
  // Explicit directory classification is authoritative; an episode is never silently a movie.
  const kind = category.kind === 'movie' ? 'movie' : category.kind === 'series' ? 'series' : ep ? 'series' : 'movie';
  const stem = decodeText(name).replace(/\.[^.]+$/, '');
  if (kind === 'movie') {
    const m = movieIdentity(name, uri);
    return { kind, title: m.title || name, year: m.year, season: null, episode: null, seriesId: null };
  }
  // Series: only look at folders below the Series/TV folder (or below the configured root).
  const decodedDir = decodeText(uri).toLowerCase();
  const rootMatches = (roots || []).map(decodeText).filter(r => decodedDir.startsWith(r.toLowerCase().replace(/\/+$/, '') + '/'));
  const longestRoot = rootMatches.sort((a, b) => b.length - a.length)[0];
  const rootDepth = longestRoot ? longestRoot.split('/').filter(Boolean).length : 0;
  const below = parts.slice(category.index >= 0 ? category.index + 1 : rootDepth);
  const showFolder = below.find(s => !seasonDir(s) && !genericDir(s) && withoutSeason(s)) || '';
  const folderLabel = withoutSeason(showFolder);
  const marker = stem.match(/(?:^|[\s._-])s\d{1,3}[\s._-]*e\d{1,3}|(?:^|[\s._-])\d{1,2}\s*x\s*\d{1,3}/i);
  const prefix = marker ? stem.slice(0, marker.index) : stem.replace(/(?:^|\W)(?:episode|ep)[\s._-]*\d{1,3}.*$/i, '');
  let label = folderLabel || withoutSeason(prefix) || withoutSeason(parts[rootDepth] || '') || stableLabel(stem);
  label = label || stableLabel(stem) || name;
  const year = (showFolder.match(/\b(19\d{2}|20\d{2})\b/) || [])[1] || '';
  return { kind, title: label, year, season: ep?.season ?? null, episode: ep?.episode ?? null, seriesId: 'series:' + idTitle(withoutSeason(label)) };
}

const lookupKey = x => x.kind + '|' + (x.seriesId || idTitle(x.label)) + '|' + (x.kind === 'series' ? '' : (x.year || ''));
const artworkType = x => (x.kind === 'series' ? 'series' : 'movie');

/* =====================================================================================
 * Artwork matching (Cinemeta, no API key)
 * ===================================================================================== */

const norm = s => String(s || '').normalize('NFKD').toLowerCase().replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ').replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');
const firstYear = s => Number(String(s || '').match(/\d{4}/)?.[0] || 0);

function chooseResult(x, list) {
  const target = norm(x.label);
  const year = Number(x.year) || 0;
  const candidates = list.filter(z => z && z.id && z.name);
  const yearOk = z => !year || !firstYear(z.releaseInfo) || Math.abs(firstYear(z.releaseInfo) - year) <= 1; // release dates differ by region
  const nameOk = z => { const n = norm(z.name); return !target || n === target || n.includes(target) || target.includes(n); };
  const rank = z => (norm(z.name) === target ? 10 : 0) + (norm(z.name).includes(target) ? 3 : 0)
    + (year && firstYear(z.releaseInfo) === year ? 6 : 0) + (year && yearOk(z) ? 2 : 0);
  return candidates.filter(z => yearOk(z) && nameOk(z)).sort((a, b) => rank(b) - rank(a))[0] || null;
}
/** Alternative search phrasings, most specific first. */
function searchTerms(label) {
  const base = String(label || '').trim();
  const terms = [base, base.replace(/\s&\s/g, ' and '), base.replace(/\sand\s/gi, ' & '), base.split(/\s[-–:]\s|:\s/)[0]];
  return [...new Set(terms.map(t => t.trim()).filter(t => t.length > 1))];
}

const RETRY_TRANSIENT = 30 * 60 * 1000;      // network/HTTP problem: try again soon
const RETRY_NOT_FOUND = 7 * 24 * 3600 * 1000; // searched fine, nothing matched
const RETRY_LEGACY = 24 * 3600 * 1000;        // failures recorded by v15 (cause unknown)
function lookupDue(entry, now = Date.now()) {
  if (!entry) return true;
  if (entry.ok || entry.reason === 'ignored') return false;
  const wait = entry.transient ? RETRY_TRANSIENT : entry.reason === 'not_found' ? RETRY_NOT_FOUND : RETRY_LEGACY;
  return now - (entry.checked || 0) > wait;
}

/* =====================================================================================
 * Plugin
 * ===================================================================================== */


return api => {
  const database = path.join(api.storageDir, 'library.json');
  let db = { version: 1, items: {}, metadata: {}, roots: [], scannedAt: 0 };
  try {
    const saved = JSON.parse(fs.readFileSync(database, 'utf8'));
    if (saved && saved.version === 1 && saved.items && saved.metadata) db = saved;
  } catch {}

  let stopped = false;
  let scanning = false, enriching = false, scanProgress = '', lastError = '';

  /* ---------- persistence: atomic, coalesced (12 MB file; avoid rewriting it constantly) ---------- */
  let persistTimer = null;
  function writeNow() {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    try {
      fs.mkdirSync(api.storageDir, { recursive: true });
      const tmp = database + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db), 'utf8');
      fs.renameSync(tmp, database);
    } catch (e) { api.log('HFS Media Suite: cache write failed: ' + e.message); }
  }
  function persist() {
    if (persistTimer || stopped) return;
    const busy = scanning || enriching;
    persistTimer = setTimeout(writeNow, busy ? 30000 : 2000);
  }

  /* ---------- catalog maintenance (no filesystem scan) ---------- */
  const configuredRoots = () => [...new Set(String(api.getConfig('roots') || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    .map(normalRoot).filter(p => safePath(p) && !EXCLUDED_CATEGORY.test(decodeText(p))))];

  // Re-derive identities for cached items with the current rules; carry valid artwork over to new keys.
  function repairCatalog() {
    const roots = [...(db.roots || []), ...configuredRoots()];
    let changed = 0, dropped = 0;
    for (const [file, item] of Object.entries(db.items)) {
      const dir = item.dir || file.slice(0, file.lastIndexOf('/') + 1);
      if (!isLibraryVideo(item.name || file, dir)) { delete db.items[file]; dropped++; continue; }
      const previous = db.metadata[lookupKey(item)];
      const oldKind = item.kind;
      const id = inferIdentity(item.name || '', dir, roots);
      for (const [key, value] of Object.entries({ kind: id.kind, label: id.title, year: id.year, seriesId: id.seriesId, season: id.season, episode: id.episode })) {
        if (item[key] !== value) { item[key] = value; changed++; }
      }
      const key = lookupKey(item);
      if (oldKind === id.kind && previous?.ok && !db.metadata[key]
        && (!previous.data?.title || idTitle(withoutSeason(previous.data.title)) === idTitle(withoutSeason(id.title)) || norm(previous.data.title) === norm(id.title))) {
        db.metadata[key] = previous;
      }
    }
    if (changed || dropped) api.log(`HFS Media Suite: updated ${changed} cached fields, removed ${dropped} extras/non-library files (no filesystem scan)`);
    return changed + dropped;
  }
  // Drop artwork records no indexed title refers to any more (left behind by older naming rules).
  function pruneMetadata() {
    const used = new Set(Object.values(db.items).map(lookupKey));
    let removed = 0;
    for (const key of Object.keys(db.metadata)) if (!used.has(key)) { delete db.metadata[key]; removed++; }
    if (removed) api.log(`HFS Media Suite: removed ${removed} unused artwork records`);
    return removed;
  }
  if (repairCatalog() + pruneMetadata()) writeNow();

  /* ---------- HFS virtual file system (in-process; respects aliases and disk sources) ---------- */
  function vfsApi() {
    let vfs;
    try { vfs = api.require('./vfs'); } catch (e) { throw Error('HFS internal VFS API unavailable (HFS update?): ' + e.message); }
    if (!vfs || typeof vfs.urlToNode !== 'function' || typeof vfs.walkNode !== 'function' || typeof vfs.nodeIsFolder !== 'function')
      throw Error('This HFS version does not expose the VFS functions HFS Media Suite needs (urlToNode/walkNode/nodeIsFolder)');
    return vfs;
  }
  async function readFolder(uri) {
    const vfs = vfsApi();
    const node = await vfs.urlToNode(uri);
    if (!node) throw Error('HFS folder not found: ' + uri);
    if (!vfs.nodeIsFolder(node)) throw Error('Not an HFS folder: ' + uri);
    const entries = [];
    for await (const child of vfs.walkNode(node, { depth: 0 })) {
      const name = vfs.getNodeName(child);
      if (!name || name === '.' || name === '..' || name === '*' || /[\\/?*<>|"]/.test(name)) continue;
      const isFolder = !!vfs.nodeIsFolder(child);
      let stats;
      try { stats = child.stats ? await child.stats : (child.source ? await fs.promises.stat(child.source) : null); } catch {}
      entries.push({ n: name + (isFolder ? '/' : ''), isFolder, s: isFolder ? undefined : stats?.size, m: stats?.mtime?.toISOString() });
    }
    return entries;
  }

  /* ---------- FFprobe sidecars written by media-suite-info (read only, never run ffprobe) ---------- */
  async function existingTechnical(file) {
    const item = db.items[file];
    if (!item) return null;
    let vfs; try { vfs = vfsApi(); } catch { return item.meta || null; }
    let node; try { node = await vfs.urlToNode(file); } catch { return item.meta || null; }
    const source = typeof node?.source === 'string' ? node.source : null;
    if (!source || !path.isAbsolute(source)) return item.meta || null;
    try {
      const [info, data] = await Promise.all([fs.promises.stat(source), fs.promises.readFile(source + '.ffprobe.json', 'utf8')]);
      if (!info.isFile()) return item.meta || null;
      const meta = JSON.parse(data);
      if (meta.schema !== 2 || !['video', 'music', 'picture'].includes(meta.type) || meta.source?.size !== info.size || meta.source?.modified_ms !== Math.trunc(info.mtimeMs)) return item.meta || null;
      if (JSON.stringify(item.meta) !== JSON.stringify(meta)) { item.meta = meta; persist(); }
      return meta;
    } catch { return item.meta || null; }
  }
  // Cached sidecar data is current when it describes a file of the size the last scan saw.
  const cachedMetaFresh = item => item.meta && item.meta.source && item.meta.source.size === item.size && (item.size || 0) > 0;

  /* ---------- artwork ---------- */
  async function cinemeta(url) {
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) { const e = Error('Cinemeta HTTP ' + r.status); e.transient = true; throw e; }
    return r.json();
  }
  // People, for filtering by director/actor/writer. Always arrays (empty when Cinemeta has none).
  const names = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map(n => String(n || '').trim()).filter(Boolean);
  const credits = m => ({ director: names(m.director).slice(0, 10), cast: names(m.cast).slice(0, 20), writer: names(m.writer).slice(0, 10) });

  /* Full cast from Wikidata (free, no key), looked up by the IMDb ID Cinemeta gives us. Cinemeta's
     top-billed stars stay in `cast`; everyone else goes to `castMore` (shown behind "see more"). */
  const WIKIDATA = 'https://query.wikidata.org/sparql';
  const WIKIDATA_UA = 'HFS-Media-Suite/1.0 (+https://github.com/MikeLBN/hfs-media-suite)'; // Wikidata asks clients to identify themselves
  async function wikidataCast(imdbId) {
    if (!/^tt\d{5,10}$/.test(String(imdbId || ''))) return [];
    const query = `SELECT ?actor ?actorLabel ?ord WHERE {
      ?item wdt:P345 "${imdbId}" .
      ?item p:P161 ?st . ?st ps:P161 ?actor .
      OPTIONAL { ?st pq:P1545 ?ord . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
    } LIMIT 200`;
    const r = await fetch(`${WIKIDATA}?format=json&query=${encodeURIComponent(query)}`, {
      headers: { accept: 'application/sparql-results+json', 'user-agent': WIKIDATA_UA }, signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) { const e = Error('Wikidata HTTP ' + r.status); e.transient = true; throw e; }
    const rows = (await r.json())?.results?.bindings || [];
    const seen = new Map();
    rows.forEach((b, i) => {
      const name = String(b.actorLabel?.value || '').trim();
      if (!name || /^Q\d+$/.test(name)) return; // no readable label
      const ord = Number(b.ord?.value);
      const rank = Number.isFinite(ord) && ord > 0 ? ord : 1000 + i; // billing order where Wikidata has it
      const key = b.actor?.value || name;
      if (!seen.has(key) || seen.get(key).rank > rank) seen.set(key, { name, rank });
    });
    return [...seen.values()].sort((a, b) => a.rank - b.rank).map(x => x.name);
  }
  const needsFullCast = entry => entry?.ok && /^tt\d+$/.test(entry.data?.imdbId || '') && !Array.isArray(entry.data.castMore)
    && Date.now() - (entry.castChecked || 0) > RETRY_TRANSIENT;
  async function addFullCast(entry) {
    try {
      const all = await wikidataCast(entry.data.imdbId);
      const main = new Set((entry.data.cast || []).map(n => n.toLowerCase()));
      entry.data.castMore = all.filter(n => !main.has(n.toLowerCase())).slice(0, 40);
      delete entry.castChecked;
      persist();
      return true;
    } catch { entry.castChecked = Date.now(); return false; }
  }

  // Titles matched before v18 have artwork but no people: fetch their details once, in the background.
  const needsCredits = entry => entry?.ok && entry.data?.imdbId && !Array.isArray(entry.data.cast)
    && Date.now() - (entry.creditsChecked || 0) > RETRY_TRANSIENT;
  async function addCredits(key, entry) {
    const type = key.startsWith('series|') ? 'series' : 'movie';
    try {
      const detail = await cinemeta(`https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(entry.data.imdbId)}.json`);
      Object.assign(entry.data, credits(detail.meta || {}));
      delete entry.creditsChecked;
      persist();
      return true;
    } catch { entry.creditsChecked = Date.now(); return false; }
  }

  const recordFrom = (m, hit, x) => ({
    title: m.name || x.label, year: String(m.releaseInfo || m.year || '').match(/\d{4}/)?.[0] || x.year || '',
    poster: m.poster || hit.poster || null, backdrop: m.background || m.backdrop || null, overview: m.description || '',
    rating: m.imdbRating || '', genres: Array.isArray(m.genres) ? m.genres : [], runtime: m.runtime || '', provider: 'Cinemeta', imdbId: m.id || hit.id,
    ...credits(m),
  });
  async function metadataFor(x) {
    const key = lookupKey(x), current = db.metadata[key];
    if (current && !lookupDue(current)) return current.ok ? current.data : null;
    try {
      let hit = null;
      for (const term of searchTerms(x.label)) {
        const j = await cinemeta(`https://v3-cinemeta.strem.io/catalog/${artworkType(x)}/top/search=${encodeURIComponent(term)}.json`);
        hit = chooseResult(x, j.metas || []);
        if (hit) break;
        await sleep(150);
      }
      const byHand = () => db.metadata[key]?.manual || db.metadata[key]?.reason === 'ignored'; // set while we were asking: yours wins
      if (!hit) { if (byHand()) return db.metadata[key].data || null; db.metadata[key] = { checked: Date.now(), ok: false, reason: 'not_found' }; persist(); return null; }
      let m = hit;
      try { const detail = await cinemeta(`https://v3-cinemeta.strem.io/meta/${artworkType(x)}/${encodeURIComponent(hit.id)}.json`); m = detail.meta || hit; } catch {}
      const result = recordFrom(m, hit, x);
      if (byHand()) return db.metadata[key].data || null;
      db.metadata[key] = { checked: Date.now(), ok: true, data: result };
      persist();
      return result;
    } catch (e) {
      // Network trouble is not "no match": remember briefly, then try again.
      if (db.metadata[key]?.manual || db.metadata[key]?.reason === 'ignored') return db.metadata[key].data || null;
      db.metadata[key] = { checked: Date.now(), ok: false, transient: true, reason: String(e.message || e).slice(0, 120) };
      persist();
      return null;
    }
  }
  /** Look up every indexed title that has no artwork yet (or is due a retry). Resumes after restarts. */
  let enrichAgain = false; // asked for while a pass was running (e.g. several titles matched by hand): run once more after it
  async function enrichMissing(trigger) {
    if (stopped) return;
    if (enriching) { enrichAgain = true; return; }
    const unique = new Map();
    for (const item of Object.values(db.items)) {
      if (!['movie', 'series'].includes(item.kind) || !isLibraryVideo(item.name || item.file, item.dir || item.file)) continue;
      const k = lookupKey(item);
      if (!unique.has(k) && lookupDue(db.metadata[k])) unique.set(k, item);
    }
    const creditKeys = [...new Set(Object.values(db.items).map(lookupKey))].filter(k => needsCredits(db.metadata[k]));
    const castKeys = () => [...new Set(Object.values(db.items).map(lookupKey))].filter(k => needsFullCast(db.metadata[k]));
    if (!unique.size && !creditKeys.length && !castKeys().length) return;
    enriching = true;
    api.log(`HFS Media Suite: looking up artwork for ${unique.size} titles (${trigger})`);
    let done = 0, found = 0, transient = 0;
    try {
      for (const item of unique.values()) {
        if (stopped) break;
        if (await metadataFor(item)) found++;
        else if (db.metadata[lookupKey(item)]?.transient) transient++;
        done++;
        if (scanning) scanProgress = `Metadata ${done}/${unique.size}`;
        if (done % 50 === 0) api.log(`HFS Media Suite: artwork ${done}/${unique.size} (${found} found)`);
        // Back off if Cinemeta is unreachable rather than burning through the whole list.
        if (transient >= 10 && found === 0) { api.log('HFS Media Suite: Cinemeta unreachable; will retry later'); break; }
        await sleep(250);
      }
      if (creditKeys.length && !stopped) {
        api.log(`HFS Media Suite: adding directors/cast for ${creditKeys.length} titles`);
        let added = 0, failedInRow = 0;
        for (const key of creditKeys) {
          if (stopped) break;
          if (await addCredits(key, db.metadata[key])) { added++; failedInRow = 0; } else if (++failedInRow >= 10) { api.log('HFS Media Suite: Cinemeta unreachable; credits will be retried later'); break; }
          if (added && added % 100 === 0) api.log(`HFS Media Suite: credits ${added}/${creditKeys.length}`);
          await sleep(250);
        }
        api.log(`HFS Media Suite: credits added for ${added}/${creditKeys.length} titles`);
      }
      const castList = castKeys();
      if (castList.length && !stopped) {
        api.log(`HFS Media Suite: fetching full casts from Wikidata for ${castList.length} titles`);
        let done = 0, failedInRow = 0;
        for (const key of castList) {
          if (stopped) break;
          if (await addFullCast(db.metadata[key])) { done++; failedInRow = 0; } else if (++failedInRow >= 10) { api.log('HFS Media Suite: Wikidata unreachable; full casts will be retried later'); break; }
          if (done && done % 200 === 0) api.log(`HFS Media Suite: full casts ${done}/${castList.length}`);
          await sleep(1100); // Wikidata's query service asks for gentle use
        }
        api.log(`HFS Media Suite: full casts added for ${done}/${castList.length} titles`);
      }
    } finally {
      enriching = false;
      if (enrichAgain && !stopped) { enrichAgain = false; setTimeout(() => enrichMissing('queued').catch(() => {}), 2000); }
      api.log(`HFS Media Suite: artwork pass finished — ${found} found, ${done - found - transient} not found, ${transient} to retry`);
      if (!stopped) writeNow();
    }
  }
  const startupLookup = setTimeout(() => enrichMissing('startup').catch(e => api.log('HFS Media Suite: artwork error: ' + e.message)), 20000);
  const retryLookup = setInterval(() => { if (!scanning) enrichMissing('scheduled retry').catch(() => {}); }, RETRY_TRANSIENT);

  // Episode titles/thumbnails for an already-matched series; cached after the first request.
  async function cachedEpisodesFor(item) {
    if (item.kind !== 'series') return [];
    const entry = db.metadata[lookupKey(item)];
    if (!entry?.ok || !entry.data?.imdbId) return [];
    if (Array.isArray(entry.data.episodes)) return entry.data.episodes;
    const response = await fetch('https://v3-cinemeta.strem.io/meta/series/' + encodeURIComponent(entry.data.imdbId) + '.json', { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw Error('Episode metadata unavailable (' + response.status + ')'); // transient: not cached
    const videos = (await response.json()).meta?.videos;
    if (!Array.isArray(videos)) throw Error('Episode metadata not available for this title');
    const episodes = videos.filter(e => Number.isInteger(Number(e.season)) && Number.isInteger(Number(e.episode ?? e.number)))
      .map(e => ({
        season: Number(e.season), episode: Number(e.episode ?? e.number), title: String(e.title || e.name || ''), overview: String(e.overview || e.description || ''),
        released: e.released || e.firstAired || '', thumbnail: e.thumbnail || '', runtime: e.runtime || '', cast: Array.isArray(e.cast) ? e.cast : [],
        directors: Array.isArray(e.directors) ? e.directors : Array.isArray(e.director) ? e.director : [],
      }))
      .filter(e => e.season >= 0 && e.episode > 0).sort((a, b) => a.season - b.season || a.episode - b.episode);
    entry.data.episodes = episodes;
    persist();
    return episodes;
  }

  /* ---------- library scan ---------- */
  async function runScan() {
    if (scanning) { api.log('HFS Media Suite: scan already running'); return; }
    scanning = true; scanProgress = 'Starting'; lastError = '';
    const rootPaths = configuredRoots(), prior = db.items, next = {};
    const queue = [...rootPaths], visited = new Set(), failedDirs = [];
    let folders = 0, files = 0;
    const started = Date.now();
    api.log('HFS Media Suite: scan started; roots: ' + rootPaths.join(', '));
    try {
      while (queue.length && folders < MAX_FOLDERS && files < MAX_FILES && !stopped) {
        const dir = queue.shift();
        if (!safePath(dir) || EXCLUDED_CATEGORY.test(decodeText(dir)) || visited.has(dir)) continue;
        if (isExtra('', dir)) continue; // don't descend into Featurettes/, Trailers/, …
        visited.add(dir);
        folders++;
        scanProgress = `${folders} folders · ${files} media files`;
        let list;
        try { list = await readFolder(dir); }
        catch (e) { failedDirs.push(dir); lastError = e.message; continue; }
        const posterFile = list.find(e => !isFolderEntry(e) && POSTER_FILE.test(e.n || ''));
        for (const e of list) {
          if (typeof e.n !== 'string' || !e.n || e.n.startsWith('.') || /\.ffprobe\.json$/i.test(e.n)) continue;
          if (isFolderEntry(e)) { if (e.n !== '*/' && e.n !== '*' && !/[?*<>|"]/.test(e.n)) queue.push(add(dir, e.n)); continue; }
          if (!isLibraryVideo(e.n, dir)) continue;
          const file = add(dir, e.n), id = inferIdentity(e.n, dir, rootPaths);
          next[file] = {
            file, name: e.n, dir, kind: id.kind, label: id.title, year: id.year, seriesId: id.seriesId, season: id.season, episode: id.episode,
            size: Number(e.s) || 0, modified: e.m || '', added: prior[file]?.added || e.c || e.m || '', poster: posterFile ? add(dir, posterFile.n) : null, meta: prior[file]?.meta || e.msMedia || null,
            probe: prior[file]?.probe || null, // quality: kept while the file is unchanged (checked against size and date)
          };
          files++;
        }
        if (folders % 35 === 0) { api.log(`HFS Media Suite: scanning — ${folders} folders, ${files} files, ${failedDirs.length} failed`); await sleep(0); }
      }
      if (stopped) throw Error('HFS is shutting down; existing library kept');
      if (failedDirs.length && failedDirs.length === folders) throw Error('All HFS folders failed to list; existing library kept. Last error: ' + lastError);
      // Keep previously indexed files from folders we couldn't read, and from anything a size limit cut off.
      const truncated = queue.length > 0;
      for (const [file, item] of Object.entries(prior)) {
        const dir = item.dir || file.slice(0, file.lastIndexOf('/') + 1);
        if (next[file]) continue;
        if (failedDirs.some(d => file.startsWith(d)) || (truncated && !visited.has(dir))) next[file] = item;
      }
      if (truncated) { lastError = `Library larger than scan limits (${MAX_FOLDERS} folders / ${MAX_FILES} files); unscanned folders kept from the previous scan`; api.log('HFS Media Suite: ' + lastError); }
      db.items = next; db.roots = rootPaths; db.scannedAt = Date.now();
      pruneMetadata();
      writeNow();
      api.log(`HFS Media Suite: file inventory complete; ${folders} folders, ${files} media files, ${failedDirs.length} inaccessible; ${Math.round((Date.now() - started) / 1000)}s`);
      await enrichMissing('after scan');
      pruneImages();
      setTimeout(() => backfillImages().catch(() => {}), 5000);
      setTimeout(() => probeLibrary('after scan').catch(() => {}), 2000);
    } catch (e) {
      lastError = e.message;
      api.log('HFS Media Suite: scan FAILED: ' + e.message);
    } finally {
      scanning = false;
      scanProgress = lastError ? 'Scan finished with errors' : 'Ready';
      if (!stopped) writeNow();
      api.log(`HFS Media Suite: scan finished; ${Object.keys(db.items).length} cached files, ${failedDirs.length} inaccessible folders, ${Math.round((Date.now() - started) / 1000)}s${lastError ? '; last error: ' + lastError : ''}`);
    }
  }

  /* ---------- stills & image cache (ffmpeg) ---------- */
  const imageDir = path.join(api.storageDir, 'images');
  const STILL_DIR = path.join(imageDir, 'stills'), ART_DIR = path.join(imageDir, 'art');
  const hash = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 24);
  // frame 0 is the card image (30% in); the others rotate while a card is hovered
  const FRAMES = [0.3, 0.12, 0.45, 0.6, 0.78];
  const stillId = (item, n = 0) => hash(`still|${item.file}|${item.size}|${item.modified}${n ? '|' + n : ''}`);
  const artId = url => hash('art|' + url);
  const stillsOn = () => String(api.getConfig('stills') || 'on') !== 'off';
  // What exists on disk (id -> file extension), kept in memory so the catalog never touches the disk per item.
  const haveStill = new Map(), haveArt = new Map();
  for (const [dir, map] of [[STILL_DIR, haveStill], [ART_DIR, haveArt]]) {
    try { for (const f of fs.readdirSync(dir)) { const m = f.match(/^([0-9a-f]{24})\.(webp|jpg)$/); if (m) map.set(m[1], m[2]); } } catch {}
  }
  const imageFile = (dir, map, id) => path.join(dir, `${id}.${map.get(id)}`);

  /* ---------- a title's details and cover, changed by hand on the media page (one entry per title key) ----------
     Kept by the plugin; the video files and the Cinemeta match are left alone. */
  const COVER_DIR = path.join(imageDir, 'covers');
  db.titleEdits = db.titleEdits && typeof db.titleEdits === 'object' ? db.titleEdits : {};
  const titleEdit = key => db.titleEdits[key] || null;
  const coverFileOf = key => { const c = titleEdit(key)?.cover; return c?.file && /^[0-9a-f]{24}\.(webp|jpg|png)$/.test(c.file) ? path.join(COVER_DIR, c.file) : null; };
  function dropTitleCover(key) {
    const id = hash('cover|' + key);
    for (const ext of ['webp', 'jpg', 'png']) try { fs.rmSync(path.join(COVER_DIR, `${id}.${ext}`), { force: true }); } catch {}
  }
  async function saveTitleCover(key, buf) {
    const id = hash('cover|' + key);
    const ext = buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : buf.slice(0, 4).toString('hex') === '89504e47' ? 'png' : 'webp';
    fs.mkdirSync(COVER_DIR, { recursive: true });
    dropTitleCover(key);
    let file = `${id}.${ext}`;
    // a poster-sized copy when ffmpeg is there (cards load many posters); otherwise the picture as it came
    if ((await ensureFfmpeg().catch(() => ({ ok: false }))).ok) {
      const tmpIn = path.join(COVER_DIR, `${id}.src`), out = `${id}.${outExt()}`, tmp = path.join(COVER_DIR, `${id}.tmp.${outExt()}`);
      fs.writeFileSync(tmpIn, buf);
      try { await runFfmpeg(['-i', tmpIn, '-vf', `scale='min(${POSTER_W * 1.5},iw)':-2:flags=lanczos`, '-frames:v', '1', ...encodeArgs(85), '-y', tmp], 30000); fs.renameSync(tmp, path.join(COVER_DIR, out)); file = out; }
      catch { try { fs.rmSync(tmp, { force: true }); } catch {} fs.writeFileSync(path.join(COVER_DIR, file), buf); }
      finally { try { fs.unlinkSync(tmpIn); } catch {} }
    } else fs.writeFileSync(path.join(COVER_DIR, file), buf);
    return file;
  }
  // the artwork the page gets for a title: the match, with the hand-made changes on top
  function artworkFor(key, x, data) {
    const e = titleEdit(key);
    if (!data && !e) return null;
    const { episodes, ...rest } = data || { title: '', year: '', genres: [], overview: '' };
    rest.cached = { poster: !!(data?.poster && haveArt.has(artId(data.poster))), backdrop: !!(data?.backdrop && haveArt.has(artId(data.backdrop))) };
    rest.matched = !!data;
    if (e) {
      if (e.title) rest.title = e.title;
      if (e.year) rest.year = String(e.year);
      if (e.genres?.length) rest.genres = e.genres;
      if (e.overview) rest.overview = e.overview;
      if (coverFileOf(key)) { rest.cached.poster = true; rest.customCover = e.cover.at || 1; }
      rest.edited = !!(e.title || e.year || e.genres?.length || e.overview);
      if (e.hidden) rest.hidden = true;
    }
    if (!rest.title) rest.title = x.label || '';
    return rest;
  }

  /* ffmpeg: where it is and what it can do. Problems with ffmpeg itself never count against a video. */
  function ffmpegCandidate() {
    let p = String(api.getConfig('ffmpegPath') || '').trim().replace(/^"|"$/g, '');
    if (!p) return 'ffmpeg';
    try { if (fs.statSync(p).isDirectory()) p = path.join(p, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'); } catch {}
    // the media-info plugin is set up with ffprobe; ffmpeg sits right next to it
    if (/ffprobe(\.exe)?$/i.test(p)) p = p.replace(/ffprobe(\.exe)?$/i, (_, ext) => 'ffmpeg' + (ext || ''));
    return p;
  }
  let ff = { checked: false, ok: false, bin: null, error: 'not checked yet', version: '', webp: false, tonemap: false };
  function exec(bin, args, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      let out = '', err = '';
      const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(Error('ffmpeg did not respond')); }, timeoutMs);
      child.stdout.on('data', d => { if (out.length < 400000) out += d; });
      child.stderr.on('data', d => { if (err.length < 4000) err += d; });
      child.once('error', e => { clearTimeout(timer); reject(Error(e.code === 'ENOENT' ? `ffmpeg not found at "${bin}" — set "ffmpeg executable" in the plugin settings (the ffmpeg.exe file or its folder)` : e.message)); });
      child.once('close', code => { clearTimeout(timer); code === 0 ? resolve(out) : reject(Error(err.trim().split(/\r?\n/).slice(-3).join(' ') || 'ffmpeg exit ' + code)); });
    });
  }
  async function checkFfmpeg() {
    const bin = ffmpegCandidate();
    try {
      const version = (await exec(bin, ['-hide_banner', '-version'])).split(/\r?\n/)[0].replace(/^ffmpeg version\s*/i, '').split(' ')[0];
      const encoders = await exec(bin, ['-hide_banner', '-encoders']);
      const filters = await exec(bin, ['-hide_banner', '-filters']);
      ff = { checked: true, ok: true, bin, error: '', version, webp: /\blibwebp\b/.test(encoders), tonemap: /\bzscale\b/.test(filters) && /\btonemap\b/.test(filters) };
      api.log(`HFS Media Suite: ffmpeg ${version} ready (${ff.webp ? 'WebP' : 'JPEG'} images${ff.tonemap ? ', HDR tone mapping' : ', no HDR tone mapping'})`);
    } catch (e) {
      ff = { checked: true, ok: false, bin, error: e.message, version: '', webp: false, tonemap: false };
      api.log('HFS Media Suite: stills paused — ' + e.message);
    }
    return ff;
  }
  let ffChecking = null;
  async function ensureFfmpeg() {
    if (ff.checked && ff.bin === ffmpegCandidate() && (ff.ok || Date.now() - (ff.at || 0) < 60000)) return ff;
    if (!ffChecking) ffChecking = checkFfmpeg().finally(() => { ff.at = Date.now(); ffChecking = null; });
    return ffChecking;
  }
  const encodeArgs = quality => ff.webp ? ['-c:v', 'libwebp', '-quality', String(quality)] : ['-c:v', 'mjpeg', '-q:v', '4'];
  const outExt = () => (ff.webp ? 'webp' : 'jpg');

  // Per-file failures (unreadable/corrupt video, dead image link) are retried weekly. Saved as { v: 2, items: { id: [time, reason] } };
  // the v19 list is discarded because it could hold "failures" that were really a missing ffmpeg.
  const failedFile = path.join(imageDir, 'failed.json');
  let failed = {};
  try { const f = JSON.parse(fs.readFileSync(failedFile, 'utf8')); if (f?.v === 2 && f.items) failed = f.items; } catch {}
  const RETRY_FAILED = 7 * 24 * 3600 * 1000;
  const recentlyFailed = id => Date.now() - (failed[id]?.[0] || 0) < RETRY_FAILED;
  let failLogBudget = 5, failSaveTimer = null;
  const saveFailed = () => { try { fs.mkdirSync(imageDir, { recursive: true }); fs.writeFileSync(failedFile, JSON.stringify({ v: 2, items: failed })); } catch {} };
  function markFailed(id, why, what) {
    failed[id] = [Date.now(), String(why || '').slice(0, 200)];
    if (!failSaveTimer) failSaveTimer = setTimeout(() => { failSaveTimer = null; saveFailed(); }, 5000);
    if (failLogBudget-- > 0) api.log(`HFS Media Suite: no image for ${what}: ${String(why || '').slice(0, 200)}`);
  }

  function runFfmpeg(args, timeoutMs = 60000) {
    return exec(ff.bin, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], timeoutMs);
  }
  class EnvironmentError extends Error {}
  async function sourceOf(file) {
    let vfs; try { vfs = vfsApi(); } catch (e) { throw new EnvironmentError(e.message); }
    const node = await vfs.urlToNode(file);
    const source = typeof node?.source === 'string' ? node.source : null;
    if (!source || !path.isAbsolute(source)) throw Error('HFS gives no disk path for this file');
    if (!fs.existsSync(source)) throw Error('file not found on disk: ' + source);
    return source;
  }
  const exists = f => { try { return fs.statSync(f).size > 200; } catch { return false; } };
  // HDR (PQ/HLG) frames are tone-mapped so stills don't come out gray and washed out.
  const TONEMAP = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
  async function makeStill(item, n = 0) {
    const id = stillId(item, n), ext = outExt();
    const out = path.join(STILL_DIR, `${id}.${ext}`), tmp = path.join(STILL_DIR, `${id}.tmp.${ext}`);
    const source = await sourceOf(item.file);
    const meta = item.meta || await existingTechnical(item.file); // duration + HDR from the ffprobe sidecar
    const duration = Number(meta?.duration_seconds) || (probeFresh(item) && item.probe.dur) || 0; // the sidecar's, or our own reading
    // frame 0 ~30% in: past intros and cold opens, before the credits; the hover frames spread from 12% to 78%.
    // Unknown duration: a few minutes in (start if shorter).
    const at = FRAMES[n] ?? FRAMES[0];
    let seek = duration > 60 ? Math.max(10, Math.min(duration * at, duration - 30)) : duration > 4 ? duration * Math.min(at * 1.6, .9) : duration ? 0 : 300 + n * 240;
    const hdr = Boolean(meta?.video?.hdr || (probeFresh(item) && item.probe.hdr?.length)) && ff.tonemap;
    // pick the most representative of ~1s of frames (avoids black/blurry ones); shrink before tone mapping
    const base = 'thumbnail=24,scale=640:-2:flags=bicubic';
    const attempt = vf => runFfmpeg(['-ss', seek.toFixed(1), '-i', source, '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', vf, '-frames:v', '1', ...encodeArgs(72), '-y', tmp]);
    const grab = async () => {
      try { await attempt(hdr ? `${base},${TONEMAP}` : `${base},format=yuv420p`); }
      catch (e) { if (!hdr) throw e; await attempt(`${base},format=yuv420p`); }
    };
    fs.mkdirSync(STILL_DIR, { recursive: true });
    await grab();
    if (!exists(tmp) && seek > 0) { seek = 0; await grab(); } // seeked past the end of a short file
    if (!exists(tmp)) { try { fs.unlinkSync(tmp); } catch {} throw Error('no video frame could be decoded'); }
    for (const e of ['webp', 'jpg']) if (e !== ext) try { fs.unlinkSync(path.join(STILL_DIR, `${id}.${e}`)); } catch {}
    fs.renameSync(tmp, out);
    haveStill.set(id, ext);
  }
  async function cacheArt(url, width) {
    const id = artId(url), ext = outExt();
    const out = path.join(ART_DIR, `${id}.${ext}`), tmpIn = path.join(ART_DIR, `${id}.src`), tmp = path.join(ART_DIR, `${id}.tmp.${ext}`);
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw Error('image download HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 15e6) throw Error('image too large');
    fs.mkdirSync(ART_DIR, { recursive: true });
    fs.writeFileSync(tmpIn, buf);
    try { await runFfmpeg(['-i', tmpIn, '-vf', `scale='min(${width},iw)':-2:flags=lanczos`, '-frames:v', '1', ...encodeArgs(80), '-y', tmp], 30000); }
    finally { try { fs.unlinkSync(tmpIn); } catch {} }
    fs.renameSync(tmp, out);
    haveArt.set(id, ext);
  }

  // One ffmpeg job at a time: requests from the page (priority 1) jump ahead of background work (priority 0).
  const queue = new Map(); // id -> { priority, run, what, promise, resolve, reject }
  let working = false;
  function enqueue(id, priority, what, run) {
    const existing = queue.get(id);
    if (existing) { existing.priority = Math.max(existing.priority, priority); return existing.promise; }
    let resolve, reject;
    const promise = new Promise((a, b) => { resolve = a; reject = b; });
    promise.catch(() => {});
    queue.set(id, { priority, run, what, promise, resolve, reject });
    if (!working) work();
    return promise;
  }
  async function work() {
    working = true;
    try {
      while (queue.size && !stopped) {
        const [id, job] = [...queue].sort((a, b) => b[1].priority - a[1].priority)[0];
        try {
          if (!(await ensureFfmpeg()).ok) throw new EnvironmentError(ff.error);
          await job.run();
          job.resolve(true);
        } catch (e) {
          if (e instanceof EnvironmentError) {
            // ffmpeg missing/broken: drop everything queued, blame no file, try again once settings change
            for (const j of queue.values()) j.reject(e);
            queue.clear();
            break;
          }
          markFailed(id, e.message, job.what);
          job.reject(e);
        }
        queue.delete(id);
        await sleep(job.priority ? 50 : 400); // background work leaves the disks and CPU breathing room
      }
    } finally { working = false; }
  }
  const stillJob = (item, priority, n = 0) => {
    const id = stillId(item, n);
    if (haveStill.has(id)) return Promise.resolve(true);
    if (recentlyFailed(id)) return Promise.reject(Error(failed[id][1] || 'failed recently'));
    return enqueue(id, priority, decodeText(item.file), () => makeStill(item, n));
  };
  const artJob = (url, width, priority) => {
    const id = artId(url);
    if (haveArt.has(id)) return Promise.resolve(true);
    if (recentlyFailed(id)) return Promise.reject(Error('failed recently'));
    return enqueue(id, priority, url, () => cacheArt(url, width));
  };

  const POSTER_W = 400, BACKDROP_W = 1280;
  const isEpisodeOrder = (a, b) => (a.season ?? 999) - (b.season ?? 999) || (a.episode ?? 999) - (b.episode ?? 999) || String(a.name).localeCompare(String(b.name));
  /** The file whose frame represents a title: the movie itself, or a series' first episode. */
  function representatives() {
    const reps = new Map();
    for (const item of Object.values(db.items)) {
      if (!isLibraryVideo(item.name || item.file, item.dir || item.file)) continue;
      const key = item.kind === 'series' ? item.seriesId : item.file;
      const cur = reps.get(key);
      if (!cur || (item.kind === 'series' && isEpisodeOrder(item, cur) < 0)) reps.set(key, item);
    }
    return [...reps.values()];
  }
  let backfilling = false, backfillState = '';
  async function backfillImages() {
    if (backfilling || stopped || !stillsOn() || scanning) return;
    if (!(await ensureFfmpeg()).ok) { backfillState = ff.error; return; }
    backfilling = true;
    let arts = 0, stills = 0, misses = 0;
    failLogBudget = 5;
    try {
      // 1) posters/backdrops: small, fast, network only
      const keys = new Set(Object.values(db.items).map(lookupKey));
      for (const key of keys) {
        const d = db.metadata[key]?.ok && db.metadata[key].data;
        if (!d || stopped || scanning || !stillsOn() || !ff.ok) continue;
        for (const [url, w] of [[d.poster, POSTER_W], [d.backdrop, BACKDROP_W]]) {
          if (!url || haveArt.has(artId(url)) || recentlyFailed(artId(url))) continue;
          try { await artJob(url, w, 0); arts++; } catch { misses++; }
        }
      }
      // 2) one still per movie and per series (reads one spot of each file)
      const reps = representatives().filter(i => !haveStill.has(stillId(i)) && !recentlyFailed(stillId(i)));
      if (reps.length) api.log(`HFS Media Suite: making stills for ${reps.length} titles in the background`);
      for (const item of reps) {
        if (stopped || scanning || !stillsOn() || !ff.ok) break;
        backfillState = `stills ${stills}/${reps.length}`;
        try { await stillJob(item, 0); stills++; } catch { misses++; }
        if (stills && stills % 100 === 0) api.log(`HFS Media Suite: stills ${stills}/${reps.length}`);
      }
      // 3) the hover frames, once every title has its card image
      const extra = representatives().flatMap(i => FRAMES.slice(1).map((_, k) => [i, k + 1])).filter(([i, n]) => haveStill.has(stillId(i)) && !haveStill.has(stillId(i, n)) && !recentlyFailed(stillId(i, n)));
      if (extra.length && !stopped && !scanning) api.log(`HFS Media Suite: making ${extra.length} hover frames in the background`);
      let frames = 0;
      for (const [item, n] of extra) {
        if (stopped || scanning || !stillsOn() || !ff.ok) break;
        backfillState = `hover frames ${frames}/${extra.length}`;
        try { await stillJob(item, 0, n); frames++; stills++; } catch { misses++; }
        if (frames && frames % 200 === 0) api.log(`HFS Media Suite: hover frames ${frames}/${extra.length}`);
      }
    } finally {
      backfilling = false;
      backfillState = ff.ok ? 'idle' : ff.error;
      if (arts || stills || misses) api.log(`HFS Media Suite: images — ${stills} stills and ${arts} posters/backdrops made${misses ? `, ${misses} skipped (unreadable; retried weekly)` : ''}`);
    }
  }
  // Delete images nothing refers to any more (deleted/replaced files, changed artwork).
  function pruneImages() {
    const stillsWanted = new Set(Object.values(db.items).flatMap(i => FRAMES.map((_, n) => stillId(i, n))));
    const artWanted = new Set();
    for (const m of Object.values(db.metadata)) if (m.ok) for (const u of [m.data?.poster, m.data?.backdrop]) if (u) artWanted.add(artId(u));
    let removed = 0;
    for (const [dir, map, wanted] of [[STILL_DIR, haveStill, stillsWanted], [ART_DIR, haveArt, artWanted]]) {
      for (const id of [...map.keys()]) if (!wanted.has(id)) { try { fs.unlinkSync(imageFile(dir, map, id)); } catch {} map.delete(id); removed++; }
    }
    if (removed) api.log(`HFS Media Suite: removed ${removed} unused cached images`);
  }
  /** Settings "Test ffmpeg" button: checks ffmpeg and makes (or re-makes) one real still. */
  async function ffmpegReport() {
    ff.checked = false;
    const state = await ensureFfmpeg();
    const report = { ffmpeg: state.ok ? `ffmpeg ${state.version} at ${state.bin}` : state.error, webp: state.webp, hdrToneMapping: state.tonemap, stills: haveStill.size, posters: haveArt.size, queue: queue.size, background: backfillState || 'not started yet' };
    if (!state.ok) return { ok: false, ...report };
    const sample = representatives().find(i => !haveStill.has(stillId(i))) || representatives()[0];
    if (!sample) return { ok: true, ...report, test: 'no videos indexed yet' };
    delete failed[stillId(sample)];
    haveStill.delete(stillId(sample));
    const started = Date.now();
    try { await stillJob(sample, 2); return { ok: true, ...report, stills: haveStill.size, test: `made a still of ${decodeText(sample.name)} in ${((Date.now() - started) / 1000).toFixed(1)}s` }; }
    catch (e) { return { ok: false, ...report, test: `${decodeText(sample.name)}: ${e.message}` }; }
  }
  /* ---------- quality: resolution, every HDR format (DV + HDR10 hybrids too) and the main audio track ----------
     ffprobe (next to ffmpeg) reads each video once; the result stays with the file until its size or date changes. */
  const PROBE_V = 2;
  const ffprobeBin = () => { const f = ffmpegCandidate(); return /[\\/]/.test(f) ? path.join(path.dirname(f), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe') : 'ffprobe'; };
  const probeFresh = x => x.probe && x.probe.v === PROBE_V && x.probe.size === x.size && x.probe.modified === x.modified;
  const CHANNELS = n => n >= 8 ? '7.1' : n === 7 ? '6.1' : n === 6 ? '5.1' : n === 2 ? '2.0' : n === 1 ? '1.0' : n ? n + 'ch' : '';
  function audioLabel(a) {
    const c = String(a.codec_name || '').toLowerCase(), prof = String(a.profile || '');
    const atmos = /atmos/i.test(prof) || /atmos/i.test(a.tags?.title || '');
    const name = c === 'truehd' ? 'TrueHD'
      : c === 'dts' ? (/dts:x/i.test(prof) ? 'DTS:X' : /ma\b|master/i.test(prof) ? 'DTS-HD MA' : /hra|hi(gh)? res/i.test(prof) ? 'DTS-HD HRA' : 'DTS')
      : c === 'eac3' ? 'DD+' : c === 'ac3' ? 'DD' : c === 'aac' ? 'AAC' : c === 'flac' ? 'FLAC' : c === 'opus' ? 'Opus' : c === 'mp3' ? 'MP3'
      : /^pcm/.test(c) ? 'PCM' : c.toUpperCase();
    return { label: [name, atmos && name !== 'DTS:X' ? 'Atmos' : '', CHANNELS(Number(a.channels) || 0)].filter(Boolean).join(' '), codec: name, atmos, channels: Number(a.channels) || 0 };
  }
  function readProbe(j) {
    const streams = j.streams || [];
    const v = streams.find(z => z.codec_type === 'video' && !z.disposition?.attached_pic);
    if (!v) return null;
    const hdr = [];
    const dovi = (v.side_data_list || []).find(d => /dovi/i.test(d.side_data_type || ''));
    const pq = v.color_transfer === 'smpte2084', hlg = v.color_transfer === 'arib-std-b67';
    const frame = (j.frames || []).find(f => f.media_type === 'video' || f.stream_index === v.index);
    const plus = (frame?.side_data_list || []).some(d => /2094-40|hdr10\+/i.test(d.side_data_type || ''));
    if (dovi) hdr.push('DV');
    // profile 5 has no HDR10 base layer; 7 and 8.1 carry HDR10 underneath, 8.4 carries HLG
    if (pq && !(dovi && Number(dovi.dv_profile) === 5)) hdr.push(plus ? 'HDR10+' : 'HDR10');
    if (hlg) hdr.push('HLG');
    const audios = streams.filter(z => z.codec_type === 'audio');
    const main = audios.find(z => z.disposition?.default) || audios[0];
    return { w: Number(v.width) || 0, h: Number(v.height) || 0, codec: String(v.codec_name || ''), dur: Number(j.format?.duration) || 0, hdr, audio: main ? audioLabel(main) : null };
  }
  let probing = false;
  async function probeFile(x) {
    const source = await sourceOf(x.file);
    // the video stream plus its first frame (HDR10+ metadata lives in frames), then the audio streams
    const out = await exec(ffprobeBin(), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_frames', '-read_intervals', '%+#1', '-select_streams', 'v:0', source], 30000);
    const audio = await exec(ffprobeBin(), ['-v', 'error', '-print_format', 'json', '-show_streams', '-select_streams', 'a', source], 30000);
    const j = JSON.parse(out); j.streams = [...(j.streams || []).map(z => ({ ...z, codec_type: z.codec_type || 'video' })), ...(JSON.parse(audio).streams || []).map(z => ({ ...z, codec_type: 'audio' }))];
    const q = readProbe(j);
    x.probe = { v: PROBE_V, size: x.size, modified: x.modified, ...(q || { w: 0, h: 0, hdr: [], audio: null }) };
  }
  async function probeLibrary(trigger) {
    if (probing || stopped) return;
    const todo = Object.values(db.items).filter(x => isLibraryVideo(x.name || x.file, x.dir || x.file) && !probeFresh(x) && !recentlyFailed('probe:' + x.file));
    if (!todo.length) return;
    probing = true;
    api.log(`HFS Media Suite: reading quality of ${todo.length} files (${trigger})`);
    let done = 0, failedInRow = 0;
    try {
      for (const x of todo) {
        if (stopped) break;
        while (scanning && !stopped) await sleep(5000);
        if (!db.items[x.file]) continue;
        try { await probeFile(x); done++; failedInRow = 0; }
        catch (e) {
          if (/ffmpeg not found at/.test(e.message)) { api.log(`HFS Media Suite: quality paused — ffprobe not found (${ffprobeBin()}); it should sit next to ffmpeg`); break; }
          failed['probe:' + x.file] = [Date.now(), String(e.message || '').slice(0, 200)]; // retried in a week
          if (!failSaveTimer) failSaveTimer = setTimeout(() => { failSaveTimer = null; saveFailed(); }, 5000);
          if (++failedInRow >= 25) { api.log('HFS Media Suite: quality paused after repeated failures: ' + e.message); break; }
        }
        if (done && done % 100 === 0) { persist(); api.log(`HFS Media Suite: quality ${done}/${todo.length}`); }
        await sleep(40);
      }
    } finally { probing = false; persist(); if (done) api.log(`HFS Media Suite: quality read for ${done} files`); }
  }
  const probeStart = setTimeout(() => probeLibrary('startup').catch(() => {}), 30000);
  const probeTick = setInterval(() => probeLibrary('check').catch(() => {}), 30 * 60 * 1000);

  const imagesStart = setTimeout(() => backfillImages().catch(() => {}), 90000);
  const imagesTick = setInterval(() => { if (!enriching) backfillImages().catch(() => {}); }, 15 * 60 * 1000);
  function sendImage(ctx, file) {
    ctx.status = 200;
    ctx.type = file.endsWith('.jpg') ? 'image/jpeg' : file.endsWith('.png') ? 'image/png' : 'image/webp';
    ctx.set('cache-control', 'private, max-age=604800');
    ctx.body = fs.createReadStream(file);
    ctx.stop();
  }

  /* ---------- automatic rescan (plugin setting) ---------- */
  function scheduleDue(now = new Date()) {
    const mode = String(api.getConfig('autoRescan') || 'off');
    if (mode === 'off') return false;
    const last = Number(db.scannedAt) || 0;
    if (mode === 'daily') {
      const m = String(api.getConfig('autoRescanTime') || '04:00').trim().match(/^(\d{1,2})[:.](\d{2})$/);
      if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return false;
      const target = new Date(now); target.setHours(Number(m[1]), Number(m[2]), 0, 0);
      // run once per day, at or after the set time (also catches up if HFS was off at that moment)
      return now >= target && last < target.getTime();
    }
    const hours = Number(mode);
    return hours > 0 && now.getTime() - last >= hours * 3600 * 1000;
  }
  let lastScheduleError = 0;
  const scheduler = setInterval(() => {
    if (scanning || stopped || !scheduleDue()) return;
    // a failed scan doesn't update scannedAt; don't hammer — wait an hour before trying again
    if (Date.now() - lastScheduleError < 3600 * 1000) return;
    api.log('HFS Media Suite: automatic rescan started');
    runScan().then(() => { if (lastError) lastScheduleError = Date.now(); })
      .catch(e => { lastScheduleError = Date.now(); api.log('HFS Media Suite: automatic rescan error: ' + e.message); });
  }, 60 * 1000);

  /* ---------- Windows shares on this computer (for the PC helper) ---------- */
  let sharesCache = { at: 0, list: [] };
  function windowsShares() {
    if (process.platform !== 'win32') return Promise.resolve([]);
    if (Date.now() - sharesCache.at < 10 * 60 * 1000) return Promise.resolve(sharesCache.list);
    return new Promise(resolve => {
      let out = '';
      // disk shares only (type 0): not the hidden admin ones like D$
      const ps = 'Get-CimInstance Win32_Share | Where-Object { $_.Type -eq 0 } | Select-Object Name,Path | ConvertTo-Json -Compress';
      let child;
      try { child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); }
      catch { return resolve(sharesCache.list); }
      const timer = setTimeout(() => { try { child.kill(); } catch {} }, 15000);
      child.stdout.on('data', d => { if (out.length < 200000) out += d; });
      child.on('error', () => { clearTimeout(timer); resolve(sharesCache.list); });
      child.on('close', () => {
        clearTimeout(timer);
        try {
          const j = JSON.parse(out || '[]');
          const list = (Array.isArray(j) ? j : [j]).filter(x => x && typeof x.Name === 'string' && typeof x.Path === 'string' && x.Path).map(x => ({ name: x.Name, path: x.Path }));
          sharesCache = { at: Date.now(), list };
        } catch { sharesCache = { at: Date.now(), list: sharesCache.list }; }
        resolve(sharesCache.list);
      });
    });
  }

  /* ---------- PCs playing for an account (the Media Suite helper says so every few seconds) ---------- */
  const players = new Map(); // user → Map(pc name → { ip, port, at })
  const PLAYER_TTL = 40000;
  const clientIp = ctx => { let ip = String(ctx.ip || ctx.socket?.remoteAddress || ctx.req?.socket?.remoteAddress || ''); if (ip.startsWith('::ffff:')) ip = ip.slice(7); return /^[0-9a-f.:]+$/i.test(ip) ? ip : ''; };
  async function playerCall(p, endpoint, body) {
    const host = p.ip.includes(':') ? `[${p.ip}]` : p.ip;
    const r = await fetch(`http://${host}:${p.port}${endpoint}`, {
      method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(2500),
      headers: body ? { 'content-type': 'application/json', 'x-media-suite': '1' } : {}, body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw Error('HTTP ' + r.status);
    return r.json();
  }

  /* ---------- resume positions ---------- */
  const PROGRESS = path.join(api.storageDir, 'progress.json');
  const WATCHED = 0.9;
  let progress = null, progressTimer = null;
  function progressDb() {
    if (!progress) {
      try { progress = JSON.parse(fs.readFileSync(PROGRESS, 'utf8')); } catch { progress = {}; }
      // saved before 90% counted as watched: those count now too
      for (const mine of Object.values(progress)) for (const [f, r] of Object.entries(mine || {}))
        if (r && !r.done && r.dur > 0 && r.pos >= r.dur * WATCHED) mine[f] = { done: true, at: r.at || Date.now() };
    }
    return progress;
  }
  function recordProgress(user, file, pos, dur) {
    const mine = progressDb()[user] ||= {};
    // 90% in (or the last 90 seconds) counts as watched: off "continue watching", and it starts over next time
    if (dur > 0 && (pos >= dur * WATCHED || dur - pos < 90)) mine[file] = { done: true, at: Date.now() };
    else if (pos < 30) { if (!mine[file]?.done) delete mine[file]; }
    else mine[file] = { pos: Math.round(pos), dur: Math.round(dur) || undefined, at: Date.now() };
    saveProgress();
  }
  function saveProgress() { // a few writes a minute at most, written whole and swapped in
    clearTimeout(progressTimer);
    progressTimer = setTimeout(() => {
      try { fs.mkdirSync(api.storageDir, { recursive: true }); fs.writeFileSync(PROGRESS + '.tmp', JSON.stringify(progress)); fs.renameSync(PROGRESS + '.tmp', PROGRESS); }
      catch (e) { api.log('HFS Media Suite: could not save resume positions: ' + e.message); }
    }, 2000);
  }

  /* ---------- HTTP API ---------- */
  function send(ctx, code, data) { ctx.status = code; ctx.type = 'application/json'; ctx.set('cache-control', 'no-store'); ctx.body = data; ctx.stop(); }
  async function readBody(ctx) {
    let s = '';
    for await (const b of ctx.req) { s += b.toString(); if (s.length > 12000) throw Error('Request too large'); }
    return JSON.parse(s || '{}');
  }
  const queryParam = (ctx, name) => new URL(ctx.url || ctx.req?.url || '', 'http://localhost').searchParams.get(name);
  const canRead = ctx => { const user = api.getCurrentUsername(ctx); return !!(user && api.getAccount(user)); };
  const isAdmin = ctx => canEditLibrary(api, ctx); // the "Who can edit the library" setting
  const indexedVideo = file => file && safePath(file) && db.items[file] && isLibraryVideo(db.items[file].name || file, db.items[file].dir || file);

  // the page itself (public/media), so no HFS folder is needed for it
  const PAGE_FILES = { '': ['index.html', 'text/html; charset=utf-8'], 'media.css': ['media.css', 'text/css; charset=utf-8'], 'media.js': ['media.js', 'text/javascript; charset=utf-8'] };
  // the status page, at <media page>/status
  const STATUS_FILES = { status: ['index.html', 'text/html; charset=utf-8'], 'status/': ['index.html', 'text/html; charset=utf-8'], 'status.css': ['status.css', 'text/css; charset=utf-8'], 'status.js': ['status.js', 'text/javascript; charset=utf-8'] };
  const pageBase = () => { const p = '/' + String(api.getConfig('pagePath') || '/media').trim().replace(/^\/+|\/+$/g, ''); return /^\/[a-z0-9._~-]+$/i.test(p) ? p : '/media'; };
  function servePage(ctx) {
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return false;
    const base = pageBase();
    if (ctx.path === base) { ctx.status = 302; ctx.redirect(base + '/'); ctx.stop(); return true; }
    if (!ctx.path.startsWith(base + '/')) return false;
    const rest = ctx.path.slice(base.length + 1);
    const entry = PAGE_FILES[rest] || STATUS_FILES[rest];
    if (!entry) return false;
    const file = path.join(__dirname, 'public', PAGE_FILES[rest] ? 'media' : 'status', entry[0]);
    if (!fs.existsSync(file)) return false;
    if (entry[0] === 'index.html' && !canRead(ctx)) return toLogin(ctx);
    ctx.status = 200; ctx.type = entry[1]; ctx.set('cache-control', 'no-cache');
    const marked = entry[0] === 'index.html' && PAGE_FILES[rest] && viaPcName(ctx);
    ctx.body = marked ? markPage(ctx, fs.readFileSync(file, 'utf8')) : fs.createReadStream(file); ctx.stop();
    return true;
  }

  async function route(ctx) {
    if (servePage(ctx)) return;
    if (!ctx.path.startsWith('/~/media-suite/') || ctx.path.startsWith('/~/media-suite/music/')) return;
    const command = ctx.path.slice('/~/media-suite/'.length);
    if (!['GET', 'POST'].includes(ctx.method)) return send(ctx, 405, { error: 'Unsupported method' });
    if (!canRead(ctx)) return send(ctx, 403, { error: 'HFS login required' });
    // the Media Suite helper asks this before it plays for a page opened through it: is this browser signed in?
    if (command === 'whoami' && ctx.method === 'GET') return send(ctx, 200, { user: api.getCurrentUsername(ctx) });
    // shared by the pages: the "open a link" pill (links open in MPC-HC on this PC, through the helper), the keyboard helper
    // and the ☰ menu (sign-in, the other library)
    if (['remote.js', 'remote.css', 'keys.js', 'account.js', 'helper-update.js'].includes(command) && ctx.method === 'GET') {
      const file = path.join(__dirname, 'public', 'remote', command);
      let st; try { st = fs.statSync(file); } catch { return send(ctx, 404, { error: 'missing' }); }
      const etag = `"${st.size}-${Math.round(st.mtimeMs)}"`;
      ctx.set('etag', etag); ctx.set('cache-control', 'no-cache');
      if (ctx.get('if-none-match') === etag) { ctx.status = 304; ctx.stop(); return; }
      ctx.type = command.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8';
      ctx.body = fs.createReadStream(file); ctx.stop(); return;
    }
    // which helper this plugin build carries (the media pages offer it when the PC's is older)
    if (command === 'helper-version' && ctx.method === 'GET') {
      let version = ''; try { version = fs.readFileSync(path.join(__dirname, 'public', 'pc', 'version.txt'), 'utf8').trim(); } catch {}
      return send(ctx, 200, { version: /^\d+\.\d+\.\d+$/.test(version) ? version : null });
    }
    // the Windows helper for "this pc", packed into the plugin by the build
    if (command === 'MediaSuiteHelper.exe' && ctx.method === 'GET') {
      const file = path.join(__dirname, 'public', 'pc', 'MediaSuiteHelper.exe');
      let st; try { st = fs.statSync(file); } catch { return send(ctx, 404, { error: 'The helper isn\'t part of this plugin build' }); }
      ctx.status = 200; ctx.type = 'application/vnd.microsoft.portable-executable';
      ctx.set('content-disposition', 'attachment; filename="MediaSuiteHelper.exe"'); ctx.set('cache-control', 'no-cache');
      ctx.length = st.size; ctx.body = fs.createReadStream(file); ctx.stop(); return;
    }
    if (ctx.method === 'POST') {
      if (ctx.get('x-hfs-anti-csrf') !== '1') return send(ctx, 403, { error: 'CSRF header missing' });
      const origin = ctx.get('origin');
      if (origin) { try { if (new URL(origin).host !== ctx.host) return send(ctx, 403, { error: 'Origin mismatch' }); } catch { return send(ctx, 403, { error: 'Origin mismatch' }); } }
    }

    if (command === 'catalog' && ctx.method === 'GET') {
      // Artwork is sent once per title in `artworks` (a series' episodes share one entry); each item names its key.
      const artworks = {};
      const items = Object.values(db.items).filter(x => isLibraryVideo(x.name || x.file, x.dir || x.file)).map(x => {
        const key = lookupKey(x), matched = db.metadata[key]?.ok ? db.metadata[key].data : null;
        if (!(key in artworks)) artworks[key] = artworkFor(key, x, matched);
        const data = artworks[key];
        // Technical details load per title (technical endpoint); the list only needs the duration.
        const { meta, probe, ...rest } = x;
        const seconds = Number(meta?.duration_seconds);
        const v = meta?.video;
        return { ...rest, duration: meta?.duration_seconds != null && Number.isFinite(seconds) ? seconds : null,
          // the card's quality badges: our own reading when there is one, else the sidecar's
          video: probeFresh(x) && probe.w ? { w: probe.w, h: probe.h, vc: probe.codec || '', hdr: probe.hdr, audio: probe.audio?.label || '', atmos: !!probe.audio?.atmos, ac: probe.audio?.codec || '' }
            : v?.width ? { w: Number(v.width), h: Number(v.height) || 0, hdr: v.hdr ? [/dolby|dovi/i.test(v.hdr) ? 'DV' : /hlg/i.test(v.hdr) ? 'HLG' : 'HDR10'] : [] } : null,
          artworkKey: data ? key : null, titleKey: key, hidden: !!data?.hidden, still: haveStill.has(stillId(x)) };
      });
      for (const k of Object.keys(artworks)) if (!artworks[k]) delete artworks[k];
      return send(ctx, 200, { items, artworks, admin: isAdmin(ctx), stills: stillsOn(), frames: FRAMES.length, roots: db.roots.length ? db.roots : configuredRoots(), scannedAt: db.scannedAt, scanning, progress: scanProgress, error: lastError });
    }
    // Durations come from the cached sidecar data; only stale/missing entries touch the disk.
    if (command === 'durations' && ctx.method === 'GET') {
      const durations = {}, slow = [];
      for (const [file, item] of Object.entries(db.items)) {
        if (!isLibraryVideo(item.name || file, item.dir || file)) continue;
        if (cachedMetaFresh(item)) {
          const seconds = Number(item.meta.duration_seconds);
          if (item.meta.duration_seconds != null && Number.isFinite(seconds) && seconds >= 0) durations[file] = seconds;
        } else slow.push(file);
      }
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(12, slow.length) }, async () => {
        while (next < slow.length) {
          const file = slow[next++];
          const meta = await existingTechnical(file);
          const seconds = Number(meta?.duration_seconds);
          if (meta?.duration_seconds != null && Number.isFinite(seconds) && seconds >= 0) durations[file] = seconds;
        }
      }));
      return send(ctx, 200, { durations, thresholdSeconds: 900 });
    }
    if (command === 'episodes' && ctx.method === 'GET') {
      const file = queryParam(ctx, 'file');
      if (!indexedVideo(file)) return send(ctx, 404, { error: 'File not indexed' });
      const item = db.items[file];
      if (item.kind !== 'series') return send(ctx, 400, { error: 'Not a series' });
      try { return send(ctx, 200, { episodes: await cachedEpisodesFor(item) }); }
      catch (e) { return send(ctx, 200, { episodes: [], warning: e.message }); }
    }
    // A frame from the video (cached WebP). Made on request when missing — e.g. episode rows.
    if (command === 'still' && ctx.method === 'GET') {
      const file = queryParam(ctx, 'file');
      if (!indexedVideo(file)) return send(ctx, 404, { error: 'File is not indexed' });
      const n = Math.max(0, Math.min(FRAMES.length - 1, Number(queryParam(ctx, 'n')) || 0)); // hover frames: 1…
      const item = db.items[file], id = stillId(item, n);
      if (!haveStill.has(id)) {
        if (!stillsOn()) return send(ctx, 404, { error: 'Stills are turned off' });
        try { await Promise.race([stillJob(item, 1, n), sleep(30000).then(() => { throw Error('still busy'); })]); }
        catch (e) { return send(ctx, 404, { error: 'No still: ' + e.message }); }
      }
      return sendImage(ctx, imageFile(STILL_DIR, haveStill, id));
    }
    // Cached, resized poster/backdrop for a matched title.
    if (command === 'art' && ctx.method === 'GET') {
      const key = queryParam(ctx, 'key'), type = queryParam(ctx, 'type');
      if (type === 'poster' && coverFileOf(key) && fs.existsSync(coverFileOf(key))) return sendImage(ctx, coverFileOf(key));
      const url = (type === 'poster' || type === 'backdrop') && db.metadata[key]?.ok ? db.metadata[key].data?.[type] : null;
      if (!url) return send(ctx, 404, { error: 'No such artwork' });
      if (haveArt.has(artId(url))) return sendImage(ctx, imageFile(ART_DIR, haveArt, artId(url)));
      if (stillsOn()) artJob(url, type === 'poster' ? POSTER_W : BACKDROP_W, 1).catch(() => {});
      ctx.status = 302; ctx.redirect(url); ctx.stop(); return;
    }
    if (command === 'status' && ctx.method === 'GET')
      return send(ctx, 200, { scanning, progress: scanProgress, scannedAt: db.scannedAt, error: lastError, count: Object.keys(db.items).length,
        images: { enabled: stillsOn(), ffmpeg: ff.ok ? ff.version : ff.error, stills: haveStill.size, posters: haveArt.size, queue: queue.size, background: backfillState } });
    if (command === 'technical' && ctx.method === 'GET') {
      const file = queryParam(ctx, 'file');
      if (!indexedVideo(file)) return send(ctx, 404, { error: 'File is not indexed' });
      return send(ctx, 200, { meta: await existingTechnical(file) });
    }

    if (['scan', 'roots', 'ffmpeg-check'].includes(command) && !isAdmin(ctx)) return send(ctx, 403, { error: 'Only accounts that can edit the library can do this (see the plugin settings)' });
    if (command === 'ffmpeg-check' && ctx.method === 'POST') return send(ctx, 200, await ffmpegReport());
    if (command === 'scan' && ctx.method === 'POST') {
      if (scanning) return send(ctx, 200, { ok: true, scanning: true });
      api.log(`HFS Media Suite: ${api.getCurrentUsername(ctx)} asked for a library rescan`);
      runScan().catch(e => api.log('HFS Media Suite: unexpected scan error: ' + e.message));
      return send(ctx, 202, { ok: true, scanning: true });
    }
    if (command === 'roots' && ctx.method === 'POST') {
      let input; try { input = await readBody(ctx); } catch { return send(ctx, 400, { error: 'Invalid JSON' }); }
      if (!Array.isArray(input.roots) || input.roots.length > 50 || input.roots.some(p => !safePath(normalRoot(p)))) return send(ctx, 400, { error: 'Invalid folder list' });
      api.setConfig('roots', [...new Set(input.roots.map(normalRoot))].join('\n'));
      return send(ctx, 200, { ok: true });
    }

    /* ---------- status page: overview and matching ---------- */
    // changing a title by hand (media page menu): details, cover, hidden
    if (['title-edit', 'title-cover', 'title-cover-reset'].includes(command) && ctx.method === 'POST') {
      if (!isAdmin(ctx)) return send(ctx, 403, { error: 'Only accounts that can edit the library can do this (see the plugin settings)' });
      const key = String(queryParam(ctx, 'key') || '');
      const known = key && Object.values(db.items).some(x => ['movie', 'series'].includes(x.kind) && lookupKey(x) === key && isLibraryVideo(x.name || x.file, x.dir || x.file));
      if (!known) return send(ctx, 404, { error: 'No such title' });
      const e = { ...(db.titleEdits[key] || {}) };
      const save = () => { if (Object.keys(e).length) db.titleEdits[key] = e; else delete db.titleEdits[key]; writeNow(); };
      if (command === 'title-edit') {
        let input; try { input = await readBody(ctx); } catch { return send(ctx, 400, { error: 'Invalid request' }); }
        const clean = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f]/g, '').trim().slice(0, n);
        if ('title' in input) { const v = clean(input.title); if (v) e.title = v; else delete e.title; }
        if ('year' in input) { const y = Number(input.year); if (Number.isInteger(y) && y >= 1880 && y <= 2100) e.year = y; else delete e.year; }
        if ('genre' in input) { const g = clean(input.genre).split(/\s*[,·]\s*/).filter(Boolean).slice(0, 6); if (g.length) e.genres = g; else delete e.genres; }
        if ('overview' in input) { const v = clean(input.overview, 2000); if (v) e.overview = v; else delete e.overview; }
        if ('hidden' in input) { if (input.hidden) e.hidden = true; else delete e.hidden; }
        save();
        return send(ctx, 200, { ok: true });
      }
      if (command === 'title-cover') {
        const chunks = []; let size = 0;
        for await (const c of ctx.req) { size += c.length; if (size > 15e6) return send(ctx, 413, { error: 'Image too large (15 MB max)' }); chunks.push(c); }
        const buf = Buffer.concat(chunks);
        const isImage = (buf[0] === 0xff && buf[1] === 0xd8) || buf.slice(0, 4).toString('hex') === '89504e47' || (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP');
        if (!isImage) return send(ctx, 400, { error: 'Use a JPEG, PNG or WebP image' });
        let file; try { file = await saveTitleCover(key, buf); } catch (err) { return send(ctx, 500, { error: 'Could not use that image: ' + err.message }); }
        e.cover = { file, at: Date.now() }; save();
        return send(ctx, 200, { ok: true });
      }
      // title-cover-reset: back to the matched poster; with no match yet, look the title up again
      dropTitleCover(key); delete e.cover; save();
      const m = db.metadata[key];
      if (m && !m.ok && m.reason !== 'ignored') { delete db.metadata[key]; writeNow(); enrichMissing('look again').catch(() => {}); }
      else if (m?.ok && m.data?.poster && stillsOn()) artJob(m.data.poster, POSTER_W, 1).catch(() => {});
      return send(ctx, 200, { ok: true, matched: !!m?.ok });
    }
    if (['dashboard', 'match-search', 'match'].includes(command)) {
      if (!isAdmin(ctx)) return send(ctx, 403, { error: 'Only accounts that can edit the library can do this (see the plugin settings)' });
      // one entry per title (a series' episodes share one)
      const titles = new Map();
      for (const x of Object.values(db.items)) {
        if (!['movie', 'series'].includes(x.kind) || !isLibraryVideo(x.name || x.file, x.dir || x.file)) continue;
        const key = lookupKey(x), t = titles.get(key);
        if (t) { t.files++; continue; }
        titles.set(key, { key, kind: x.kind, label: x.label, year: x.year || '', folder: x.dir, files: 1 });
      }
      if (command === 'dashboard') {
        const list = [...titles.values()].map(t => {
          const e = db.metadata[t.key];
          const state = !e ? 'waiting' : e.ok ? 'matched' : e.reason === 'ignored' ? 'ignored' : e.transient ? 'retry' : 'not_found';
          let folder = t.folder; try { folder = decodeURIComponent(folder); } catch {}
          return { ...t, folder, state, manual: !!e?.manual, reason: e && !e.ok && e.transient ? e.reason : '', checked: e?.checked || 0,
            match: e?.ok ? { title: e.data.title, year: e.data.year, imdbId: e.data.imdbId, poster: !!e.data.poster } : null };
        });
        await ensureFfmpeg().catch(() => {});
        return send(ctx, 200, {
          titles: list, scannedAt: db.scannedAt, scanning, progress: scanProgress, error: lastError, enriching, roots: db.roots.length ? db.roots : configuredRoots(),
          files: Object.values(db.items).filter(x => isLibraryVideo(x.name || x.file, x.dir || x.file)).length,
          images: { enabled: stillsOn(), stills: haveStill.size, posters: haveArt.size, queue: queue.size, background: backfillState },
          quality: { reading: probing, left: Object.values(db.items).filter(x => isLibraryVideo(x.name || x.file, x.dir || x.file) && !probeFresh(x)).length },
          ffmpeg: { ok: ff.ok, checked: ff.checked, version: ff.version, error: ff.ok ? '' : ff.error, webp: ff.webp, tonemap: ff.tonemap },
        });
      }
      if (command === 'match-search' && ctx.method === 'GET') {
        const q = String(queryParam(ctx, 'q') || '').trim().slice(0, 120), kind = queryParam(ctx, 'kind') === 'series' ? 'series' : 'movie';
        if (!q) return send(ctx, 400, { error: 'Type a title to look for' });
        const id = q.match(/\btt\d{5,10}\b/)?.[0]; // an IMDb link or id
        const year = m => String(m.releaseInfo || m.year || '').match(/\d{4}/)?.[0] || '';
        try {
          if (id) {
            const m = (await cinemeta(`https://v3-cinemeta.strem.io/meta/${kind}/${id}.json`)).meta;
            return send(ctx, 200, { results: m?.name ? [{ id: m.id || id, name: m.name, year: year(m), poster: m.poster || '' }] : [] });
          }
          const j = await cinemeta(`https://v3-cinemeta.strem.io/catalog/${kind}/top/search=${encodeURIComponent(q)}.json`);
          return send(ctx, 200, { results: (j.metas || []).filter(z => z?.id && z.name).slice(0, 12).map(z => ({ id: z.id, name: z.name, year: year(z), poster: z.poster || '' })) });
        } catch (e) { return send(ctx, 502, { error: 'Cinemeta didn\'t answer: ' + e.message }); }
      }
      if (command === 'match' && ctx.method === 'POST') {
        let input; try { input = await readBody(ctx); } catch { return send(ctx, 400, { error: 'Invalid JSON' }); }
        const t = titles.get(String(input.key || ''));
        if (!t) return send(ctx, 404, { error: 'No such title' });
        if (input.ignore) { db.metadata[t.key] = { checked: Date.now(), ok: false, reason: 'ignored' }; writeNow(); return send(ctx, 200, { ok: true }); }
        if (input.reset) { // forget it and let the automatic lookup try again
          delete db.metadata[t.key]; writeNow();
          enrichMissing('look again').catch(() => {});
          return send(ctx, 200, { ok: true });
        }
        const id = String(input.imdbId || '').match(/^tt\d{5,10}$/)?.[0];
        if (!id) return send(ctx, 400, { error: 'Pick a result' });
        const type = input.kind === 'series' || input.kind === 'movie' ? input.kind : artworkType(t);
        let m; try { m = (await cinemeta(`https://v3-cinemeta.strem.io/meta/${type}/${id}.json`)).meta; } catch (e) { return send(ctx, 502, { error: 'Cinemeta didn\'t answer: ' + e.message }); }
        if (!m?.name) return send(ctx, 404, { error: 'Cinemeta doesn\'t know ' + id });
        db.metadata[t.key] = { checked: Date.now(), ok: true, manual: true, data: recordFrom(m, { id }, t) };
        writeNow();
        api.log(`HFS Media Suite: "${t.label}" matched by hand to ${m.name} (${id})`);
        enrichMissing('manual match').catch(() => {}); // full cast from Wikidata
        return send(ctx, 200, { ok: true, match: { title: m.name, imdbId: id } });
      }
      return send(ctx, 405, { error: 'Unsupported method' });
    }

    // where a file sits on this computer's Windows shares, so a PC's helper opens it over the network like a file
    // (MPC-HC then loads its subtitles as usual; streamed over http it doesn't)
    if (command === 'share-path' && ctx.method === 'GET') {
      const uri = String(queryParam(ctx, 'file') || '');
      if (!uri.startsWith('/') || uri.startsWith('/~/') || uri.includes('..') || /[\x00-\x1f]/.test(uri)) return send(ctx, 400, { error: 'Invalid file' });
      const v = vfsApi();
      let node; try { node = await v.urlToNode(uri, ctx); } catch {}
      if (!node || v.nodeIsFolder(node)) return send(ctx, 404, { error: 'File not found' });
      if (typeof v.hasPermission === 'function' && !v.hasPermission(node, 'can_read', ctx)) return send(ctx, 403, { error: 'Not allowed' });
      const source = typeof node.source === 'string' ? node.source : '';
      const hit = source ? shareFor(source, await windowsShares()) : null;
      return send(ctx, 200, hit ? { host: os.hostname(), share: hit.share, path: hit.path } : {});
    }
    /* now playing on a PC: the Media Suite helper says when MPC-HC there plays something for this account, and the server
       relays the pages' controls to that PC's remote (only at the address the helper called from, only its two API paths) */
    if (['player', 'players', 'player-cmd'].includes(command) && !api.getCurrentUsername(ctx)) return send(ctx, 401, { error: 'Sign in first' }); // per account
    if (command === 'player' && ctx.method === 'POST') {
      let input; try { input = await readBody(ctx); } catch { return send(ctx, 400, { error: 'Invalid JSON' }); }
      const name = String(input.name || ''), port = Number(input.port), ip = clientIp(ctx);
      if (!/^[A-Za-z0-9._-]{1,40}$/.test(name) || !Number.isInteger(port) || port < 1024 || port > 65535 || !ip) return send(ctx, 400, { error: 'Invalid player' });
      const user = api.getCurrentUsername(ctx), mine = players.get(user) || new Map();
      if (input.playing) mine.set(name, { ip, port, at: Date.now() }); else mine.delete(name);
      if (mine.size) players.set(user, mine); else players.delete(user);
      return send(ctx, 200, { ok: true });
    }
    if (command === 'players' && ctx.method === 'GET') {
      const mine = players.get(api.getCurrentUsername(ctx));
      const live = mine ? [...mine.entries()].filter(([, p]) => Date.now() - p.at < PLAYER_TTL) : [];
      const list = (await Promise.all(live.map(async ([name, p]) => {
        try { const st = await playerCall(p, '/api/status'); return st && st.reachable && (st.state === 1 || st.state === 2) ? { name, status: st } : null; } catch { return null; }
      }))).filter(Boolean);
      return send(ctx, 200, { players: list });
    }
    if (command === 'player-cmd' && ctx.method === 'POST') {
      let input; try { input = await readBody(ctx); } catch { return send(ctx, 400, { error: 'Invalid JSON' }); }
      const p = players.get(api.getCurrentUsername(ctx))?.get(String(input.name || ''));
      if (!p || Date.now() - p.at >= PLAYER_TTL) return send(ctx, 404, { error: 'Nothing is playing on that PC any more' });
      const cmd = {}, c = input.cmd || {};
      if (typeof c.command === 'string' && /^[a-z]{2,20}$/.test(c.command)) cmd.command = c.command;
      for (const k of ['seek', 'skip', 'volume', 'rate']) if (Number.isFinite(Number(c[k])) && c[k] !== null && c[k] !== '') cmd[k] = Number(c[k]);
      if (typeof c.track === 'string' && /^[a-z]{1,4}\d{0,5}$|^soff$/.test(c.track)) cmd.track = c.track;
      if (!Object.keys(cmd).length) return send(ctx, 400, { error: 'Unknown command' });
      try { return send(ctx, 200, await playerCall(p, '/api/cmd', cmd)); }
      catch (e) { return send(ctx, 502, { error: 'That PC didn\'t answer' }); }
    }
    // where each account stopped watching (the Android app and the page's own player save it here)
    if (command === 'progress') {
      const user = api.getCurrentUsername(ctx), mine = progressDb()[user] ||= {};
      if (ctx.method === 'GET') {
        const file = queryParam(ctx, 'file');
        return send(ctx, 200, file ? (mine[file] || {}) : mine);
      }
      let input; try { input = await readBody(ctx); } catch { return send(ctx, 400, { error: 'Invalid JSON' }); }
      const file = input.file, pos = Number(input.pos), dur = Number(input.dur);
      if (input.forget) { delete mine[String(file)]; saveProgress(); return send(ctx, 200, { ok: true }); } // off "continue watching"
      if (!indexedVideo(file) || !(pos >= 0)) return send(ctx, 400, { error: 'Unknown file' });
      recordProgress(user, file, pos, dur);
      return send(ctx, 200, { ok: true });
    }
    return send(ctx, 404, { error: 'Unknown endpoint' });
  }

  return {
    middleware: route,
    unload() {
      stopped = true;
      clearTimeout(startupLookup);
      clearInterval(retryLookup);
      clearInterval(scheduler);
      clearTimeout(imagesStart);
      clearInterval(imagesTick);
      clearTimeout(probeStart); clearInterval(probeTick);
      if (failSaveTimer) { clearTimeout(failSaveTimer); saveFailed(); }
      writeNow();
    },
  };
};
})();

/* =====================================================================================
 * music
 * ===================================================================================== */
const startMusic = (() => {
/* ===================================================================================== helpers */
const AUDIO = /\.(flac|mp3|m4a|m4b|aac|ogg|oga|opus|wav|aiff?|ape|wv|wma|dsf|dff|mka|alac)$/i;
const COVER_NAMES = /^(cover|folder|front|album|albumart(?:small|large)?|albumartwork|art|thumb)\.(jpe?g|png|webp)$/i;
const IMAGE = /\.(jpe?g|png|webp)$/i;
const DISC_DIR = /^(?:cd|dis[ck]|disque|volume|vol\.?)[\s._-]*\d{1,2}(?:\s.*)?$/i;
const MAX_FOLDERS = 50000, MAX_FILES = 300000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TAGS_V = 2; // bump when probe() reads something new, so the next scan re-reads every file
const decodeText = s => { try { return decodeURIComponent(String(s || '')); } catch { return String(s || ''); } };
const normalRoot = p => '/' + String(p).trim().replace(/^\/+|\/+$/g, '') + '/';
const safePath = p => typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !p.includes('\\') && !p.includes('\0')
  && !decodeText(p).split('/').some(s => s === '..');
const add = (dir, name) => dir + encodeURIComponent(name.replace(/\/$/, '')) + (name.endsWith('/') ? '/' : '');
const norm = s => String(s || '').normalize('NFKD').toLowerCase().replace(/[̀-ͯ]/g, '').replace(/^the\s+/, '').replace(/[^a-z0-9Ѐ-ӿ぀-ヿ一-鿿]+/g, '');
const hash = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 20);
const lastSeg = dir => decodeText(dir.replace(/\/$/, '').split('/').pop() || '');
const parentDir = dir => dir.replace(/[^/]+\/$/, '');
const firstNum = v => { const n = parseInt(String(v ?? '').match(/\d+/)?.[0] || '', 10); return Number.isFinite(n) ? n : null; };
const yearOf = v => { const m = String(v || '').match(/\b(1[89]\d{2}|20\d{2})\b/); return m ? Number(m[1]) : null; };

// "Artist - Album (1997) [FLAC 24-96]" → { artist, album, year }
function parseFolder(name) {
  let s = decodeText(name).replace(/_/g, ' ');
  const year = yearOf((s.match(/[([]\s*(1[89]\d{2}|20\d{2})\s*[)\]]/) || [])[1] || (s.match(/^(1[89]\d{2}|20\d{2})\s*[-–.]\s+/) || [])[1]);
  s = s.replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ').replace(/\(\s*(?:1[89]\d{2}|20\d{2})\s*\)/g, ' ').replace(/^(?:1[89]\d{2}|20\d{2})\s*[-–.]\s+/, '')
    .replace(/\(\s*(?:flac|mp3|320|v0|web|cd|vinyl|24[\s-]?bit|16[\s-]?bit|hi[\s-]?res|lossless|remaster(?:ed)?(?:\s\d{4})?|deluxe(?:\s(?:edition|version))?)[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  const dash = s.match(/^(.+?)\s+[-–]\s+(.+)$/);
  return dash ? { artist: dash[1].trim(), album: dash[2].trim(), year } : { artist: '', album: s, year };
}
// "01 - Artist - Title", "01. Title", "1-03 Title", "Artist - Title" → parts
function parseFileName(name) {
  let s = decodeText(name).replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  let disc = null, track = null, artist = '';
  const dt = s.match(/^(\d)[-.](\d{1,2})[\s.\-_]+(.*)$/);
  if (dt) { disc = Number(dt[1]); track = Number(dt[2]); s = dt[3]; }
  else { const t = s.match(/^(\d{1,3})(?:\s*[-.)]\s*|\s+)(.+)$/); if (t && Number(t[1]) < 300) { track = Number(t[1]); s = t[2]; } }
  const parts = s.split(/\s+[-–]\s+/);
  if (parts.length >= 2) { artist = parts[0].trim(); s = parts.slice(1).join(' - ').trim(); }
  return { disc, track, artist, title: s.trim() };
}
const albumDirOf = dir => (DISC_DIR.test(lastSeg(dir)) ? parentDir(dir) : dir); // CD1/, Disc 2/ belong to the album folder above

/* ===================================================================================== plugin */

return api => {
  const LOG = 'Media Suite music: ';
  const database = path.join(api.storageDir, 'library.json');
  let db = { version: 1, tracks: {}, covers: {}, scannedAt: 0 };
  try { const saved = JSON.parse(fs.readFileSync(database, 'utf8')); if (saved?.version === 1 && saved.tracks) db = { covers: {}, ...saved }; } catch {}
  let stopped = false, scanning = false, scanProgress = '', lastError = '';
  let albums = new Map(); // id → album, rebuilt from db.tracks

  let persistTimer = null;
  function writeNow() {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    try {
      fs.mkdirSync(api.storageDir, { recursive: true });
      fs.writeFileSync(database + '.tmp', JSON.stringify(db));
      fs.renameSync(database + '.tmp', database);
    } catch (e) { api.log(LOG + 'cache write failed: ' + e.message); }
  }
  const persist = () => { if (!persistTimer && !stopped) persistTimer = setTimeout(writeNow, scanning ? 20000 : 2000); };
  const configuredRoots = () => [...new Set(String(api.getConfig('roots') || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(normalRoot).filter(safePath))];

  /* ---------- HFS virtual file system ---------- */
  function vfsApi() {
    let vfs;
    try { vfs = api.require('./vfs'); } catch (e) { throw Error('HFS internal VFS API unavailable: ' + e.message); }
    if (typeof vfs?.urlToNode !== 'function' || typeof vfs.walkNode !== 'function') throw Error('This HFS version lacks the VFS functions Media Suite music needs');
    return vfs;
  }
  async function readFolder(uri) {
    const vfs = vfsApi();
    const node = await vfs.urlToNode(uri);
    if (!node) throw Error('HFS folder not found: ' + uri);
    if (!vfs.nodeIsFolder(node)) throw Error('Not an HFS folder: ' + uri);
    const out = [];
    for await (const child of vfs.walkNode(node, { depth: 0 })) {
      const name = vfs.getNodeName(child);
      if (!name || name === '.' || name === '..' || name.startsWith('.') || /[\\/?*<>|"]/.test(name)) continue;
      const isFolder = !!vfs.nodeIsFolder(child);
      let st; try { st = child.stats ? await child.stats : (child.source ? await fs.promises.stat(child.source) : null); } catch {}
      out.push({ name, isFolder, size: st?.size || 0, mtime: st?.mtimeMs ? Math.trunc(st.mtimeMs) : 0, source: typeof child.source === 'string' ? child.source : null });
    }
    return out;
  }
  async function sourceOf(file) {
    const node = await vfsApi().urlToNode(file);
    const source = typeof node?.source === 'string' ? node.source : null;
    if (!source || !path.isAbsolute(source) || !fs.existsSync(source)) throw Error('no disk file for ' + file);
    return source;
  }

  /* ---------- ffmpeg / ffprobe ---------- */
  function ffmpegBin() {
    let p = String(api.getConfig('ffmpegPath') || '').trim().replace(/^"|"$/g, '');
    if (!p) return 'ffmpeg';
    try { if (fs.statSync(p).isDirectory()) p = path.join(p, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'); } catch {}
    return p.replace(/ffprobe(\.exe)?$/i, (_, e) => 'ffmpeg' + (e || ''));
  }
  const ffprobeBin = () => { const f = ffmpegBin(); return f === 'ffmpeg' ? 'ffprobe' : f.replace(/ffmpeg(\.exe)?$/i, (_, e) => 'ffprobe' + (e || '')); };
  function exec(bin, args, timeoutMs = 20000, binary = false) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0, err = '';
      const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(Error(path.basename(bin) + ' did not respond')); }, timeoutMs);
      child.stdout.on('data', d => { if (size < 8e6) { chunks.push(d); size += d.length; } });
      child.stderr.on('data', d => { if (err.length < 3000) err += d; });
      child.once('error', e => { clearTimeout(timer); reject(Object.assign(Error(e.code === 'ENOENT' ? `${path.basename(bin)} not found — set "ffmpeg executable" in the plugin settings` : e.message), { env: true })); });
      child.once('close', code => { clearTimeout(timer); const out = Buffer.concat(chunks); code === 0 ? resolve(binary ? out : out.toString('utf8')) : reject(Error(err.trim().split(/\r?\n/).slice(-2).join(' ') || 'exit ' + code)); });
    });
  }
  let tools = { checked: 0, probe: false, ffmpeg: false, webp: false, error: '' };
  async function checkTools() {
    if (Date.now() - tools.checked < 60000) return tools;
    const t = { checked: Date.now(), probe: false, ffmpeg: false, webp: false, error: '' };
    try { await exec(ffprobeBin(), ['-hide_banner', '-version'], 10000); t.probe = true; } catch (e) { t.error = e.message; }
    try { const enc = await exec(ffmpegBin(), ['-hide_banner', '-encoders'], 10000); t.ffmpeg = true; t.webp = /\blibwebp\b/.test(enc); } catch (e) { t.error = t.error || e.message; }
    if (!t.probe) api.log(LOG + 'tags from file names only — ' + t.error);
    tools = t;
    return t;
  }

  /* ---------- tags ---------- */
  async function probe(source) {
    const out = await exec(ffprobeBin(), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', source], 20000);
    const j = JSON.parse(out);
    const tags = {};
    const take = o => { for (const [k, v] of Object.entries(o || {})) { const key = k.toLowerCase(); if (tags[key] == null && v != null && String(v).trim()) tags[key] = String(v).trim(); } };
    take(j.format?.tags);
    const audio = (j.streams || []).find(s => s.codec_type === 'audio');
    take(audio?.tags);
    const pic = (j.streams || []).some(s => s.codec_type === 'video' && (s.disposition?.attached_pic || /^(mjpeg|png|bmp)$/.test(s.codec_name || '')));
    const t = k => (tags[k] || '').slice(0, 300);
    return {
      title: t('title'), artist: t('artist'), albumartist: t('album_artist') || t('albumartist') || t('album artist'),
      album: t('album'), track: firstNum(tags.track || tags.tracknumber), disc: firstNum(tags.disc || tags.discnumber),
      year: yearOf(tags.date || tags.year || tags.originaldate || tags.original_year), genre: t('genre').split(/\s*[;/]\s*/)[0] || '',
      compilation: /^(1|true|yes)$/i.test(tags.compilation || ''),
      duration: Number(j.format?.duration) || null, codec: audio?.codec_name || '', bitrate: Number(audio?.bit_rate) || Number(j.format?.bit_rate) || null,
      rate: Number(audio?.sample_rate) || null, bits: Number(audio?.bits_per_raw_sample || audio?.bits_per_sample) || null, picture: pic, v: TAGS_V,
    };
  }

  /* ---------- scan ---------- */
  async function runScan() {
    if (scanning) return;
    scanning = true; lastError = ''; scanProgress = 'Starting';
    const roots = configuredRoots(), prior = db.tracks, next = {};
    const queue = roots.map(r => ({ dir: r, root: r })), visited = new Set(), failedDirs = [];
    const dirImages = {}; // album folder → cover image file
    let folders = 0, files = 0, probed = 0;
    const started = Date.now();
    api.log(LOG + 'scan started; folders: ' + roots.join(', '));
    try {
      await checkTools();
      const toProbe = [];
      while (queue.length && folders < MAX_FOLDERS && files < MAX_FILES && !stopped) {
        const { dir, root } = queue.shift();
        if (!safePath(dir) || visited.has(dir)) continue;
        visited.add(dir); folders++;
        scanProgress = `${folders} folders · ${files} tracks`;
        let list;
        try { list = await readFolder(dir); } catch (e) { failedDirs.push(dir); lastError = e.message; continue; }
        const images = list.filter(e => !e.isFolder && IMAGE.test(e.name));
        const cover = images.find(e => COVER_NAMES.test(e.name)) || (images.length === 1 ? images[0] : null);
        if (cover) { const ad = albumDirOf(dir); if (!dirImages[ad] || COVER_NAMES.test(cover.name)) dirImages[ad] = add(dir, cover.name); }
        for (const e of list) {
          if (e.isFolder) { queue.push({ dir: add(dir, e.name + '/'), root }); continue; }
          if (!AUDIO.test(e.name)) continue;
          const file = add(dir, e.name);
          const old = prior[file];
          const fresh = old && old.size === e.size && old.mtime === e.mtime && (old.tags?.v === TAGS_V || old.tags?.failed);
          const t = { file, name: e.name, dir, root, src: e.source || old?.src || null, size: e.size, mtime: e.mtime, tags: fresh ? old.tags : (old?.tags || null) };
          if (!fresh) t.stale = true; // re-read; the old reading keeps the library usable meanwhile
          next[file] = t; files++;
          if (t.stale && tools.probe) toProbe.push({ t, source: e.source });
          delete t.stale;
        }
        if (folders % 50 === 0) await sleep(0);
      }
      if (stopped) throw Error('HFS is shutting down; library kept');
      if (failedDirs.length && failedDirs.length === folders) throw Error('No music folder could be read; library kept. ' + lastError);
      for (const [file, t] of Object.entries(prior)) if (!next[file] && failedDirs.some(d => file.startsWith(d))) next[file] = t;
      db.tracks = next; db.dirImages = dirImages; db.roots = roots;
      rebuild(); writeNow();
      api.log(`${LOG}found ${files} tracks in ${folders} folders; reading tags of ${toProbe.length} new or changed files`);

      // tags: two ffprobe processes at a time; the library is usable (with names from folders) while this runs
      let i = 0, failures = 0;
      const worker = async () => {
        while (i < toProbe.length && !stopped) {
          const { t, source } = toProbe[i++];
          try { t.tags = await probe(source || await sourceOf(t.file)); probed++; }
          catch (e) { if (e.env) { tools.probe = false; break; } t.tags = { failed: true }; if (failures++ < 5) api.log(LOG + 'could not read tags of ' + decodeText(t.file) + ': ' + e.message); }
          if (probed % 100 === 0) { scanProgress = `reading tags ${probed}/${toProbe.length}`; rebuild(); persist(); }
          if (probed && probed % 1000 === 0) api.log(`${LOG}tags ${probed}/${toProbe.length}`);
        }
      };
      await Promise.all([worker(), worker()]);
      db.scannedAt = Date.now();
      rebuild(); writeNow();
      api.log(`${LOG}scan finished: ${albums.size} albums, ${files} tracks, ${Math.round((Date.now() - started) / 1000)}s${failedDirs.length ? `, ${failedDirs.length} folders unreadable` : ''}`);
      queueCovers();
    } catch (e) {
      lastError = e.message; api.log(LOG + 'scan FAILED: ' + e.message);
    } finally {
      scanning = false; scanProgress = lastError ? 'finished with errors' : 'ready';
      if (!stopped) writeNow();
    }
  }

  /* ---------- tracks → albums ---------- */
  function describe(t) {
    const tags = t.tags && !t.tags.failed ? t.tags : {};
    const fromName = parseFileName(t.name);
    const albumDir = albumDirOf(t.dir);
    const atRoot = albumDir === t.root;
    const folder = atRoot ? { artist: '', album: '', year: null } : parseFolder(lastSeg(albumDir));
    // Artist/Album/track.flac: the folder above the album folder is the artist (unless that's the library root)
    const above = parentDir(albumDir);
    const artistFolder = !atRoot && above !== t.root && above.startsWith(t.root) ? lastSeg(above) : '';
    const artist = tags.artist || fromName.artist || folder.artist || artistFolder || tags.albumartist || 'unknown artist';
    const album = tags.album || folder.album || '';
    return {
      title: tags.title || fromName.title || decodeText(t.name), artist, album,
      albumartist: tags.albumartist || (tags.compilation ? 'Various Artists' : '') || folder.artist || artistFolder || '',
      track: tags.track ?? fromName.track, disc: tags.disc ?? fromName.disc ?? (DISC_DIR.test(lastSeg(t.dir)) ? firstNum(lastSeg(t.dir)) : null),
      year: tags.year || folder.year || null, genre: tags.genre || '', duration: tags.duration || null,
      codec: tags.codec || (t.name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase(), bitrate: tags.bitrate || null, rate: tags.rate || null, bits: tags.bits || null,
      picture: !!tags.picture, albumDir, atRoot, albumTagged: !!tags.album, nameArtist: fromName.artist,
    };
  }
  let fileIndex = new Map(); // file → { albumId, i }
  function rebuild() {
    const groups = new Map();
    const put = (key, x) => { if (!groups.has(key)) groups.set(key, []); groups.get(key).push(x); };
    for (const t of Object.values(db.tracks)) {
      const d = describe(t);
      // the same album in one folder (or its CD1/CD2 folders) stays together even when track artists differ;
      // loose files without an album become one "singles" group per artist
      const key = d.album ? (d.albumartist ? norm(d.albumartist) + '|' + norm(d.album) : d.albumDir + '|' + norm(d.album)) : 'singles|' + norm(d.artist);
      put(key, { t, d });
    }
    // an untagged folder of "Artist - Title" files by different artists (Unsorted/, Downloads/…) isn't an album
    for (const [key, list] of [...groups]) {
      if (key.startsWith('singles|') || list.some(x => x.d.albumTagged)) continue;
      const named = new Set(list.map(x => norm(x.d.nameArtist)).filter(Boolean));
      if (named.size < 2) continue;
      groups.delete(key);
      for (const x of list) { x.d.album = ''; put('singles|' + norm(x.d.artist), x); }
    }
    const out = new Map();
    for (const [key, list] of groups) {
      list.sort((a, b) => (a.d.disc || 1) - (b.d.disc || 1) || (a.d.track ?? 999) - (b.d.track ?? 999) || a.t.name.localeCompare(b.t.name, undefined, { numeric: true }));
      const first = list[0].d;
      const artists = [...new Set(list.map(x => x.d.artist))];
      const count = arr => { const m = new Map(); for (const v of arr) if (v) m.set(v, (m.get(v) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]); };
      const albumArtist = list.find(x => x.d.albumartist)?.d.albumartist || (artists.length === 1 ? artists[0] : 'Various Artists');
      const id = hash(key);
      const coverFile = db.dirImages?.[first.albumDir] || null;
      const edit = db.edits?.[id] || {};
      out.set(id, {
        id, key, title: edit.title || first.album || 'singles', singles: !first.album && !edit.title, artist: edit.artist || albumArtist,
        year: edit.year || count(list.map(x => x.d.year))[0] || null, genres: edit.genre ? [edit.genre] : count(list.map(x => x.d.genre)).slice(0, 3),
        hidden: !!edit.hidden, edited: Object.keys(edit).some(k => k !== 'hidden'), customCover: !!db.covers?.[id]?.custom,
        formats: count(list.map(x => x.d.codec)), lossless: list.every(x => /^(flac|alac|wav|aiff|pcm|ape|wavpack|wv|dsd)/i.test(x.d.codec)),
        added: Math.max(...list.map(x => x.t.mtime || 0)), duration: list.reduce((s, x) => s + (x.d.duration || 0), 0),
        coverFile, pictureTrack: list.find(x => x.d.picture)?.t.file || null, albumDir: first.albumDir,
        tracks: list.map(({ t, d }) => ({ f: t.file, t: d.title, a: d.artist, n: d.track, d: d.disc, s: d.duration ? Math.round(d.duration) : null, c: d.codec, b: d.bits, r: d.rate, k: d.bitrate ? Math.round(d.bitrate / 1000) : null })),
      });
    }
    albums = out;
    fileIndex = new Map();
    for (const a of out.values()) a.tracks.forEach((t, i) => fileIndex.set(t.f, { albumId: a.id, i }));
  }
  rebuild();

  /* ---------- covers: folder image → embedded picture → Cover Art Archive ---------- */
  const COVER_DIR = path.join(api.storageDir, 'covers');
  const COVER_PX = 600;
  const haveCover = new Map(); // album id → file name
  const coverVer = new Map(); // album id → version for cache-busting
  try { for (const f of fs.readdirSync(COVER_DIR)) { const m = f.match(/^([0-9a-f]{20})\.(webp|jpg|png)$/); if (m) { haveCover.set(m[1], f); try { coverVer.set(m[1], Math.trunc(fs.statSync(path.join(COVER_DIR, f)).mtimeMs / 1000)); } catch {} } } } catch {}
  function dropCover(id) {
    for (const ext of ['webp', 'jpg', 'png']) fs.rmSync(path.join(COVER_DIR, `${id}.${ext}`), { force: true });
    haveCover.delete(id); coverVer.set(id, Math.trunc(Date.now() / 1000));
  }
  const coverPath = id => path.join(COVER_DIR, haveCover.get(id));
  const RETRY_MISS = 14 * 24 * 3600 * 1000;
  const onlineOn = () => String(api.getConfig('onlineCovers') || 'on') !== 'off';
  const UA = 'HFS-Media-Suite/1.0 (+https://github.com/MikeLBN/hfs-media-suite)';

  async function saveImage(id, input, isBuffer) {
    fs.mkdirSync(COVER_DIR, { recursive: true });
    const t = await checkTools();
    if (t.ffmpeg) {
      const ext = t.webp ? 'webp' : 'jpg', out = path.join(COVER_DIR, `${id}.${ext}`);
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];
      let tmp = null;
      if (isBuffer) { tmp = path.join(COVER_DIR, `${id}.download`); fs.writeFileSync(tmp, input); }
      args.push('-i', tmp || input, '-map', '0:v:0', '-frames:v', '1', '-vf', `scale='min(${COVER_PX},iw)':-2`);
      args.push(...(t.webp ? ['-c:v', 'libwebp', '-quality', '82'] : ['-c:v', 'mjpeg', '-q:v', '3']), out);
      try { await exec(ffmpegBin(), args, 30000); } finally { if (tmp) fs.rmSync(tmp, { force: true }); }
      if (fs.statSync(out).size < 200) throw Error('empty image');
      for (const other of ['webp', 'jpg', 'png']) if (`${id}.${other}` !== path.basename(out)) fs.rmSync(path.join(COVER_DIR, `${id}.${other}`), { force: true });
      haveCover.set(id, path.basename(out)); coverVer.set(id, Math.trunc(Date.now() / 1000));
    } else if (isBuffer) { // no ffmpeg: keep the downloaded jpeg as it is
      dropCover(id); const out = path.join(COVER_DIR, `${id}.jpg`); fs.writeFileSync(out, input); haveCover.set(id, path.basename(out)); coverVer.set(id, Math.trunc(Date.now() / 1000));
    } else throw Object.assign(Error('ffmpeg needed'), { env: true });
  }
  async function musicbrainzCover(album) {
    const q = `releasegroup:"${album.title.replace(/"/g, '')}"` + (album.artist && album.artist !== 'Various Artists' ? ` AND artist:"${album.artist.replace(/"/g, '')}"` : '');
    const r = await fetch('https://musicbrainz.org/ws/2/release-group/?fmt=json&limit=5&query=' + encodeURIComponent(q), { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw Object.assign(Error('MusicBrainz HTTP ' + r.status), { transient: true });
    const groups = (await r.json())['release-groups'] || [];
    const want = norm(album.title);
    for (const g of groups) {
      if (Number(g.score) < 85 || norm(g.title) !== want) continue;
      await sleep(1100); // MusicBrainz / Cover Art Archive ask for one request a second
      const img = await fetch(`https://coverartarchive.org/release-group/${g.id}/front-500`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
      if (img.status === 404) continue;
      if (!img.ok) throw Object.assign(Error('Cover Art Archive HTTP ' + img.status), { transient: true });
      const buf = Buffer.from(await img.arrayBuffer());
      if (buf.length > 500) return buf;
    }
    return null;
  }
  const coverQueue = [];
  let coverRunning = false;
  function queueCovers() {
    for (const a of albums.values()) if (!haveCover.has(a.id) && !a.singles && !coverQueue.includes(a.id)) {
      const miss = db.covers[a.id];
      if (miss && Date.now() - miss.at < (miss.transient ? 3600 * 1000 : RETRY_MISS) && !a.coverFile && !a.pictureTrack) continue;
      coverQueue.push(a.id);
    }
    if (!coverRunning) runCovers();
  }
  async function runCovers() {
    coverRunning = true;
    let made = 0, online = 0;
    try {
      while (coverQueue.length && !stopped) {
        const a = albums.get(coverQueue.shift());
        if (!a || haveCover.has(a.id)) continue;
        try {
          if (a.coverFile) { await saveImage(a.id, await sourceOf(a.coverFile)); made++; continue; }
          if (a.pictureTrack) { await saveImage(a.id, await sourceOf(a.pictureTrack)); made++; continue; }
          if (!onlineOn()) continue;
          const buf = await musicbrainzCover(a);
          online++;
          if (buf) { await saveImage(a.id, buf, true); made++; delete db.covers[a.id]; }
          else db.covers[a.id] = { at: Date.now() };
          persist();
          await sleep(1100);
        } catch (e) {
          if (e.env) { api.log(LOG + 'covers paused: ' + e.message); break; }
          db.covers[a.id] = { at: Date.now(), transient: !!e.transient };
          if (e.transient) await sleep(5000);
        }
      }
    } finally {
      coverRunning = false;
      if (made || online) api.log(`${LOG}${made} covers ready${online ? ` (${online} looked up online)` : ''}`);
    }
  }
  const startCovers = setTimeout(() => { if (!scanning) queueCovers(); }, 15000);

  // files found missing when someone tries to play them leave the library at once (no need to wait for a rescan)
  async function dropMissing(files) {
    const gone = [];
    for (const f of files) {
      if (!db.tracks[f]) continue;
      let src = db.tracks[f].src;
      if (src && fs.existsSync(src)) continue;
      try { db.tracks[f].src = await sourceOf(f); } catch { delete db.tracks[f]; gone.push(f); }
    }
    if (gone.length) { rebuild(); persist(); api.log(`${LOG}removed ${gone.length} deleted file(s) from the library`); }
    return gone;
  }
  /* ---------- automatic rescan ---------- */
  function rescanDue(now = new Date()) {
    const mode = String(api.getConfig('autoRescan') || 'off');
    if (mode === 'off') return false;
    if (mode === 'daily') {
      const m = String(api.getConfig('autoRescanTime') || '04:30').match(/^(\d{1,2})[:.](\d{2})$/);
      if (!m) return false;
      const at = new Date(now); at.setHours(Number(m[1]), Number(m[2]), 0, 0);
      return now >= at && (db.scannedAt || 0) < at.getTime();
    }
    return now - (db.scannedAt || 0) >= Number(mode) * 3600 * 1000;
  }
  const scheduler = setInterval(() => { if (!scanning && !stopped && rescanDue()) runScan().catch(() => {}); }, 60000);
  const firstScan = setTimeout(() => { if (!db.scannedAt && !scanning) runScan().catch(() => {}); }, 8000);

  /* ---------- HTTP ---------- */
  function send(ctx, code, data) { ctx.status = code; ctx.type = 'application/json'; ctx.set('cache-control', 'no-store'); ctx.body = data; ctx.stop(); }
  async function readBody(ctx) { let s = ''; for await (const b of ctx.req) { s += b; if (s.length > 4e6) throw Error('too large'); } return JSON.parse(s || '{}'); }
  const query = (ctx, k) => new URL(ctx.url || ctx.req?.url || '', 'http://x').searchParams.get(k);
  const canRead = ctx => { const u = api.getCurrentUsername(ctx); return !!(u && api.getAccount(u)); };
  const isAdmin = ctx => canEditLibrary(api, ctx); // the "Who can edit the library" setting

  // the page itself (index.html, music.css, music.js from this plugin's public folder)
  const PAGE_FILES = { '': ['index.html', 'text/html; charset=utf-8'], 'music.css': ['music.css', 'text/css; charset=utf-8'], 'music.js': ['music.js', 'text/javascript; charset=utf-8'] };
  const pageBase = () => { const p = '/' + String(api.getConfig('pagePath') || '/listen').trim().replace(/^\/+|\/+$/g, ''); return /^(\/[a-z0-9._~-]+)+$/i.test(p) && !/^\/music$/i.test(p) ? p : '/listen'; };
  // the Android app only opens pages under /media, so inside it the music page answers at /media/music too
  const APP_BASE = '/media/music';
  const fromApp = ctx => /MediaSuiteApp\//.test(String(ctx.get('user-agent') || ''));
  function servePage(ctx) {
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return false;
    let base = pageBase();
    // /listen and /media/music lead to the music page's address when it was changed (the #album/… part comes along)
    for (const old of ['/listen', APP_BASE]) {
      if (base === old || !(ctx.path === old || ctx.path.startsWith(old + '/'))) continue;
      if (old === APP_BASE && fromApp(ctx)) { base = APP_BASE; break; }
      if (ctx.path === old || ctx.path === old + '/') { ctx.status = 302; ctx.redirect(base + '/'); ctx.stop(); return true; }
    }
    if (ctx.path === base) { ctx.status = 302; ctx.redirect(base + '/'); ctx.stop(); return true; } // relative links need the slash
    if (!ctx.path.startsWith(base + '/')) return false;
    const entry = PAGE_FILES[ctx.path.slice(base.length + 1)];
    if (!entry) return false;
    const file = path.join(__dirname, 'public', 'listen', entry[0]);
    if (!fs.existsSync(file)) return false;
    if (entry[0] === 'index.html' && !canRead(ctx)) return toLogin(ctx);
    ctx.status = 200; ctx.type = entry[1]; ctx.set('cache-control', 'no-cache');
    ctx.body = entry[0] === 'index.html' && viaPcName(ctx) ? markPage(ctx, fs.readFileSync(file, 'utf8')) : fs.createReadStream(file); ctx.stop();
    return true;
  }

  async function route(ctx) {
    if (servePage(ctx)) return;
    if (!ctx.path.startsWith('/~/media-suite/music/')) return;
    const command = ctx.path.slice('/~/media-suite/music/'.length);
    if (!['GET', 'POST'].includes(ctx.method)) return send(ctx, 405, { error: 'Unsupported method' });
    if (!canRead(ctx)) return send(ctx, 403, { error: 'HFS login required' });
    if (ctx.method === 'POST') {
      if (ctx.get('x-hfs-anti-csrf') !== '1') return send(ctx, 403, { error: 'CSRF header missing' });
      const origin = ctx.get('origin');
      if (origin) { try { if (new URL(origin).host !== ctx.host) return send(ctx, 403, { error: 'Origin mismatch' }); } catch { return send(ctx, 403, { error: 'Origin mismatch' }); } }
    }

    if (command === 'catalog' && ctx.method === 'GET') {
      const admin = isAdmin(ctx);
      const list = [...albums.values()].filter(a => admin || !a.hidden).map(({ key, coverFile, pictureTrack, albumDir, ...a }) => ({
        ...a, dir: albumDir, cover: haveCover.has(a.id) || !!coverFile, cv: coverVer.get(a.id) || 0,
        ...(admin ? { folder: decodeText(albumDir), coverSource: haveCover.has(a.id) ? (db.covers?.[a.id]?.custom ? 'yours' : coverFile ? 'folder' : pictureTrack ? 'embedded' : 'online') : coverFile ? 'folder' : '' } : {}),
      }));
      return send(ctx, 200, { albums: list, admin, page: pageBase() + '/', scannedAt: db.scannedAt, scanning, progress: scanProgress, error: lastError, tags: tools.probe || !tools.checked });
    }
    if (command === 'status' && ctx.method === 'GET') {
      if (query(ctx, 'tools') && isAdmin(ctx)) await checkTools(); // the status page asks for a fresh look
      return send(ctx, 200, { page: pageBase() + '/', scanning, progress: scanProgress, scannedAt: db.scannedAt, error: lastError, albums: albums.size, tracks: Object.keys(db.tracks).length, covers: haveCover.size, coversQueued: coverQueue.length, tagsFromFiles: tools.probe, ffmpeg: tools.ffmpeg, webp: tools.webp, toolError: tools.error });
    }
    if (command === 'cover' && ctx.method === 'GET') {
      const id = String(query(ctx, 'id') || '');
      const a = /^[0-9a-f]{20}$/.test(id) ? albums.get(id) : null;
      if (!a) return send(ctx, 404, { error: 'No such album' });
      let file = haveCover.has(id) ? coverPath(id) : null;
      if (!file && a.coverFile) { try { file = await sourceOf(a.coverFile); } catch {} if (!coverQueue.includes(id)) { coverQueue.unshift(id); if (!coverRunning) runCovers(); } }
      if (!file) return send(ctx, 404, { error: 'No cover yet' });
      ctx.status = 200;
      ctx.type = /\.webp$/i.test(file) ? 'image/webp' : /\.png$/i.test(file) ? 'image/png' : 'image/jpeg';
      ctx.set('cache-control', query(ctx, 'v') ? 'private, max-age=31536000, immutable' : 'private, max-age=300');
      ctx.body = fs.createReadStream(file); ctx.stop(); return;
    }
    if (command === 'gone' && ctx.method === 'POST') { // the page couldn't play these: drop the ones whose file is really gone
      let input; try { input = await readBody(ctx); } catch { return send(ctx, 400, { error: 'Invalid request' }); }
      const files = (Array.isArray(input.files) ? input.files : []).filter(f => typeof f === 'string' && safePath(f)).slice(0, 500);
      return send(ctx, 200, { removed: await dropMissing(files) });
    }
    if (['album-edit', 'cover-upload', 'cover-reset'].includes(command) && ctx.method === 'POST') {
      if (!isAdmin(ctx)) return send(ctx, 403, { error: 'Only accounts that can edit the library can do this (see the plugin settings)' });
      const id = String(query(ctx, 'id') || '');
      const a = /^[0-9a-f]{20}$/.test(id) ? albums.get(id) : null;
      if (!a) return send(ctx, 404, { error: 'No such album' });
      if (command === 'album-edit') {
        let input; try { input = await readBody(ctx); } catch { return send(ctx, 400, { error: 'Invalid request' }); }
        const clean = v => String(v ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200);
        const edit = { ...(db.edits?.[id] || {}) };
        for (const k of ['title', 'artist', 'genre']) if (k in input) { const v = clean(input[k]); if (v) edit[k] = v; else delete edit[k]; }
        if ('year' in input) { const y = Number(input.year); if (Number.isInteger(y) && y >= 1800 && y <= 2100) edit.year = y; else delete edit.year; }
        if ('hidden' in input) { if (input.hidden) edit.hidden = true; else delete edit.hidden; }
        db.edits = db.edits || {};
        if (Object.keys(edit).length) db.edits[id] = edit; else delete db.edits[id];
        rebuild(); writeNow();
        return send(ctx, 200, { ok: true });
      }
      if (command === 'cover-upload') {
        const chunks = []; let size = 0;
        for await (const c of ctx.req) { size += c.length; if (size > 15e6) return send(ctx, 413, { error: 'Image too large (15 MB max)' }); chunks.push(c); }
        const buf = Buffer.concat(chunks);
        const isImage = (buf[0] === 0xff && buf[1] === 0xd8) || buf.slice(0, 4).toString('hex') === '89504e47' || (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP');
        if (!isImage) return send(ctx, 400, { error: 'Use a JPEG, PNG or WebP image' });
        try { await saveImage(id, buf, true); } catch (e) { return send(ctx, 500, { error: 'Could not use that image: ' + e.message }); }
        db.covers[id] = { custom: true, at: Date.now() }; rebuild(); writeNow();
        return send(ctx, 200, { ok: true });
      }
      // cover-reset: forget the current cover and look again (folder → embedded → online)
      dropCover(id); delete db.covers[id]; rebuild(); writeNow();
      coverQueue.unshift(id); if (!coverRunning) runCovers();
      return send(ctx, 200, { ok: true });
    }
    if (command === 'scan' && ctx.method === 'POST') {
      if (!isAdmin(ctx)) return send(ctx, 403, { error: 'Only accounts that can edit the library can do this (see the plugin settings)' });
      if (!scanning) runScan().catch(() => {});
      return send(ctx, 200, { ok: true, scanning: true });
    }
    return send(ctx, 404, { error: 'Unknown endpoint' });
  }

  return {
    middleware: route,
    unload() { stopped = true; clearInterval(scheduler); clearTimeout(firstScan); clearTimeout(startCovers); writeNow(); },
  };
};
})();
