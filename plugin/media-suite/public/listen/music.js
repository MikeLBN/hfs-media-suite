/* the music page — albums, filters, and a player that plays here, in this browser */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const API = '/~/media-suite/music/';
  const E = {
    albums: $('#albums'), status: $('#status'), error: $('#error'), search: $('#search'), sort: $('#sort'), chips: $('#chips'),
    panel: $('#filterPanel'), toggle: $('#filterToggle'), count: $('#filterCount'), sentinel: $('#sentinel'),
    fArtist: $('#fArtist'), fGenre: $('#fGenre'), fFrom: $('#fYearFrom'), fTo: $('#fYearTo'), fFormat: $('#fFormat'), fQuality: $('#fQuality'),
    dialog: $('#album'), player: $('#player'), audio: $('#audio'), manage: $('#manage'),
  };
  const store = {
    get(k, d) { try { const v = localStorage.getItem('media-suite:music:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('media-suite:music:' + k, JSON.stringify(v)); } catch {} },
  };

  async function req(endpoint, body) {
    const r = await fetch(API + endpoint, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: body === undefined ? { accept: 'application/json' } : { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw Error(j.error || 'HTTP ' + r.status);
    return j;
  }
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const icon = paths => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = paths; return s; };
  const NOTE_ICON = '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>';
  const PLAY_ICON = '<path class="solid" d="M8 5v14l11-7z"/>';
  const norm = s => String(s || '').normalize('NFKD').toLowerCase().replace(/[̀-ͯ]/g, '');
  const clock = s => { if (!(s >= 0)) return ''; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
  const long = s => { if (s < 60) return clock(s); const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
  const tracksText = n => `${n} track${n === 1 ? '' : 's'}`;
  const coverUrl = a => `${API}cover?id=${a.id}&v=${a.cv || 0}`;
  const shuffled = arr => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const FORMAT = { flac: 'flac', alac: 'alac', mp3: 'mp3', aac: 'aac', vorbis: 'ogg', opus: 'opus', wavpack: 'wavpack', ape: 'ape', wmav2: 'wma', wmapro: 'wma', dsd_lsbf: 'dsd', dsd_msbf: 'dsd', dsd_lsbf_planar: 'dsd', dsd_msbf_planar: 'dsd' };
  const fmtName = c => FORMAT[c] || (/^pcm/.test(c) ? 'wav' : c || '?');
  /* quality, from what ffprobe read: lossless shows bit depth / sample rate, lossy shows bitrate */
  const LOSSLESS = new Set(['flac', 'alac', 'wav', 'aiff', 'wavpack', 'ape', 'dsd']);
  const khz = r => (Math.round(r / 100) / 10).toString(); // 44100 → 44.1, 96000 → 96
  function quality(t) {
    const f = fmtName(t.c);
    if (f === 'dsd') return { label: 'dsd', tier: 'hires', fmt: f };
    if (LOSSLESS.has(f)) {
      const bits = t.b || null, rate = t.r || null;
      const hires = (bits || 16) > 16 || (rate || 44100) > 48000;
      const spec = bits && rate ? `${bits}/${khz(rate)}` : rate ? `${khz(rate)} kHz` : '';
      return { label: [f, spec].filter(Boolean).join(' '), spec, tier: hires ? 'hires' : 'lossless', fmt: f, bits, rate };
    }
    const kbps = nominal(t.k);
    return { label: [f, kbps ? `${kbps} kbps` : ''].filter(Boolean).join(' '), spec: kbps ? `${kbps} kbps` : '', tier: 'lossy', fmt: f, kbps };
  }
  // 322 → 320, 193 → 192: whole-file bitrates include tags and pictures; snap to the usual encoder settings
  const NOMINAL = [32, 48, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const nominal = k => { if (!k) return null; const n = NOMINAL.find(v => Math.abs(v - k) / v <= .04); return n || Math.round(k); };
  function albumQuality(a) {
    if (a._q) return a._q;
    const qs = a.tracks.map(quality);
    const tier = qs.some(q => q.tier === 'lossy') ? 'lossy' : qs.some(q => q.tier === 'hires') ? 'hires' : 'lossless';
    // one description per format: "flac 24/96", "mp3 192–320 kbps", "flac up to 24/96 · mp3 320 kbps"
    const parts = [...new Set(qs.map(q => q.fmt))].map(fmt => {
      const group = qs.filter(q => q.fmt === fmt);
      if (group[0].tier === 'lossy') {
        const k = group.map(q => q.kbps).filter(Boolean), lo = Math.min(...k), hi = Math.max(...k);
        return fmt + (k.length ? ` ${lo === hi ? lo : `${lo}–${hi}`} kbps` : '');
      }
      const specs = [...new Set(group.map(q => q.spec).filter(Boolean))];
      const best = group.reduce((m, q) => ((q.bits || 16) * 1e6 + (q.rate || 0) > (m.bits || 16) * 1e6 + (m.rate || 0) ? q : m), group[0]);
      return fmt + (specs.length === 1 ? ' ' + specs[0] : specs.length > 1 ? ` up to ${best.spec}` : '');
    });
    return (a._q = { tier, label: parts.join(' · ') });
  }
  const tierName = { hires: 'hi-res', lossless: 'lossless', lossy: '' };

  /* ---------- catalog ---------- */
  let everything = [], albums = [], byId = new Map(), byFile = new Map(), admin = false, loaded = false;
  let visible = [], shown = 0, view = store.get('view', {}).view || 'albums';
  let tree = null, folderPath = store.get('view', {}).folder || '';
  function coverImg(a, cls) {
    if (!a?.cover) return icon(NOTE_ICON);
    const img = el('img', cls); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.src = coverUrl(a);
    img.addEventListener('error', () => img.replaceWith(icon(NOTE_ICON)), { once: true });
    return img;
  }
  function index(list) {
    everything = list;
    albums = list.filter(a => !a.hidden); // hidden albums only show up under "manage"
    byId = new Map(list.map(a => [a.id, a]));
    byFile = new Map();
    for (const a of list) {
      delete a._q;
      a.search = norm([a.title, a.artist, a.year, ...a.genres, ...a.tracks.flatMap(t => [t.t, t.a])].join(' '));
      a.trackArtists = [...new Set(a.tracks.map(t => t.a))];
      a.tracks.forEach((t, i) => { t.search = norm([t.t, t.a, a.title, a.artist].join(' ')); byFile.set(t.f, { album: a, i }); });
    }
    buildFacets();
    buildTree();
  }

  /* ---------- folders: the library as it sits on disk ---------- */
  const dec = s => { try { return decodeURIComponent(s); } catch { return s; } };
  const natural = (x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
  function buildTree() {
    tree = { name: '', path: '/', dirs: new Map(), files: [], total: 0, cover: null };
    for (const a of everything) for (const t of a.tracks) {
      const parts = t.f.split('/').filter(Boolean); parts.pop();
      let node = tree; node.total++;
      for (const seg of parts) {
        if (!node.dirs.has(seg)) node.dirs.set(seg, { name: dec(seg), path: node.path + seg + '/', dirs: new Map(), files: [], total: 0, cover: null });
        node = node.dirs.get(seg); node.total++;
        if (!node.cover && a.cover) node.cover = a;
        node.added = Math.max(node.added || 0, a.added || 0);
      }
      node.files.push(t.f);
    }
  }
  function nodeAt(p) { let n = tree; for (const seg of String(p).split('/').filter(Boolean)) { n = n?.dirs.get(seg); if (!n) return null; } return n; }
  const fileName = f => dec(f.split('/').pop());
  const filesHere = n => [...n.files].sort((x, y) => folderSort === 'name-desc' ? natural(fileName(y), fileName(x)) : natural(fileName(x), fileName(y)));
  const FOLDER_SORTS = {
    name: (x, y) => natural(x.name, y.name),
    'name-desc': (x, y) => natural(y.name, x.name),
    added: (x, y) => (y.added || 0) - (x.added || 0) || natural(x.name, y.name),
    size: (x, y) => y.total - x.total || natural(x.name, y.name),
  };
  let folderSort = store.get('view', {}).folderSort || 'name';
  const subDirs = n => [...n.dirs.values()].sort(FOLDER_SORTS[folderSort] || FOLDER_SORTS.name);
  const allFiles = n => [...filesHere(n), ...subDirs(n).flatMap(allFiles)]; // a folder, then its subfolders, in name order
  function startFolder() { // skip the single top folder (/music/) so the list opens on what's inside it
    let n = tree;
    while (n.dirs.size === 1 && !n.files.length) n = [...n.dirs.values()][0];
    return n.path;
  }
  const folderIcon = () => icon('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>');
  function folderRow(n) {
    const li = el('li', 'folder-row');
    const open = el('div', 'f-open'); open.setAttribute('role', 'button'); open.tabIndex = 0; open.setAttribute('aria-label', `Open folder ${n.name}`);
    const ic = el('span', 'f-icon'); ic.append(n.cover && !n.files.length && n.dirs.size ? folderIcon() : n.cover ? coverImg(n.cover) : folderIcon());
    const name = el('span', 'f-name'); const subs = n.dirs.size;
    name.append(el('strong', null, n.name), el('span', null, [tracksText(n.total).replace('track', 'song'), subs ? `${subs} folder${subs === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')));
    open.append(ic, name);
    const go = () => { folderPath = n.path; E.search.value = ''; render(); window.scrollTo({ top: 0 }); };
    open.addEventListener('click', go);
    open.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    const play = el('button', 'f-btn'); play.type = 'button'; play.title = 'play folder'; play.setAttribute('aria-label', `Play folder ${n.name}`); play.append(icon(PLAY_ICON));
    play.addEventListener('click', () => playTracks(allFiles(n), 0));
    const plus = el('button', 'f-btn'); plus.type = 'button'; plus.title = 'add to queue'; plus.setAttribute('aria-label', `Add folder ${n.name} to the queue`); plus.append(icon('<path d="M12 5v14M5 12h14"/>'));
    plus.addEventListener('click', () => addToQueue(allFiles(n)));
    li.append(open, play, plus);
    return li;
  }
  function renderFolders() {
    if (!folderPath || !nodeAt(folderPath)) folderPath = startFolder();
    const n = nodeAt(folderPath), q = query();
    const wrap = el('div', 'folder-view');
    if (q.length) { // search: folders anywhere whose path matches
      const hits = [];
      const walk = d => { for (const c of d.dirs.values()) { if (q.every(w => norm(dec(c.path)).includes(w))) hits.push(c); if (hits.length < 300) walk(c); } };
      walk(tree);
      E.status.textContent = `${hits.length} folders`;
      const ul = el('ul', 'folder-list'); hits.slice(0, 300).forEach(h => { const r = folderRow(h); r.querySelector('.f-name span').textContent = dec(h.path); ul.append(r); });
      wrap.append(hits.length ? ul : el('p', 'empty', 'no folder matches'));
      E.albums.append(wrap); return;
    }
    // path crumbs + actions for this folder
    const head = el('div', 'folder-head'), crumbs = el('nav', 'folder-path'); crumbs.setAttribute('aria-label', 'Folder');
    const segs = folderPath.split('/').filter(Boolean); let acc = '/';
    const top = startFolder();
    segs.forEach((seg, i) => {
      acc += seg + '/';
      if (acc.length < top.length) return; // above the library's own top folder
      const p = acc, last = i === segs.length - 1;
      if (acc !== top) crumbs.append(el('span', 'sep', '/'));
      if (last) crumbs.append(el('span', 'here', dec(seg)));
      else { const b = el('button', null, dec(seg)); b.type = 'button'; b.addEventListener('click', () => { folderPath = p; render(); }); crumbs.append(b); }
    });
    const files = allFiles(n);
    const actions = el('div', 'folder-actions');
    actions.append(el('span', 'count', tracksText(files.length).replace('track', 'song')));
    const mk = (label, fn, primary) => { const b = el('button', 'btn' + (primary ? ' primary' : ''), label); b.type = 'button'; b.addEventListener('click', fn); return b; };
    if (files.length) actions.append(mk('play', () => playTracks(files, 0), true), mk('shuffle', () => playTracks(shuffled(files), 0)), mk('add to queue', () => addToQueue(files)));
    head.append(crumbs, actions); wrap.append(head);
    const dirs = subDirs(n);
    if (dirs.length) { const ul = el('ul', 'folder-list'); dirs.forEach(d => ul.append(folderRow(d))); wrap.append(ul); }
    const here = filesHere(n).map(f => { const x = byFile.get(f); return x ? { t: x.album.tracks[x.i], a: x.album } : null; }).filter(Boolean);
    if (here.length) {
      if (dirs.length) wrap.append(el('p', 'folder-songs-title', 'songs in this folder'));
      const ul = el('ul', 'song-list'); here.forEach((x, i) => ul.append(songRow(x, i, here))); wrap.append(ul);
    }
    if (!dirs.length && !here.length) wrap.append(el('p', 'empty', 'empty folder'));
    E.status.textContent = '';
    E.albums.append(wrap);
    markPlaying();
  }

  async function loadCatalog() {
    try {
      const data = await req('catalog');
      admin = !!data.admin;
      index(data.albums || []);
      loaded = true;
      const deep = location.hash.match(/^#album\/([0-9a-f]{20})$/); // from the /media home page
      if (deep) { history.replaceState(null, '', location.pathname); const a = byId.get(deep[1]); if (a) openAlbum(a); }
      if (admin && location.hash === '#manage' && !E.manage.open) { history.replaceState(null, '', location.pathname); E.manage.showModal(); renderManage(); } // from the status page
      E.error.hidden = !data.error; E.error.textContent = data.error || '';
      lastScan = data.scannedAt || lastScan;
      render();
      pruneQueue();
      restoreQueue();
      updateAttention();
      if (data.scanning) { E.status.textContent = `scanning… ${data.progress || ''}`; setTimeout(loadCatalog, 4000); }
      if (openId && E.dialog.open) { const a = byId.get(openId); if (a) openAlbum(a, true); }
      if (E.manage.open) renderManage();
    } catch (e) { E.status.textContent = ''; E.error.hidden = false; E.error.textContent = e.message === 'HFS login required' ? 'log in to HFS to see the music library' : e.message; }
  }

  /* ---------- filters ---------- */
  const filters = { artist: '', genre: '', from: '', to: '', quality: '', format: '' };
  /* quality filter: what an album meets, judged by its weakest track */
  const QUALITY = [['hires', 'hi-res'], ['lossless', 'lossless'], ['cd', 'cd quality (16-bit)'], ['k320', '320 kbps'], ['k256', '256 kbps or better'], ['k192', '192 kbps or better'], ['low', 'below 192 kbps']];
  const QUALITY_NAME = Object.fromEntries(QUALITY);
  function qualityKeys(a) {
    if (a._qk) return a._qk;
    const qs = a.tracks.map(quality), keys = new Set();
    if (qs.length && qs.every(q => q.tier !== 'lossy')) { keys.add('lossless'); keys.add(qs.every(q => q.tier === 'hires') ? 'hires' : 'cd'); }
    else if (qs.length) {
      const k = Math.min(...qs.map(q => q.tier === 'lossy' ? q.kbps || 0 : 9999));
      if (k >= 320) keys.add('k320'); if (k >= 256) keys.add('k256'); if (k >= 192) keys.add('k192'); else keys.add('low');
    }
    return (a._qk = keys);
  }
  function fillSelect(sel, values, label = v => v) {
    const keep = sel.value;
    sel.replaceChildren(new Option('any', ''), ...values.map(v => new Option(label(v), v)));
    sel.value = values.map(String).includes(keep) ? keep : '';
  }
  function buildFacets() {
    const artists = new Map(), genres = new Map(), years = new Set(), formats = new Map();
    for (const a of albums) {
      for (const n of new Set([a.artist, ...a.trackArtists])) if (n && n !== 'Various Artists') artists.set(n, (artists.get(n) || 0) + 1);
      for (const g of a.genres) genres.set(g, (genres.get(g) || 0) + 1);
      if (a.year) years.add(a.year);
      for (const f of a.formats) formats.set(fmtName(f), (formats.get(fmtName(f)) || 0) + 1);
    }
    const artistNames = [...artists.keys()].sort((x, y) => x.localeCompare(y));
    $('#artistList').replaceChildren(...artistNames.map(n => new Option(n)));
    $('#genreList').replaceChildren(...[...genres.keys()].sort().map(n => new Option(n)));
    fillSelect(E.fGenre, [...genres.keys()].sort((x, y) => x.localeCompare(y)), g => g.toLowerCase());
    const ys = [...years].sort((x, y) => y - x);
    fillSelect(E.fFrom, ys.map(String)); fillSelect(E.fTo, ys.map(String));
    fillSelect(E.fFormat, [...formats.keys()].sort());
    const present = new Set(albums.flatMap(a => [...qualityKeys(a)]));
    fillSelect(E.fQuality, QUALITY.map(([k]) => k).filter(k => present.has(k)), k => QUALITY_NAME[k]);
  }
  const isArtist = (a, who) => norm(a.artist) === who || a.trackArtists.some(n => norm(n) === who);
  function albumMatches(a, q, ignoreArtist) {
    if (!ignoreArtist && filters.artist && !isArtist(a, norm(filters.artist))) return false;
    if (filters.genre && !a.genres.includes(filters.genre)) return false;
    if (filters.from && !(a.year >= Number(filters.from))) return false;
    if (filters.to && !(a.year && a.year <= Number(filters.to))) return false;
    if (filters.quality && !qualityKeys(a).has(filters.quality)) return false;
    if (filters.format && !a.formats.some(f => fmtName(f) === filters.format)) return false;
    return !q.length || q.every(w => a.search.includes(w));
  }
  const byArtist = (x, y) => String(x).localeCompare(String(y), undefined, { sensitivity: 'base', numeric: true });
  const sorters = {
    artist: (x, y) => byArtist(x.artist, y.artist) || (x.year || 0) - (y.year || 0) || byArtist(x.title, y.title),
    title: (x, y) => byArtist(x.title, y.title),
    year: (x, y) => (y.year || 0) - (x.year || 0) || byArtist(x.artist, y.artist),
    added: (x, y) => (y.added || 0) - (x.added || 0),
  };
  const query = () => norm(E.search.value).split(/\s+/).filter(Boolean);
  const filtering = () => Object.values(filters).some(Boolean) || query().length > 0;

  // what "shuffle" and the songs view work with: tracks of the matching albums (only the picked artist's, if one is picked)
  function matchingTracks() {
    const q = query(), who = norm(filters.artist);
    const out = [];
    for (const a of albums) {
      if (!albumMatches(a, [], false)) continue;
      for (const t of a.tracks) {
        if (who && norm(t.a) !== who && norm(a.artist) !== who) continue;
        if (q.length && !q.every(w => t.search.includes(w))) continue;
        out.push({ t, a });
      }
    }
    return out;
  }
  const songSorters = {
    artist: (x, y) => byArtist(x.t.a, y.t.a) || (x.a.year || 0) - (y.a.year || 0) || byArtist(x.a.title, y.a.title) || (x.t.d || 1) - (y.t.d || 1) || (x.t.n || 0) - (y.t.n || 0),
    title: (x, y) => byArtist(x.t.t, y.t.t),
    year: (x, y) => (y.a.year || 0) - (x.a.year || 0) || songSorters.artist(x, y),
    added: (x, y) => (y.a.added || 0) - (x.a.added || 0) || songSorters.artist(x, y),
  };

  const SORT_OPTIONS = {
    library: [['artist', 'artist a–z'], ['title', 'album a–z'], ['year', 'newest year'], ['added', 'recently added']],
    folders: [['name', 'name a–z'], ['name-desc', 'name z–a'], ['added', 'recently added'], ['size', 'most songs']],
  };
  let librarySort = store.get('view', {}).sort || 'artist';
  function syncSortMenu() {
    const kind = view === 'folders' ? 'folders' : 'library';
    if (E.sort.dataset.kind !== kind) {
      E.sort.dataset.kind = kind;
      E.sort.replaceChildren(...SORT_OPTIONS[kind].map(([v, label]) => new Option(label, v)));
    }
    E.sort.value = kind === 'folders' ? folderSort : librarySort;
  }
  function render() {
    if (!loaded) return;
    syncSortMenu();
    const q = query(), sort = librarySort;
    for (const b of document.querySelectorAll('.views button')) b.setAttribute('aria-selected', String(b.dataset.view === view));
    E.albums.className = view === 'artists' ? 'artist-grid' : view === 'songs' ? 'song-list' : view === 'folders' ? '' : 'album-grid';
    E.albums.replaceChildren(); E.albums.removeAttribute('aria-busy'); shown = 0;
    document.body.dataset.view = view;
    if (view === 'folders') {
      visible = [];
      renderFolders();
      renderChips();
      $('#shuffleAll').hidden = true;
      $('#crumbArtist').hidden = true;
      store.set('view', { sort, view, folder: folderPath, folderSort });
      return;
    }
    if (view === 'artists') {
      const map = new Map();
      for (const a of albums) {
        if (!albumMatches(a, q, true)) continue;
        for (const name of new Set([a.artist, ...a.trackArtists])) {
          if (!name || name === 'Various Artists' || name === 'unknown artist') continue;
          const k = norm(name);
          if (!map.has(k)) map.set(k, { name, albums: new Set(), songs: 0, cover: null });
          const x = map.get(k);
          if (norm(a.artist) === k) { x.albums.add(a.id); if (!x.cover && a.cover && !a.singles) x.cover = a; }
          x.songs += a.tracks.filter(t => norm(t.a) === k || norm(a.artist) === k).length;
          if (!x.cover && a.cover) x.cover = a;
        }
      }
      visible = [...map.values()].sort((x, y) => byArtist(x.name, y.name));
      E.status.textContent = `${visible.length} artists`;
    } else if (view === 'songs') {
      visible = matchingTracks().sort(songSorters[sort] || songSorters.artist);
      E.status.textContent = `${visible.length} songs`;
      E.albums.append(songHead());
    } else {
      visible = albums.filter(a => albumMatches(a, q, false)).sort(sorters[sort] || sorters.artist);
      E.status.textContent = filtering() ? `${visible.length} of ${albums.length} albums` : `${albums.length} albums · ${albums.reduce((n, a) => n + a.tracks.length, 0)} tracks`;
    }
    if (!visible.length) E.albums.append(el('p', 'empty', everything.length ? 'nothing matches' : 'no music yet — open "manage" to scan the library'));
    appendMore();
    renderChips();
    $('#shuffleAll').hidden = !visible.length || view === 'artists';
    $('#shuffleLabel').textContent = filtering() ? 'shuffle these' : 'shuffle all';
    $('#crumbArtist').hidden = !filters.artist; $('#crumbArtist').textContent = '/' + filters.artist.toLowerCase();
    store.set('view', { sort, view, folder: folderPath, folderSort });
  }
  function appendMore() {
    const step = view === 'songs' ? 150 : 60;
    const frag = document.createDocumentFragment();
    const end = Math.min(visible.length, shown + step);
    for (let i = shown; i < end; i++) {
      try { frag.append(view === 'artists' ? artistCard(visible[i]) : view === 'songs' ? songRow(visible[i], i) : card(visible[i])); }
      catch (e) { console.warn('skipped one entry', e); } // one odd entry must never stop the rest from showing
    }
    shown = end;
    E.albums.append(frag);
    markPlaying();
    requestAnimationFrame(fillScreen);
  }
  // keep adding while the end of the list is within ~1.5 screens; checked after every batch and on every scroll
  function fillScreen() {
    if (shown >= visible.length) return;
    if (E.sentinel.getBoundingClientRect().top < innerHeight * 2.5) appendMore();
  }
  addEventListener('scroll', fillScreen, { passive: true });
  addEventListener('resize', fillScreen, { passive: true });
  function card(a) {
    const c = el('article', 'album-card' + (a.hidden ? ' hidden-album' : '')); c.dataset.id = a.id;
    const open = el('button', 'album-open'); open.type = 'button';
    const cover = el('span', 'cover'); cover.append(coverImg(a));
    const aq = albumQuality(a);
    if (aq.label && !/^\?/.test(aq.label)) cover.append(el('span', 'format q-' + aq.tier, aq.label)); // quality on the cover, like /media
    const sub = el('span', 'album-sub', a.singles ? tracksText(a.tracks.length) : [a.artist, a.year].filter(Boolean).join(' · '));
    open.append(cover, el('span', 'album-name', a.singles ? `${a.artist} · singles` : a.title), sub);
    open.addEventListener('click', () => openAlbum(a));
    const hit = el('span', 'card-hit');
    const play = el('button', 'card-play'); play.type = 'button'; play.setAttribute('aria-label', `Play ${a.title}`); play.append(icon(PLAY_ICON));
    play.addEventListener('click', () => playTracks(a.tracks.map(t => t.f), 0));
    hit.append(play);
    c.append(open, hit);
    return c;
  }
  function artistCard(x) {
    const b = el('button', 'artist-card'); b.type = 'button';
    const cover = el('span', 'cover'); cover.append(coverImg(x.cover));
    const n = x.albums.size;
    b.append(cover, el('strong', null, x.name), el('span', null, [n ? `${n} album${n === 1 ? '' : 's'}` : '', `${x.songs} song${x.songs === 1 ? '' : 's'}`].filter(Boolean).join(' · ')));
    b.addEventListener('click', () => { view = 'albums'; setFilter('artist', x.name); });
    return b;
  }
  function songHead() {
    const h = el('li', 'song head');
    h.append(el('span'), el('span', null, 'title'), el('span', null, 'artist'), el('span', null, 'album'), el('span', 's-q', 'quality'), el('span', 'len', 'time'), el('span'));
    return h;
  }
  function songRow({ t, a }, i, list = visible) {
    const li = el('li', 'song'); li.dataset.file = t.f;
    const c = el('span', 's-cover'); c.append(coverImg(a));
    const title = el('span', 's-title'); title.append(document.createTextNode(t.t), el('small', null, [t.a, a.singles ? '' : a.title].filter(Boolean).join(' · ')));
    title.title = t.t;
    title.addEventListener('click', () => { // play from here: this song and the rest of the list (up to 500)
      const files = list.slice(i).map(x => x.t.f);
      playTracks(files, 0, true);
    });
    const artist = el('button', 's-link s-artist', t.a); artist.type = 'button';
    artist.addEventListener('click', () => setFilter('artist', t.a));
    const album = el('button', 's-link s-album', a.singles ? 'singles' : a.title); album.type = 'button';
    album.addEventListener('click', () => openAlbum(a));
    const plus = el('button', 'add-one'); plus.type = 'button'; plus.title = 'add to queue'; plus.setAttribute('aria-label', `Add ${t.t} to the queue`);
    plus.append(icon('<path d="M12 5v14M5 12h14"/>'));
    plus.addEventListener('click', () => addToQueue([t.f]));
    li.append(c, title, artist, album, el('span', 's-q', quality(t).label), el('span', 'len', clock(t.s)), plus);
    return li;
  }
  function renderChips() {
    const labels = { artist: 'artist', genre: 'genre', from: 'from', to: 'to', quality: 'quality', format: 'format' };
    E.chips.replaceChildren(...Object.entries(filters).filter(([, v]) => v).map(([k, v]) => {
      const b = el('button', 'chip'); b.type = 'button';
      b.append(el('span', null, labels[k]), document.createTextNode(k === 'quality' ? QUALITY_NAME[v] || v : String(v).toLowerCase()), icon('<path d="M6 6l12 12M18 6 6 18"/>'));
      b.setAttribute('aria-label', `Remove ${labels[k]} filter`);
      b.addEventListener('click', () => { setFilter(k, ''); });
      return b;
    }));
    const n = Object.values(filters).filter(Boolean).length;
    E.count.hidden = !n; E.count.textContent = n;
  }
  function setFilter(k, v) {
    filters[k] = v;
    ({ artist: E.fArtist, genre: E.fGenre, from: E.fFrom, to: E.fTo, quality: E.fQuality, format: E.fFormat })[k].value = v;
    if (k === 'artist' && v && view === 'artists') view = 'albums';
    render(); window.scrollTo({ top: 0 });
  }
  for (const b of document.querySelectorAll('.views button')) b.addEventListener('click', () => { view = b.dataset.view; render(); window.scrollTo({ top: 0 }); });
  /* the filter panel lives above the list; opened while scrolled down, it floats under the sticky top bar instead */
  function placeFilterPanel(panel, toggle) {
    panel.classList.remove('floating'); panel.style.cssText = '';
    if (panel.hidden) return;
    const bar = document.querySelector('.topbar').getBoundingClientRect(), r = panel.getBoundingClientRect();
    if (r.top >= bar.bottom) return; // its own spot is on screen
    panel.classList.add('floating');
    Object.assign(panel.style, { top: bar.bottom + 8 + 'px', left: r.left + 'px', width: r.width + 'px', maxHeight: `calc(100vh - ${bar.bottom + 24}px)` });
  }
  function closeFloatingPanel(panel, toggle) { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); placeFilterPanel(panel, toggle); }
  function watchFloatingPanel(panel, toggle) {
    document.addEventListener('pointerdown', e => { if (panel.classList.contains('floating') && !panel.contains(e.target) && !toggle.contains(e.target)) closeFloatingPanel(panel, toggle); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel.classList.contains('floating')) { closeFloatingPanel(panel, toggle); toggle.focus(); } });
    addEventListener('resize', () => placeFilterPanel(panel, toggle));
    addEventListener('scroll', () => { if (panel.classList.contains('floating') && scrollY < 4) placeFilterPanel(panel, toggle); }, { passive: true }); // back at the top: settle into its place
  }
  E.toggle.addEventListener('click', () => { E.panel.hidden = !E.panel.hidden; E.toggle.setAttribute('aria-expanded', String(!E.panel.hidden)); placeFilterPanel(E.panel, E.toggle); });
  watchFloatingPanel(E.panel, E.toggle);
  for (const [k, input] of [['genre', E.fGenre], ['from', E.fFrom], ['to', E.fTo], ['quality', E.fQuality], ['format', E.fFormat]]) input.addEventListener('change', () => { filters[k] = input.value; render(); });
  E.fArtist.addEventListener('change', () => { filters.artist = E.fArtist.value.trim(); if (filters.artist && view === 'artists') view = 'albums'; render(); });
  E.fArtist.addEventListener('input', () => { if (!E.fArtist.value) { filters.artist = ''; render(); } });
  $('#clearFilters').addEventListener('click', () => { for (const k of Object.keys(filters)) setFilter(k, ''); E.search.value = ''; render(); });
  let searchTimer; E.search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(render, 120); });
  E.sort.addEventListener('change', () => { if (view === 'folders') folderSort = E.sort.value; else librarySort = E.sort.value; render(); });
  $('#crumbMusic').addEventListener('click', e => { e.preventDefault(); for (const k of Object.keys(filters)) filters[k] = ''; for (const i of [E.fArtist, E.fGenre, E.fFrom, E.fTo, E.fQuality, E.fFormat]) i.value = ''; E.search.value = ''; view = 'albums'; render(); });
  $('#shuffleAll').addEventListener('click', () => playTracks(shuffled(matchingTracks().map(x => x.t.f)), 0));
  addEventListener('scroll', () => document.documentElement.classList.toggle('scrolled', scrollY > 4), { passive: true });

  /* ---------- album view ---------- */
  let openId = null;
  function openAlbum(a, refresh) {
    const keepScroll = refresh ? E.dialog.scrollTop : 0;
    openId = a.id;
    $('#albumFolder').hidden = !a.dir || a.singles; if (a.dir) $('#albumFolder').href = a.dir; // the album's folder in HFS
    $('#albumCover').replaceChildren(coverImg(a));
    $('#albumTitle').textContent = a.singles ? `${a.artist} · singles` : a.title;
    $('#albumArtist').textContent = a.artist;
    const aq = albumQuality(a);
    $('#albumFacts').textContent = [a.year, a.genres[0]?.toLowerCase(), tracksText(a.tracks.length), a.duration ? long(a.duration) : ''].filter(Boolean).join(' · ');
    const qline = $('#albumQuality'); qline.replaceChildren();
    if (tierName[aq.tier]) qline.append(el('span', 'q-badge', tierName[aq.tier]));
    qline.append(document.createTextNode(aq.label));
    if (!refresh) notice('');
    renderAlbumAdmin(a, refresh);
    const list = $('#tracklist'); list.replaceChildren();
    const discs = new Set(a.tracks.map(t => t.d || 1));
    let lastDisc = null;
    a.tracks.forEach((t, i) => {
      if (discs.size > 1 && (t.d || 1) !== lastDisc) { lastDisc = t.d || 1; list.append(el('li', 'disc', `disc ${lastDisc}`)); }
      const li = el('li', 'track'); li.dataset.file = t.f;
      if (!browserCanPlay(t) ) li.classList.add('nope');
      const row = el('div', 'track-play'); row.setAttribute('role', 'button'); row.tabIndex = 0;
      row.setAttribute('aria-label', `Play ${t.t}`);
      const name = el('span', 'name'); const strong = el('strong', null, t.t);
      if (!browserCanPlay(t)) { const tag = el('span', 'tag', fmtName(t.c)); tag.title = 'this browser can\'t play this format'; strong.append(tag); }
      name.append(strong);
      if (t.a && t.a !== a.artist) name.append(el('span', null, t.a));
      row.append(el('span', 'num', t.n ?? i + 1), name, el('span', 'tq', quality(t).label), el('span', 'len', clock(t.s)));
      const go = () => playTracks(a.tracks.map(x => x.f), i, true);
      row.addEventListener('click', go);
      row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
      const plus = el('button', 'add-one'); plus.type = 'button'; plus.title = 'add to queue'; plus.setAttribute('aria-label', `Add ${t.t} to the queue`);
      plus.append(icon('<path d="M12 5v14M5 12h14"/>'));
      plus.addEventListener('click', () => addToQueue([t.f]));
      li.append(row, plus);
      list.append(li);
    });
    markPlaying();
    if (!E.dialog.open) E.dialog.showModal();
    E.dialog.scrollTop = keepScroll;
  }
  // messages go to the album view when it's open, otherwise to a short toast above the player
  let toastTimer;
  function notice(text, warn = false) {
    if (E.dialog.open) { const n = $('#albumNotice'); n.textContent = text; n.dataset.warn = String(warn); return; }
    const t = $('#toast'); clearTimeout(toastTimer);
    if (!text) { t.hidden = true; return; }
    t.textContent = text; t.dataset.warn = String(warn); t.hidden = false;
    toastTimer = setTimeout(() => { t.hidden = true; }, warn ? 6000 : 3500);
  }

  /* ---------- managing one album (admins) ---------- */
  async function upload(endpoint, file) {
    const r = await fetch(API + endpoint, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': file.type || 'application/octet-stream', 'x-hfs-anti-csrf': '1' }, body: file });
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw Error(j.error || 'HTTP ' + r.status);
    return j;
  }
  // the album's ☰ menu holds these; the edit form opens below the album head
  const albumMenu = $('#albumMenu'), menuBtn = $('#menuBtn');
  const setMenu = open => { albumMenu.hidden = !open; menuBtn.setAttribute('aria-expanded', String(open)); };
  function renderAlbumAdmin(a, refresh) {
    $('#albumMenuWrap').hidden = !admin;
    setMenu(false);
    if (admin) window.msAccount?.into(albumMenu); else window.msAccount?.back(); // one ☰ on screen
    if (!admin) { $('#albumAdmin').hidden = true; return; }
    if (!refresh) { $('#editForm').hidden = true; $('#albumAdmin').hidden = true; }
    $('#hideToggle').textContent = a.hidden ? 'show album again' : 'hide album';
    const coverText = { yours: 'your picture', folder: 'image in the folder', embedded: 'picture inside the files', online: 'cover art archive' }[a.coverSource] || 'none yet';
    $('#adminFacts').textContent = `folder: ${a.folder || '?'} · cover: ${coverText}${a.edited ? ' · details edited here' : ''}${a.hidden ? ' · hidden' : ''}`;
    const f = $('#editForm');
    f.title.value = a.singles ? '' : a.title; f.artist.value = a.artist; f.year.value = a.year || ''; f.genre.value = a.genres[0] || '';
  }
  async function albumAction(fn, done) {
    const a = byId.get(openId); if (!a) return;
    try { await fn(a); notice(done); await loadCatalog(); }
    catch (e) { notice(e.message, true); }
  }
  menuBtn.addEventListener('click', e => { e.stopPropagation(); setMenu(albumMenu.hidden); if (!albumMenu.hidden) albumMenu.querySelector('button:not([hidden])').focus(); });
  E.dialog.addEventListener('click', e => { if (!albumMenu.hidden && !e.target.closest('.title-menu')) setMenu(false); });
  E.dialog.addEventListener('cancel', e => { if (!albumMenu.hidden) { e.preventDefault(); setMenu(false); menuBtn.focus(); } }); // Esc closes the menu first
  for (const id of ['#coverReset', '#hideToggle']) $(id).addEventListener('click', () => setMenu(false));
  $('#editToggle').addEventListener('click', () => {
    setMenu(false);
    const a = byId.get(openId); if (a) renderAlbumAdmin(a, true);
    const f = $('#editForm'); $('#albumAdmin').hidden = false; f.hidden = false; f.title.focus();
  });
  $('#editCancel').addEventListener('click', () => { $('#editForm').hidden = true; $('#albumAdmin').hidden = true; const a = byId.get(openId); if (a) renderAlbumAdmin(a, true); });
  $('#editForm').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    albumAction(a => req('album-edit?id=' + a.id, { title: f.title.value, artist: f.artist.value, year: f.year.value, genre: f.genre.value }), 'saved');
    f.hidden = true; $('#albumAdmin').hidden = true;
  });
  $('#editRevert').addEventListener('click', () => { albumAction(a => req('album-edit?id=' + a.id, { title: '', artist: '', year: '', genre: '' }), 'back to what the files say'); $('#editForm').hidden = true; $('#albumAdmin').hidden = true; });
  $('#coverFile').addEventListener('change', e => {
    const file = e.target.files[0]; e.target.value = ''; setMenu(false);
    if (file) { notice('uploading cover…'); albumAction(a => upload('cover-upload?id=' + a.id, file), 'cover changed'); }
  });
  $('#coverReset').addEventListener('click', () => {
    notice('looking for a cover…');
    albumAction(a => req('cover-reset?id=' + a.id, {}), 'looking for a cover in the folder, the files, then online — it appears in a moment');
    setTimeout(loadCatalog, 4000);
  });
  $('#hideToggle').addEventListener('click', () => albumAction(a => req('album-edit?id=' + a.id, { hidden: !a.hidden }), byId.get(openId)?.hidden ? 'album shown again' : 'album hidden — find it under manage'));
  $('#closeAlbum').addEventListener('click', () => E.dialog.close());
  E.dialog.addEventListener('click', e => { if (e.target === E.dialog) E.dialog.close(); });
  E.dialog.addEventListener('close', () => { openId = null; window.msAccount?.back(); });
  $('#albumArtist').addEventListener('click', () => { const a = byId.get(openId); E.dialog.close(); if (a) setFilter('artist', a.artist === 'Various Artists' ? '' : a.artist); });
  $('#albumPlay').addEventListener('click', () => { const a = byId.get(openId); if (a) playTracks(a.tracks.map(t => t.f), 0); });
  $('#albumShuffle').addEventListener('click', () => { const a = byId.get(openId); if (a) playTracks(shuffled(a.tracks.map(t => t.f)), 0); });
  $('#albumQueue').addEventListener('click', () => { const a = byId.get(openId); if (a) addToQueue(a.tracks.map(t => t.f)); });

  /* ---------- manage (HFS admins) ---------- */
  function issues() {
    const unknown = a => a.artist === 'unknown artist' || a.tracks.some(t => t.a === 'unknown artist');
    return [
      { key: 'cover', title: 'no cover', hint: 'add a picture, or look again', list: albums.filter(a => !a.cover && !a.singles) },
      { key: 'artist', title: 'unknown artist', hint: 'no artist in the tags or folder names', list: albums.filter(unknown) },
      { key: 'year', title: 'no year', hint: 'edit details to add one', list: albums.filter(a => !a.year && !a.singles) },
      { key: 'singles', title: 'loose songs', hint: 'files without an album, grouped by artist', list: albums.filter(a => a.singles) },
      { key: 'hidden', title: 'hidden albums', hint: 'not shown anywhere else', list: everything.filter(a => a.hidden) },
    ];
  }
  function updateAttention() {
    $('#manageBtn').hidden = !admin;
    if (!admin) return;
    const n = issues().filter(i => i.key === 'cover' || i.key === 'artist').reduce((s, i) => s + i.list.length, 0);
    $('#attentionCount').hidden = !n; $('#attentionCount').textContent = ''; $('#manageBtn').title = n ? `manage · ${n} albums need a look` : 'manage';
  }
  let scanPoll = null;
  async function renderManage() {
    let st = null; try { st = await req('status'); } catch (e) { $('#scanState').textContent = e.message; }
    if (st) {
      const when = st.scannedAt ? new Date(st.scannedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
      $('#stats').replaceChildren(...[[st.albums, 'albums'], [st.tracks, 'tracks'], [st.covers, 'covers'], [albums.reduce((n, a) => n + (a.duration || 0), 0) / 3600 | 0, 'hours of music']]
        .map(([v, label]) => { const d = el('div', 'stat'); d.append(el('b', null, String(v)), el('span', null, label)); return d; }));
      $('#scanState').textContent = st.scanning ? `scanning — ${st.progress}` : `last scan: ${when}${st.coversQueued ? ` · finding ${st.coversQueued} covers` : ''}${st.error ? ' · ' + st.error : ''}`;
      $('#rescan').disabled = st.scanning;
      const warn = $('#toolWarn');
      warn.hidden = st.tagsFromFiles !== false;
      warn.textContent = 'ffprobe not found, so tags inside the files can\'t be read — names come from folders only. set "ffmpeg executable" in the plugin settings (ffprobe must sit next to ffmpeg).';
      clearTimeout(scanPoll);
      if (st.scanning || st.coversQueued) scanPoll = setTimeout(() => { if (E.manage.open) { loadCatalog(); } }, 2000);
    }
    const box = $('#attention'); box.replaceChildren();
    const all = issues().filter(i => i.list.length);
    if (!all.length) { box.append(el('p', 'all-good', 'nothing needs attention')); return; }
    for (const i of all) {
      const d = el('details', 'issue'); if (i.key === 'cover' || i.key === 'artist') d.open = all.length < 4;
      const sum = el('summary'); sum.append(document.createTextNode(i.title), el('span', null, `${i.list.length} · ${i.hint}`));
      const ul = el('ul');
      for (const a of i.list.slice(0, 300)) {
        const li = el('li'), b = el('button'); b.type = 'button';
        const mini = el('span', 'mini'); mini.append(coverImg(a));
        const what = el('span', 'what'); what.append(el('strong', null, a.singles ? `${a.artist} · singles` : a.title), el('span', null, [a.artist, a.year, a.folder].filter(Boolean).join(' · ')));
        b.append(mini, what);
        b.addEventListener('click', () => { E.manage.close(); openAlbum(a); });
        li.append(b); ul.append(li);
      }
      d.append(sum, ul); box.append(d);
    }
  }
  $('#manageBtn').addEventListener('click', () => { E.manage.showModal(); renderManage(); });
  $('#closeManage').addEventListener('click', () => E.manage.close());
  E.manage.addEventListener('click', e => { if (e.target === E.manage) E.manage.close(); });
  E.manage.addEventListener('close', () => clearTimeout(scanPoll));
  $('#rescan').addEventListener('click', async () => {
    $('#rescan').disabled = true;
    try { await req('scan', {}); $('#scanState').textContent = 'scanning…'; setTimeout(loadCatalog, 1500); }
    catch (e) { $('#scanState').textContent = e.message; $('#rescan').disabled = false; }
  });

  /* =====================================================================
   * player: one queue, played here; or on "this pc", where MPC-HC plays it as a playlist (through the Media Suite helper)
   * ===================================================================== */
  const audio = E.audio;
  let queue = [], pos = -1;                         // device queue (track files, in play order) and the current index
  let base = [];                                    // the same tracks in their own order (what "shuffle off" goes back to)
  let shuffleOn = !!store.get('shuffle', false), repeat = store.get('repeat', 'off'); // repeat: off | all | one
  /* where to play: "here" (this browser) or "this pc" (MPC-HC on this Windows PC, through the Media Suite helper), kept in
     this browser. Through a PC's helper address, "this pc" is that PC, and it's the first choice there. */
  const WHERE_KEY = 'media-suite:where';
  const root = document.documentElement;
  const viaPc = root.classList.contains('via-pc'), pcName = root.dataset.pcName || 'the pc';
  const pcOk = () => root.classList.contains('pc-ok') && !root.classList.contains('in-app');
  const getWhere = () => { let w = null; try { w = localStorage.getItem(WHERE_KEY); } catch {} if (w === null && viaPc) w = 'pc'; return w === 'pc' && pcOk() ? 'pc' : 'here'; };
  let output = getWhere(); // 'here' | 'pc'
  function showWhere() {
    document.body.dataset.where = output;
    for (const b of document.querySelectorAll('.where-switch [data-where]')) b.setAttribute('aria-checked', String(b.dataset.where === output));
  }
  if (viaPc) for (const b of document.querySelectorAll('.where-switch [data-where=pc]')) { b.title = `play in MPC-HC on ${pcName}`; const sp = b.querySelector('span'); if (sp) sp.textContent = pcName.toLowerCase(); }
  // the helper answers on this computer's port 13580 (or, through its address, right here)
  let pcPoll = 0;
  async function checkPc() {
    if (!pcOk()) return false;
    let ok = false;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 1500);
    try {
      const r = viaPc ? await fetch('/~/media-suite-pc/ping', { cache: 'no-store', credentials: 'same-origin', signal: ctl.signal })
        : await fetch('http://127.0.0.1:13580/api/ping', { cache: 'no-store', credentials: 'omit', signal: ctl.signal });
      ok = (r.ok ? await r.json() : {}).helper === 'media-suite';
    } catch {}
    clearTimeout(timer);
    root.classList.toggle('pc-missing', !ok);
    clearTimeout(pcPoll);
    if (!ok && output === 'pc' && !document.hidden) pcPoll = setTimeout(checkPc, 4000);
    return ok;
  }
  const b64url = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  // the songs to MPC-HC on this pc, as one playlist (append: after what it has)
  async function sendToPc(files, append) {
    if (!files.length) return;
    if (!await checkPc()) { notice('the Media Suite helper isn\'t running on this computer — run MediaSuiteHelper.exe', true); return; }
    const list = files.slice(0, 2000).map(f => { const t = info(f); return { file: f, title: t ? [t.a, t.t].filter(Boolean).join(' - ') : '' }; });
    const where = viaPc ? pcName : 'this pc';
    if (viaPc) {
      try {
        const r = await fetch('/~/media-suite-pc/music', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' }, body: JSON.stringify({ files: list, append }) });
        let j = {}; try { j = await r.json(); } catch {}
        if (!r.ok) throw Error(j.error || `the helper on ${pcName} answered ${r.status}`);
      } catch (e) { notice(e.message, true); return; }
      notice(`${append ? 'added' : 'playing'} ${list.length === 1 ? 'the song' : list.length + ' songs'} in MPC-HC on ${where}`);
      return;
    }
    // a hfsmedia:// link fits so many songs; a long list starts with as many as fit
    let take = list.length, url;
    for (;;) { url = 'hfsmedia://music/?d=' + b64url(JSON.stringify({ server: location.origin, files: list.slice(0, take), append })); if (url.length <= 30000 || take <= 1) break; take = Math.floor(take * .8); }
    location.href = url;
    notice(`${append ? 'added' : 'playing'} ${take === 1 ? 'the song' : take + ' songs'} in MPC-HC on ${where}` + (take < files.length ? ` (the first ${take} of ${files.length})` : ''));
  }
  const probe = document.createElement('audio');
  const MIME = { flac: 'audio/flac', mp3: 'audio/mpeg', aac: 'audio/mp4; codecs="mp4a.40.2"', alac: 'audio/mp4; codecs="alac"', vorbis: 'audio/ogg; codecs="vorbis"', opus: 'audio/ogg; codecs="opus"', wav: 'audio/wav' };
  const canPlayCache = new Map();
  function browserCanPlay(t) {
    const f = fmtName(t.c);
    if (!canPlayCache.has(f)) canPlayCache.set(f, Boolean(MIME[f] && probe.canPlayType(MIME[f])));
    return canPlayCache.get(f);
  }
  const info = file => { const x = byFile.get(file); return x ? { ...x.album.tracks[x.i], album: x.album } : null; };

  function showBar() {
    const on = loaded && output === 'here' && queue.length > 0;
    E.player.hidden = !on;
    document.body.classList.toggle('has-player', on);
    if (!on) closePops();
  }
  function saveQueue() { store.set('queue', { files: queue.slice(0, 20000), base: base.slice(0, 20000), pos, time: Math.floor(audio.currentTime || 0) }); }
  // after a rescan: songs whose files were deleted leave the queue too
  function pruneQueue() {
    if (!queue.length) return;
    const cur = queue[pos];
    const keep = queue.filter(f => byFile.has(f));
    if (keep.length === queue.length) return;
    base = base.filter(f => byFile.has(f));
    queue = keep;
    if (!queue.length) { pos = -1; audio.removeAttribute('src'); audio.load(); }
    else if (byFile.has(cur)) pos = queue.indexOf(cur);
    else { pos = Math.min(pos, queue.length - 1); if (!audio.paused) playAt(pos); else loadTrack(pos, false, 0); }
    saveQueue(); renderNow(); renderQueue(); showBar();
  }
  // a rescan started from somewhere else (status page, plugin settings, schedule): reload when it's done
  let lastScan = 0;
  async function checkScan() {
    if (document.hidden || !loaded) return;
    try { const st = await req('status'); if (st.scannedAt && st.scannedAt !== lastScan && !st.scanning) loadCatalog(); } catch {}
  }
  setInterval(checkScan, 60000);
  document.addEventListener('visibilitychange', checkScan);
  function restoreQueue() {
    if (queue.length) return;
    const s = store.get('queue', null);
    if (!s?.files?.length) { renderNow(); showBar(); return; }
    queue = s.files.filter(f => byFile.has(f)); pos = Math.min(Math.max(0, s.pos), queue.length - 1);
    base = (s.base || s.files).filter(f => byFile.has(f));
    if (queue.length) { loadTrack(pos, false, s.time || 0); }
    renderNow(); renderQueue(); showBar();
  }

  // play these files from `start`; `pinned` = the listener picked that exact song, so it plays first even with shuffle on
  async function playTracks(files, start = 0, pinned = false) {
    if (!files.length) return;
    const order = !shuffleOn ? files.slice(start)
      : pinned ? [files[start], ...shuffled(files.filter((_, i) => i !== start))] : shuffled(files);
    if (output === 'pc') return sendToPc(order, false);
    base = [...files];
    queue = shuffleOn ? order : [...files]; pos = -1;
    playAt(shuffleOn ? 0 : start);
    renderQueue();
  }
  async function addToQueue(files) {
    if (output === 'pc') return sendToPc(shuffleOn ? shuffled(files) : files, true);
    const wasEmpty = !queue.length;
    queue.push(...(shuffleOn ? shuffled(files) : files)); base.push(...files);
    if (wasEmpty) playAt(0);
    notice(`added ${files.length === 1 ? 'to' : files.length + ' tracks to'} the queue`);
    renderQueue(); saveQueue(); showBar();
  }
  function playAt(i) {
    // skip formats this browser can't decode
    let j = i;
    while (j < queue.length && !browserCanPlay(info(queue[j]) || {})) j++;
    if (j >= queue.length && repeat === 'all' && i > 0) { j = 0; while (j < i && !browserCanPlay(info(queue[j]) || {})) j++; if (j >= i) j = queue.length; }
    if (j >= queue.length) { if (i < queue.length) notice('this browser can\'t play these files', true); return; }
    loadTrack(j, true, 0);
  }
  function loadTrack(i, autoplay, at) {
    pos = i;
    const t = info(queue[i]);
    if (!t) return;
    audio.src = t.f;
    if (at) audio.addEventListener('loadedmetadata', () => { audio.currentTime = at; }, { once: true });
    if (autoplay) audio.play().catch(() => {});
    renderNow(); renderQueue(); markPlaying(); saveQueue(); showBar(); mediaSession(t);
  }
  audio.addEventListener('ended', () => {
    if (pos + 1 < queue.length) playAt(pos + 1);
    else if (repeat === 'all' && queue.length) playAt(0);
    else E.player.dataset.playing = 'false';
  });
  audio.addEventListener('error', async () => {
    if (!audio.src) return;
    const file = queue[pos], name = info(file)?.t || 'that track';
    // deleted since the last scan? then it leaves the library right away
    let removed = [];
    try { removed = (await req('gone', { files: [file] })).removed || []; } catch {}
    if (removed.length) { notice(`${name} was deleted — removed from the library`); await loadCatalog(); if (queue.length && pos >= 0) playAt(pos); return; }
    notice('couldn\'t play ' + name + ' — skipping', true);
    if (pos + 1 < queue.length) playAt(pos + 1);
  });
  audio.addEventListener('play', () => { E.player.dataset.playing = 'true'; });
  audio.addEventListener('pause', () => { E.player.dataset.playing = 'false'; saveQueue(); });
  audio.addEventListener('timeupdate', () => progress(audio.currentTime, audio.duration));
  let saveTimer = setInterval(() => { if (!audio.paused) saveQueue(); }, 10000);

  function progress(at, dur) {
    const pct = dur > 0 ? Math.min(100, at / dur * 100) : 0;
    $('#progressFill').style.width = pct + '%';
    $('#progress').setAttribute('aria-valuenow', String(Math.round(pct)));
    $('#timeText').textContent = $('#nowTime').textContent = dur > 0 ? `${clock(at)} / ${clock(dur)}` : '';
  }
  function renderNow() {
    let t = null, a = null, sub = '';
    const x = info(queue[pos]); if (x) { t = x; a = x.album; sub = [x.a, a.singles ? '' : a.title].filter(Boolean).join(' · '); }
    $('#nowTitle').textContent = t?.t || 'nothing playing';
    $('#nowQuality').textContent = t?.c ? quality(t).label : '';
    if ($('#closeBtn').dataset.armed !== 'true') $('#nowSub').textContent = sub;
    $('#closeBtn').title = 'end playback';
    $('#closeBtn').setAttribute('aria-label', $('#closeBtn').title);
    $('#nowCover').replaceChildren(coverImg(a));
    $('#nowOpen').disabled = !a; $('#nowOpen').dataset.album = a?.id || '';
    $('#prevBtn').disabled = pos <= 0 && !(audio.currentTime > 3);
    $('#nextBtn').disabled = pos + 1 >= queue.length && repeat !== 'all';
    renderModes();
    if (typeof renderMore === 'function') renderMore();
  }
  function markPlaying() {
    const file = queue[pos];
    const albumId = file && byFile.get(file)?.album.id;
    for (const c of E.albums.querySelectorAll('.album-card')) c.classList.toggle('playing', c.dataset.id === albumId);
    for (const li of document.querySelectorAll('#tracklist .track, .song[data-file]')) li.classList.toggle('current', li.dataset.file === file);
  }
  $('#nowOpen').addEventListener('click', () => { const a = byId.get($('#nowOpen').dataset.album); if (a) openAlbum(a); });

  /* transport */
  $('#playBtn').addEventListener('click', () => {
    if (!audio.src && queue.length) return playAt(Math.max(0, pos));
    audio.paused ? audio.play().catch(() => {}) : audio.pause();
  });
  $('#prevBtn').addEventListener('click', () => {
    if (audio.currentTime > 3 || pos <= 0) { audio.currentTime = 0; return; }
    let j = pos - 1; while (j > 0 && !browserCanPlay(info(queue[j]) || {})) j--;
    loadTrack(j, true, 0);
  });
  $('#nextBtn').addEventListener('click', () => {
    if (pos + 1 < queue.length) playAt(pos + 1); else if (repeat === 'all' && queue.length) playAt(0);
  });
  const prog = $('#progress');
  prog.addEventListener('click', e => {
    const r = prog.getBoundingClientRect(), pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    if (audio.duration > 0) audio.currentTime = pct * audio.duration;
  });
  prog.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    audio.currentTime = Math.max(0, audio.currentTime + (e.key === 'ArrowLeft' ? -10 : 10));
  });

  /* stop, and end playback (two taps, so a stray tap doesn't end the music) */
  $('#stopBtn').addEventListener('click', () => {
    audio.pause(); try { audio.currentTime = 0; } catch {} progress(0, audio.duration); saveQueue();
  });
  const closeBtn = $('#closeBtn');
  let closeTimer = null;
  function disarmClose() { clearTimeout(closeTimer); closeBtn.dataset.armed = 'false'; $('#nowSub').dataset.warn = 'false'; renderNow(); }
  closeBtn.addEventListener('click', async () => {
    if (closeBtn.dataset.armed !== 'true') {
      closeBtn.dataset.armed = 'true';
      const sub = $('#nowSub'); sub.dataset.warn = 'true';
      sub.textContent = 'tap again to stop and clear the queue';
      closeTimer = setTimeout(disarmClose, 3500);
      return;
    }
    clearTimeout(closeTimer); closeBtn.dataset.armed = 'false'; $('#nowSub').dataset.warn = 'false';
    $('#queueClear').click();
    notice('playback ended');
  });

  /* shuffle & repeat */
  function renderModes() {
    const sb = $('#shuffleBtn'), rb = $('#repeatBtn');
    sb.setAttribute('aria-pressed', String(shuffleOn)); sb.title = shuffleOn ? 'shuffle: on' : 'shuffle: off';
    rb.dataset.repeat = repeat; document.body.dataset.repeat = repeat; rb.title = `repeat: ${repeat === 'one' ? 'this song' : repeat}`; rb.setAttribute('aria-label', rb.title);
    audio.loop = repeat === 'one';
  }
  $('#shuffleBtn').addEventListener('click', () => {
    shuffleOn = !shuffleOn; store.set('shuffle', shuffleOn);
    if (queue.length) {
      const current = queue[pos];
      if (shuffleOn) queue = [...queue.slice(0, pos + 1), ...shuffled(queue.slice(pos + 1))]; // what's played stays, the rest is mixed
      else if (base.length) { queue = [...base]; const i = queue.indexOf(current); pos = i >= 0 ? i : Math.min(pos, queue.length - 1); }
      saveQueue(); renderQueue();
    }
    renderNow();
  });
  $('#repeatBtn').addEventListener('click', () => {
    repeat = { off: 'all', all: 'one', one: 'off' }[repeat] || 'off'; store.set('repeat', repeat);
    renderNow();
  });

  /* volume */
  const volBtn = $('#volumeBtn'), volPop = $('#volumePop'), vol = $('#volume');
  let deviceVolume = store.get('volume', 100);
  audio.volume = deviceVolume / 100;
  function renderVolume() {
    const v = deviceVolume, muted = audio.muted;
    if (document.activeElement !== vol) vol.value = String(v);
    $('#volumeValue').textContent = vol.value;
    $('#muteBtn').textContent = muted ? 'unmute' : 'mute';
    E.player.dataset.muted = String(muted);
  }
  volBtn.addEventListener('click', e => { e.stopPropagation(); closePops(volPop); volPop.hidden = !volPop.hidden; volBtn.setAttribute('aria-expanded', String(!volPop.hidden)); renderVolume(); });
  vol.addEventListener('input', () => {
    $('#volumeValue').textContent = vol.value;
    deviceVolume = Number(vol.value); audio.volume = deviceVolume / 100; store.set('volume', deviceVolume);
  });
  $('#muteBtn').addEventListener('click', () => { audio.muted = !audio.muted; renderVolume(); });

  /* the here / this pc switch in the top bar. Switching while music plays here hands the rest of the queue to this pc. */
  async function switchOutput(to) {
    if (to === 'pc' && !pcOk()) to = 'here';
    if (to === output) return;
    const was = output;
    output = to;
    try { localStorage.setItem(WHERE_KEY, output); } catch {}
    showWhere();
    if (was === 'here' && output === 'pc') {
      const playing = !audio.paused && pos >= 0;
      if (await checkPc() && playing) { audio.pause(); await sendToPc(queue.slice(pos), false); }
    }
    showBar();
  }
  showWhere();
  if (output === 'pc') checkPc();
  for (const b of document.querySelectorAll('.where-switch [data-where]')) b.addEventListener('click', () => switchOutput(b.dataset.where));
  addEventListener('storage', e => { if (e.key === WHERE_KEY) switchOutput(getWhere()); }); // changed in another tab
  addEventListener('focus', () => { if (output === 'pc') checkPc(); });

  /* queue panel */
  const queueBtn = $('#queueBtn'), queuePop = $('#queuePop');
  // phones: the less-used controls live in a menu; each item presses the real (hidden) button, so behavior is identical
  const moreBtn = $('#moreBtn'), morePop = $('#morePop');
  function renderMore() {
    if (morePop.hidden) return;
    const set = (k, text, on) => { const b = morePop.querySelector(`[data-state=${k}]`); b.textContent = text; if (on != null) b.dataset.on = String(on); };
    set('shuffle', shuffleOn ? 'on' : 'off', shuffleOn);
    set('repeat', { off: 'off', all: 'all', one: 'this song' }[repeat], repeat !== 'off');
    set('volume', String(deviceVolume) + (audio.muted ? ' · muted' : ''));
    set('queue', queue.length ? `${pos + 1} of ${queue.length}` : 'empty');
    const armed = $('#closeBtn').dataset.armed === 'true';
    morePop.querySelector('.danger').dataset.armed = String(armed);
    set('close', armed ? 'tap again to confirm' : 'end playback');
  }
  moreBtn.addEventListener('click', e => { e.stopPropagation(); closePops(morePop); morePop.hidden = !morePop.hidden; moreBtn.setAttribute('aria-expanded', String(!morePop.hidden)); renderMore(); });
  for (const item of morePop.querySelectorAll('[data-proxy]')) item.addEventListener('click', e => {
    e.stopPropagation();
    const target = $(item.dataset.proxy);
    if (item.hasAttribute('data-closes')) { closePops(); target.click(); return; } // volume / queue open their own panels
    proxying = true; try { target.click(); } finally { proxying = false; }
    if (!E.player.hidden && item.dataset.proxy !== '#closeBtn') renderMore();
    else if (item.dataset.proxy === '#closeBtn') { if ($('#closeBtn').dataset.armed === 'true') renderMore(); else closePops(); }
    if (E.player.hidden) closePops();
  });
  queueBtn.addEventListener('click', e => { e.stopPropagation(); closePops(queuePop); queuePop.hidden = !queuePop.hidden; queueBtn.setAttribute('aria-expanded', String(!queuePop.hidden)); renderQueue(); if (!queuePop.hidden) queuePop.querySelector('li.current')?.scrollIntoView({ block: 'nearest' }); });
  function closePops(except) { for (const [p, b] of [[volPop, volBtn], [queuePop, queueBtn], [morePop, moreBtn]]) if (p !== except) { p.hidden = true; b.setAttribute('aria-expanded', 'false'); } }
  let proxying = false; // a menu item pressing a player button isn't a click outside the menu
  document.addEventListener('click', e => { if (!proxying && !e.target.closest('.popover')) closePops(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && (!volPop.hidden || !queuePop.hidden || !morePop.hidden)) { closePops(); e.stopPropagation(); } }, true);
  function renderQueue() {
    if (queuePop.hidden) return;
    const list = $('#queueList'); list.replaceChildren();
    $('#queueCount').textContent = queue.length ? `${pos + 1} of ${queue.length}` : '';
    if (!queue.length) { list.append(el('li', 'queue-empty', 'nothing queued')); return; }
    queue.forEach((f, i) => {
      const t = info(f); if (!t) return;
      const li = el('li', i === pos ? 'current' : i < pos ? 'done' : '');
      const name = el('button', 'q-name'); name.type = 'button';
      name.append(el('strong', null, t.t), el('span', null, [t.a, t.album.singles ? '' : t.album.title].filter(Boolean).join(' · ')));
      name.addEventListener('click', () => loadTrack(i, true, 0));
      const tools = el('span', 'q-tools');
      const btn = (paths, label, fn, disabled) => { const b = el('button'); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; b.append(icon(paths)); b.disabled = disabled; b.addEventListener('click', e => { e.stopPropagation(); fn(); }); return b; };
      tools.append(
        btn('<path d="M12 19V5M6 11l6-6 6 6"/>', 'move up', () => move(i, -1), i === 0),
        btn('<path d="M12 5v14M6 13l6 6 6-6"/>', 'move down', () => move(i, 1), i === queue.length - 1),
        btn('<path d="M6 6l12 12M18 6 6 18"/>', 'remove', () => remove(i), false),
      );
      li.append(name, tools);
      list.append(li);
    });
  }
  function move(i, d) {
    const j = i + d; if (j < 0 || j >= queue.length) return;
    [queue[i], queue[j]] = [queue[j], queue[i]];
    if (pos === i) pos = j; else if (pos === j) pos = i;
    base = [...queue]; // a hand-made order becomes the order
    renderQueue(); renderNow(); saveQueue();
  }
  function remove(i) {
    const gone = queue.splice(i, 1)[0];
    const bi = base.indexOf(gone); if (bi >= 0) base.splice(bi, 1);
    if (i < pos) pos--;
    else if (i === pos) { audio.pause(); audio.removeAttribute('src'); if (pos < queue.length) playAt(pos); else pos = queue.length - 1; }
    if (!queue.length) { pos = -1; audio.pause(); audio.removeAttribute('src'); E.player.dataset.playing = 'false'; }
    renderQueue(); renderNow(); markPlaying(); saveQueue(); showBar();
  }
  $('#queueClear').addEventListener('click', () => { queue = []; base = []; pos = -1; audio.pause(); audio.removeAttribute('src'); E.player.dataset.playing = 'false'; renderQueue(); renderNow(); markPlaying(); saveQueue(); showBar(); });
  $('#queueShuffle').addEventListener('click', () => { if (pos < 0) return; queue = [...queue.slice(0, pos + 1), ...shuffled(queue.slice(pos + 1))]; base = [...queue]; renderQueue(); saveQueue(); });

  /* lock screen / headphone buttons */
  function mediaSession(t) {
    if (!('mediaSession' in navigator) || !t) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.t, artist: t.a, album: t.album.singles ? '' : t.album.title, artwork: t.album.cover ? [{ src: new URL(coverUrl(t.album), location.href).href, sizes: '600x600' }] : [] });
    } catch {}
  }
  if ('mediaSession' in navigator) {
    const on = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch {} };
    on('play', () => audio.play().catch(() => {})); on('pause', () => audio.pause());
    on('previoustrack', () => $('#prevBtn').click()); on('nexttrack', () => $('#nextBtn').click());
    on('seekto', d => { if (d.seekTime != null) audio.currentTime = d.seekTime; });
  }

  /* keyboard: space plays/pauses when not typing */
  document.addEventListener('keydown', e => {
    if (e.code !== 'Space' || e.target.closest('input, select, textarea, button, [role=button], [contenteditable]')) return;
    if (E.player.hidden) return;
    e.preventDefault(); $('#playBtn').click();
  });

  renderNow();
  loadCatalog();
})();
