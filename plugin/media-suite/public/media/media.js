'use strict';
/* the media page — library page for the media-suite HFS plugin (/~/media-suite/…) */
(() => {
  const $ = s => document.querySelector(s);
  const E = {
    library: $('#library'), status: $('#status'), count: $('#count'), error: $('#error'), search: $('#search'), sort: $('#sort'),
    sentinel: $('#loadSentinel'), viewer: $('#viewer'), player: $('#player'), home: $('#homeSections'), category: $('#categorySection'),
    crumbCategory: $('#crumbCategory'), crumbCollection: $('#crumbCollection'), filterPanel: $('#filterPanel'), filterToggle: $('#filterToggle'), filterCount: $('#filterCount'),
    chips: $('#chips'), yearFrom: $('#yearFrom'), yearTo: $('#yearTo'), genre: $('#genre'), quality: $('#quality'), hdr: $('#hdr'), audio: $('#audioFilter'), director: $('#director'), actor: $('#actor'),
  };

  const MIN_DURATION_SECONDS = 15 * 60; // shorter videos are extras/samples, not library titles
  const PAGE = 100;
  let all = [], grouped = [], groupedAll = [], kind = 'all', selected = null, selectedFile = null, pollTimer = null;
  let shown = 0, renderedData = [], stillsEnabled = false;
  const samples = { movie: [], collection: [], series: [] };

  /* =====================================================================
   * helpers
   * ===================================================================== */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const human = n => n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(0) + ' MB' : n >= 1e3 ? (n / 1e3).toFixed(0) + ' KB' : '';
  const decode = s => { try { return decodeURIComponent(String(s || '')); } catch { return String(s || ''); } };
  const isVideoEntry = x => /\.(?:mp4|mkv|avi|mov|m4v|webm|wmv|mpg|mpeg|ts)$/i.test(String(x.name || x.file || '').split(/[?#]/)[0])
    && !/(?:^|\/)(?:music|audio|pictures?|photos?|images?)(?:\/|$)/i.test(decode(x.dir || x.file));
  const durationOf = x => x.duration ?? x.meta?.duration_seconds;
  const eligible = x => { const d = Number(durationOf(x)); return durationOf(x) == null || !Number.isFinite(d) || d >= MIN_DURATION_SECONDS; };
  const stripSeriesSeason = s => String(s || '').replace(/(?:[\s._-]+|\s*\(\s*)(?:season[\s._-]*0*\d{1,3}|s0*\d{1,3})(?:\s*\))?\s*$/i, '').replace(/(?:\s*\(\s*\)|\s*\(\s*)+$/g, '').trim();
  const seriesIdentity = x => 'series:' + stripSeriesSeason(x.label || x.name || '').normalize('NFKD').toLowerCase().replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
  const title = x => { const raw = String(x.artwork?.title || x.label || x.name || '').trim(); return x.kind === 'series' ? stripSeriesSeason(raw) : raw; };
  const yearOf = x => Number(String(x.artwork?.year || x.year || '').match(/\d{4}/)?.[0]) || null;
  const ratingOf = x => Number(x.artwork?.rating) || 0;
  const list = v => (Array.isArray(v) ? v : []);
  // filters and search use everyone; the title view shows the top-billed cast first and the rest behind "see more"
  const people = (x, role) => role === 'cast' ? [...list(x.artwork?.cast), ...list(x.artwork?.castMore)] : list(x.artwork?.[role]);
  const readablePath = v => String(v || '').split('/').map(decode).join('/');
  const icon = (paths, cls = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" class="${cls}">${paths}</svg>`;
  const VIDEO_ICON = icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>');
  const CLOSE_ICON = icon('<path d="M6 6l12 12M18 6 6 18"/>');
  function makePath(value, className) {
    const el = document.createElement('span');
    el.className = className;
    el.textContent = el.title = readablePath(value);
    return el;
  }
  const updated = t => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  function setError(s) { E.error.hidden = !s; E.error.textContent = s || ''; }
  /* where videos play: "this pc", MPC-HC on the Windows computer you're on through the Media Suite helper, or "here" in the
     Android app; nothing to choose, so no switch. "none" on any other browser (the download link stays). */
  /* opened through the Media Suite helper on a PC (its home network address): "this pc" is that PC, named here, and
     playing there is a request to the helper instead of a hfsmedia:// link */
  const viaPc = document.documentElement.classList.contains('via-pc'), pcName = document.documentElement.dataset.pcName || 'the pc';
  const pcLabel = viaPc ? pcName.toLowerCase() : 'this pc';
  if (viaPc) { const b = document.getElementById('playPC'); if (b) b.textContent = '▶ play on ' + pcLabel; }
  const getWhere = () => document.documentElement.classList.contains('in-app') ? 'here' : document.documentElement.classList.contains('pc-ok') ? 'pc' : 'none';
  document.body.dataset.where = getWhere();

  /* "this pc" needs the Media Suite helper: it answers on this computer's port 13580. Ask it before offering to play here,
     and say so when it isn't running (html.pc-missing greys out the play buttons). */
  let pcPoll = 0, pcRemote = '';
  async function checkPc() {
    if (!document.documentElement.classList.contains('pc-ok')) return false;
    let ok = false;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 1500);
    try {
      const r = viaPc ? await fetch('/~/media-suite-pc/ping', { cache: 'no-store', credentials: 'same-origin', signal: ctl.signal })
        : await fetch('http://127.0.0.1:13580/api/ping', { cache: 'no-store', credentials: 'omit', signal: ctl.signal });
      const j = r.ok ? await r.json() : {};
      ok = j.helper === 'media-suite'; pcRemote = typeof j.remote === 'string' ? j.remote : '';
    } catch {}
    clearTimeout(timer);
    document.documentElement.classList.toggle('pc-missing', !ok);
    clearTimeout(pcPoll); // look again while "this pc" waits for the helper
    if (!ok && document.body.dataset.where === 'pc' && !document.hidden) pcPoll = setTimeout(checkPc, 4000);
    return ok;
  }
  // through the helper's address: ask it to play or open something on its PC
  async function askPc(what, body) {
    const r = await fetch('/~/media-suite-pc/' + what, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' }, body: JSON.stringify(body) });
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw Error(j.error || `The helper on ${pcName} answered ${r.status}`);
    return j;
  }
  window.msPc = { check: checkPc, via: viaPc, name: pcName, open: url => askPc('open', { url }) }; // the link pill asks too
  checkPc();
  addEventListener('focus', () => { if (document.body.dataset.where === 'pc') checkPc(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && document.body.dataset.where === 'pc') checkPc(); });

  async function req(endpoint, body) {
    const r = await fetch('/~/media-suite/' + endpoint, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: body === undefined ? { accept: 'application/json' } : { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw Error(j.error || 'HTTP ' + r.status);
    return j;
  }

  /* =====================================================================
   * catalog
   * ===================================================================== */
  const stillUrl = file => '/~/media-suite/still?file=' + encodeURIComponent(file);
  const artUrl = (key, type) => `/~/media-suite/art?key=${encodeURIComponent(key)}&type=${type}`;
  function prepare(data) {
    const artworks = data.artworks || {};
    stillsEnabled = Boolean(data.stills);
    frameCount = Math.max(1, Number(data.frames) || 1);
    // posters/backdrops: the server's small WebP copy once cached, otherwise Cinemeta's original
    for (const [key, a] of Object.entries(artworks)) {
      a.posterSrc = a.cached?.poster ? artUrl(key, 'poster') + (a.customCover ? '&v=' + a.customCover : '') : a.poster || null;
      a.backdropSrc = a.cached?.backdrop ? artUrl(key, 'backdrop') : a.backdrop || null;
    }
    return (data.items || [])
      .map(x => (x.artworkKey && artworks[x.artworkKey] ? { ...x, artwork: artworks[x.artworkKey] } : x)) // older plugin: x.artwork inline
      .filter(x => isVideoEntry(x) && (x.kind === 'movie' || x.kind === 'series') && eligible(x));
  }
  // One card per movie file, one card per series (episodes grouped by series identity).
  function rebuild() {
    const map = new Map();
    for (const x of all) {
      if (x.kind !== 'series') { map.set(x.file, { ...x, episodes: [x] }); continue; }
      const k = x.seriesId && /^series:[a-z0-9]+$/.test(x.seriesId) ? x.seriesId : seriesIdentity(x);
      const found = map.get(k);
      if (!found) { map.set(k, { ...x, episodes: [x] }); continue; }
      found.episodes.push(x);
      if (!found.artwork && x.artwork) found.artwork = x.artwork;
      if (stripSeriesSeason(x.label || '').length < (found.label || '').length) found.label = stripSeriesSeason(x.label);
      if (String(x.modified || '') > String(found.modified || '')) found.modified = x.modified;
      if (String(x.added || '') > String(found.added || '')) found.added = x.added;
      found.size = (found.size || 0) + (x.size || 0);
    }
    groupedAll = [...map.values()];
    // hidden by hand (the title's menu): out of the lists and rows, still found by searching
    grouped = groupedAll.filter(g => !g.hidden);
    for (const g of groupedAll) {
      // the frame that represents the title: the movie, or the earliest episode that has one
      const withStill = g.episodes.filter(e => e.still).sort((a, b) => (a.season ?? 999) - (b.season ?? 999) || (a.episode ?? 999) - (b.episode ?? 999));
      g.stillFile = withStill[0]?.file || null;
    }
    buildCollections();
    buildFacets();
  }
  let roots = [];
  /* collections: a folder in a movie root holding two or more different movies (directly or in subfolders),
     e.g. /Movies/Alien Collection/Alien (1979)/…, /Movies/Alien Collection/Aliens (1986)/… — shown as one card
     while browsing; searching and filters still find the movies inside. */
  let collections = [], collectionOf = new Map();
  const tidyFolder = s => decode(s).replace(/[._]+/g, ' ').replace(/\s*[\[(](?:\d{4}\s*[-–]\s*\d{4}|[^)\]]*(?:1080p|2160p|4k|bluray|remux|web)[^)\]]*)[\])]\s*/gi, ' ').replace(/\s+/g, ' ').trim();
  function buildCollections() {
    const byFolder = new Map();
    for (const g of grouped) {
      if (g.kind !== 'movie') continue;
      const root = roots.find(r => g.dir?.startsWith(r));
      if (!root) continue;
      const top = g.dir.slice(root.length).split('/')[0];
      if (!top) continue; // straight in the root
      const key = root + top + '/';
      if (!byFolder.has(key)) byFolder.set(key, []);
      byFolder.get(key).push(g);
    }
    collections = []; collectionOf = new Map();
    for (const [key, movies] of byFolder) {
      const distinct = new Set(movies.map(m => (m.artworkKey || title(m).toLowerCase() + '|' + (yearOf(m) || ''))));
      if (distinct.size < 2) continue; // one film (perhaps in parts, or several versions) is not a collection
      movies.sort((a, b) => (yearOf(a) || 9999) - (yearOf(b) || 9999) || title(a).localeCompare(title(b), undefined, { numeric: true }));
      const years = movies.map(yearOf).filter(Boolean);
      const lead = movies.find(m => m.artwork?.poster) || movies[0];
      const c = {
        kind: 'collection', file: key, dir: key, name: key, slug: decode(key.slice(0, -1).split('/').pop()), label: tidyFolder(key.slice(0, -1).split('/').pop()), movies,
        episodes: movies, artwork: lead.artwork ? { poster: lead.artwork.poster, posterSrc: lead.artwork.posterSrc, genres: lead.artwork.genres } : null,
        year: years.length ? String(Math.min(...years)) : '', years: years.length ? [Math.min(...years), Math.max(...years)] : null,
        stillFile: (movies.find(m => m.stillFile) || {}).stillFile || null,
        size: movies.reduce((n, m) => n + (m.size || 0), 0), modified: movies.reduce((d, m) => String(m.modified || '') > d ? String(m.modified) : d, ''),
        added: movies.reduce((d, m) => String(m.added || '') > d ? String(m.added) : d, ''),
      };
      collections.push(c);
      for (const m of movies) collectionOf.set(m.file, c);
    }
  }
  // what browsing shows: collections stand in for their movies (but not while searching or filtering)
  const browseList = type => type === 'movie' && !filtering()
    ? [...collections, ...grouped.filter(x => x.kind === 'movie' && !collectionOf.has(x.file))]
    : (query() ? groupedAll : grouped).filter(x => x.kind === type);
  async function load() {
    try {
      const data = await req('catalog');
      roots = (data.roots || []).map(r => String(r)).sort((a, b) => b.length - a.length);
      all = prepare(data);
      $('#statusLink').hidden = !data.admin; // the plugin's status page, for HFS admins
      rebuild();
      sampleSections();
      await loadProgress();
      E.status.textContent = data.scanning ? data.progress || 'scanning…'
        : data.scannedAt ? `library updated ${updated(data.scannedAt)}` : 'no media indexed yet — set the media folders in HFS admin';
      setError(data.error || '');
      render(true);
      E.home.removeAttribute('aria-busy');
      if (data.scanning) watch();
    } catch (e) {
      setError('The media-suite plugin is unavailable: ' + e.message);
      E.status.textContent = 'could not load the library';
      E.home.replaceChildren(); // no more placeholder rows
    }
  }
  async function loadCatalogQuietly() {
    try {
      const items = prepare(await req('catalog'));
      if (items.length !== all.length || items.some((x, i) => x.file !== all[i]?.file || x.artwork?.poster !== all[i]?.artwork?.poster)) {
        all = items; rebuild(); sampleSections(); render(true);
      }
    } catch {}
  }
  function watch() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      try {
        const s = await req('status');
        E.status.textContent = s.scanning ? s.progress || 'scanning…' : `library updated ${updated(s.scannedAt)}`;
        if (!s.scanning) { clearInterval(pollTimer); pollTimer = null; await load(); } else await loadCatalogQuietly();
      } catch (e) { clearInterval(pollTimer); pollTimer = null; setError(e.message); }
    }, 3500);
  }

  /* =====================================================================
   * filters
   * ===================================================================== */
  const filters = { yearFrom: '', yearTo: '', genre: '', quality: '', hdr: '', audio: '', director: '', actor: '' };
  const FILTER_LABELS = { yearFrom: 'from', yearTo: 'to', genre: 'genre', quality: 'quality', hdr: 'hdr', audio: 'audio', director: 'director', actor: 'actor' };
  const HDR_NAMES = { yes: 'any kind', DV: 'dolby vision', 'HDR10+': 'hdr10+', HDR10: 'hdr10', HLG: 'hlg', SDR: 'sdr only' };
  const activeFilters = () => Object.entries(filters).filter(([, v]) => v);
  const query = () => E.search.value.trim().toLowerCase();
  const filtering = () => Boolean(query() || activeFilters().length);

  function fillSelect(select, values, keep) {
    const current = keep ?? select.value;
    select.replaceChildren(new Option('any', ''), ...values.map(v => new Option(String(v), String(v))));
    select.value = values.map(String).includes(current) ? current : '';
  }
  function fillList(list, counts) {
    // most frequent names first; the browser narrows the list as you type
    const names = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4000).map(([n]) => n);
    list.replaceChildren(...names.map(n => new Option(n)));
  }
  function buildFacets() {
    const years = new Set(), genres = new Set(), directors = new Map(), actors = new Map(), res = new Set(), hdrs = new Set(), audios = new Set();
    for (const x of grouped) {
      const y = yearOf(x); if (y) years.add(y);
      const q = bestQuality(x); if (q) { if (q.res) res.add(q.res); if (q.res || q.hdr.length) { if (!q.hdr.length) hdrs.add('SDR'); for (const h of q.hdr) hdrs.add(h); } if (q.audio) { audios.add(q.audio.codec); if (q.audio.atmos) audios.add('Atmos'); } }
      for (const g of x.artwork?.genres || []) genres.add(g);
      for (const d of people(x, 'director')) directors.set(d, (directors.get(d) || 0) + 1);
      for (const a of people(x, 'cast')) actors.set(a, (actors.get(a) || 0) + 1);
    }
    const yearList = [...years].sort((a, b) => b - a);
    fillSelect(E.yearFrom, yearList, filters.yearFrom);
    fillSelect(E.yearTo, yearList, filters.yearTo);
    fillSelect(E.genre, [...genres].sort((a, b) => a.localeCompare(b)), filters.genre);
    fillSelect(E.quality, [...res].sort((a, b) => RANK[b] - RANK[a]), filters.quality);
    const AUDIO_ORDER = ['Atmos', 'DTS:X', 'TrueHD', 'DTS-HD MA', 'DTS-HD HRA', 'DTS', 'DD+', 'DD', 'FLAC', 'PCM', 'AAC', 'Opus', 'MP3'];
    fillSelect(E.audio, [...audios].sort((a, b) => (AUDIO_ORDER.indexOf(a) + 1 || 99) - (AUDIO_ORDER.indexOf(b) + 1 || 99)), filters.audio);
    const hdrValues = ['yes', 'DV', 'HDR10+', 'HDR10', 'HLG', 'SDR'].filter(v => v === 'yes' ? [...hdrs].some(h => h !== 'SDR') : hdrs.has(v));
    E.hdr.replaceChildren(new Option('any', ''), ...hdrValues.map(v => new Option(HDR_NAMES[v], v)));
    E.hdr.value = hdrValues.includes(filters.hdr) ? filters.hdr : '';
    fillList($('#directorList'), directors);
    fillList($('#actorList'), actors);
    const noPeople = !directors.size && !actors.size;
    E.director.placeholder = E.actor.placeholder = noPeople ? 'loading names…' : 'any';
  }
  function matches(x) {
    if (x.kind === 'collection') return x.movies.some(matches);
    const q = query();
    if (q) {
      const hay = [title(x), x.file, ...x.episodes.map(z => z.name), ...people(x, 'director'), ...people(x, 'cast'), ...people(x, 'writer')].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    const y = yearOf(x);
    if (filters.yearFrom && (!y || y < Number(filters.yearFrom))) return false;
    if (filters.yearTo && (!y || y > Number(filters.yearTo))) return false;
    if (filters.genre && !(x.artwork?.genres || []).includes(filters.genre)) return false;
    if (filters.quality || filters.hdr) {
      const q = bestQuality(x);
      if (filters.quality && q?.res !== filters.quality) return false;
      if (filters.hdr && !(filters.hdr === 'yes' ? q?.hdr.length : filters.hdr === 'SDR' ? q && !q.hdr.length : q?.hdr.includes(filters.hdr))) return false;
    }
    if (filters.audio) { const a = bestQuality(x)?.audio; if (!a || !(filters.audio === 'Atmos' ? a.atmos : a.codec === filters.audio)) return false; }
    const has = (role, wanted) => { const w = wanted.toLowerCase(); return people(x, role).some(n => n.toLowerCase().includes(w)); };
    if (filters.director && !has('director', filters.director)) return false;
    if (filters.actor && !has('cast', filters.actor)) return false;
    return true;
  }
  function sorted(items) {
    const a = items.filter(matches);
    const byTitle = (p, q) => title(p).localeCompare(title(q), undefined, { numeric: true });
    const by = {
      newest: (p, q) => String(q.added || q.modified || '').localeCompare(String(p.added || p.modified || '')),
      size: (p, q) => (q.size || 0) - (p.size || 0),
      year: (p, q) => (yearOf(q) || 0) - (yearOf(p) || 0) || byTitle(p, q),
      rating: (p, q) => ratingOf(q) - ratingOf(p) || byTitle(p, q),
      name: byTitle,
    }[E.sort.value] || byTitle;
    return a.sort(by);
  }
  function syncFilterInputs() {
    E.yearFrom.value = filters.yearFrom; E.yearTo.value = filters.yearTo; E.genre.value = filters.genre;
    E.quality.value = filters.quality; E.hdr.value = filters.hdr; E.audio.value = filters.audio;
    E.director.value = filters.director; E.actor.value = filters.actor;
  }
  function renderChips() {
    E.chips.replaceChildren();
    const active = activeFilters();
    E.filterCount.hidden = !active.length;
    E.filterCount.textContent = active.length;
    for (const [key, value] of active) {
      const chip = document.createElement('button');
      chip.type = 'button'; chip.className = 'chip';
      chip.setAttribute('aria-label', `Remove filter ${FILTER_LABELS[key]} ${value}`);
      const label = document.createElement('span'); label.textContent = FILTER_LABELS[key];
      chip.append(label, document.createTextNode(key === 'hdr' ? HDR_NAMES[value] || value : String(value)));
      chip.insertAdjacentHTML('beforeend', CLOSE_ICON);
      chip.addEventListener('click', () => { filters[key] = ''; syncFilterInputs(); render(true); });
      E.chips.append(chip);
    }
  }
  function setFilter(key, value) { filters[key] = value; render(true); }
  /** "Everything by this director/actor": reset other filters, show results across movies and series. */
  function showPerson(role, name) {
    for (const k of Object.keys(filters)) filters[k] = '';
    filters[role] = name;
    E.search.value = '';
    syncFilterInputs();
    close();
    if (location.hash && location.hash !== '#home') location.hash = '#home'; else render(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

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
  E.filterToggle.addEventListener('click', () => {
    const open = E.filterPanel.hidden;
    E.filterPanel.hidden = !open;
    E.filterToggle.setAttribute('aria-expanded', String(open));
    placeFilterPanel(E.filterPanel, E.filterToggle);
  });
  watchFloatingPanel(E.filterPanel, E.filterToggle);
  for (const [el, key] of [[E.yearFrom, 'yearFrom'], [E.yearTo, 'yearTo'], [E.genre, 'genre'], [E.quality, 'quality'], [E.hdr, 'hdr'], [E.audio, 'audio']]) el.addEventListener('change', () => setFilter(key, el.value));
  for (const [el, key] of [[E.director, 'director'], [E.actor, 'actor']]) {
    let t;
    el.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => setFilter(key, el.value.trim()), 200); });
  }
  $('#clearFilters').addEventListener('click', () => { for (const k of Object.keys(filters)) filters[k] = ''; syncFilterInputs(); render(true); });

  /* =====================================================================
   * rendering
   * ===================================================================== */
  const episodeIndex = x => {
    if (Number.isInteger(Number(x.season)) && Number.isInteger(Number(x.episode)) && x.season !== null && x.episode !== null && Number(x.episode) > 0)
      return { season: Number(x.season), episode: Number(x.episode) };
    const raw = decode((x.name || '') + ' ' + (x.dir || ''));
    const m = raw.match(/\bS(\d{1,2})[ ._-]*E(\d{1,3})\b/i) || raw.match(/\b(\d{1,2})x(\d{1,3})\b/i);
    if (m) return { season: Number(m[1]), episode: Number(m[2]) };
    const season = raw.match(/\bSeason[ ._-]*(\d{1,2})\b/i) || raw.match(/(?:^|[ /])S(\d{1,2})(?:[ /]|$)/i);
    const ep = (x.name || '').match(/\b(?:Episode|Ep)[ ._-]*(\d{1,3})\b/i) || (season && (x.name || '').match(/^(\d{1,3})(?:[ ._-]|$)/));
    return season && ep ? { season: Number(season[1]), episode: Number(ep[1]) } : null;
  };
  /* quality: resolution judged by width (a 3840×1600 scope film is still 4K), every HDR format (DV + HDR10 hybrids get both)
     and the main audio track. From the plugin's ffprobe reading; until a file is read, from the release name.
     A series shows its best episode. */
  function resolutionOf(w) { return w >= 6000 ? '8K' : w >= 3200 ? '4K' : w >= 2200 ? '1440p' : w >= 1600 ? '1080p' : w >= 1100 ? '720p' : 'SD'; }
  const RANK = { SD: 1, '720p': 2, '1080p': 3, '1440p': 4, '4K': 5, '8K': 6 };
  const HDR_ORDER = ['DV', 'HDR10+', 'HDR10', 'HLG'];
  function fileQuality(f) {
    const v = f.video;
    const n = decode((f.name || '') + ' ' + (f.dir || '')).replace(/[._]/g, ' ');
    const nameAudio = () => {
      const atmos = /\batmos\b/i.test(n);
      const c = /\btrue ?hd\b/i.test(n) ? 'TrueHD' : /\bdts ?x\b|\bdts:x\b/i.test(n) ? 'DTS:X' : /\bdts ?hd ?ma\b|\bdts ?hd\b/i.test(n) ? 'DTS-HD MA' : /\bdts\b/i.test(n) ? 'DTS'
        : /\b(?:ddp|dd\+|e ?ac3)/i.test(n) ? 'DD+' : /\b(?:dd|ac3)(?: ?[257] ?[01])?\b/i.test(n) ? 'DD' : /\baac\b/i.test(n) ? 'AAC' : /\bflac\b/i.test(n) ? 'FLAC' : '';
      const ch = n.match(/\b(?:ddp|dd\+|dd|ac3|eac3|aac|dts(?: ?hd(?: ?ma)?)?|true ?hd|flac|atmos|opus)[ -]?([1-7][ .][01])\b/i)?.[1]?.replace(' ', '.') || '';
      return c ? { label: [c, atmos && c !== 'DTS:X' ? 'Atmos' : '', ch].filter(Boolean).join(' '), codec: c, atmos } : null;
    };
    if (v?.w) return { res: resolutionOf(v.w), hdr: [...(v.hdr || [])], audio: v.audio ? { label: v.audio, codec: v.ac, atmos: v.atmos } : nameAudio() };
    const res = /\b(?:4320p|8k)\b/i.test(n) ? '8K' : /\b(?:2160p|4k|uhd)\b/i.test(n) ? '4K' : /\b1440p\b/i.test(n) ? '1440p' : /\b1080[pi]\b/i.test(n) ? '1080p' : /\b720p\b/i.test(n) ? '720p' : /\b(?:576p|480p|dvd(?:rip)?)\b/i.test(n) ? 'SD' : '';
    const hdr = [];
    if (/\b(?:dv|dovi|dolby ?vision)\b/i.test(n)) hdr.push('DV');
    if (/\bhdr10\+|\bhdr10 ?plus\b/i.test(n)) hdr.push('HDR10+'); else if (/\bhdr(?:10)?\b/i.test(n)) hdr.push('HDR10');
    if (/\bhlg\b/i.test(n)) hdr.push('HLG');
    const audio = nameAudio();
    return res || hdr.length || audio ? { res, hdr, audio } : null;
  }
  function bestQuality(x) {
    if (x._q !== undefined) return x._q;
    let best = null;
    const score = q => (RANK[q.res] || 0) * 10 + q.hdr.length;
    for (const f of x.kind === 'movie' ? [x] : x.kind === 'collection' ? x.movies.flatMap(m => m.episodes || [m]) : x.episodes || []) {
      const q = fileQuality(f); if (!q) continue;
      if (!best || score(q) > score(best)) best = q;
    }
    if (best) best.hdr.sort((a, b) => HDR_ORDER.indexOf(a) - HDR_ORDER.indexOf(b));
    return (x._q = best);
  }
  function qualityBadges(x) {
    const q = bestQuality(x); if (!q) return [];
    return [[q.res, ...q.hdr].filter(Boolean).join(' '), q.audio?.label || ''].filter(Boolean);
  }
  function poster(x, opts = {}) {
    const b = document.createElement('button');
    b.className = 'media-card'; b.type = 'button';
    b.setAttribute('aria-label', 'Open ' + title(x));
    const art = x.artwork?.posterSrc || x.artwork?.poster || x.poster;
    const still = x.stillFile ? stillUrl(x.stillFile) : null;
    const sub = x.kind === 'collection' ? [plural(x.movies.length, 'movie'), x.years && yearSpan(x)].filter(Boolean).join(' · ')
      : [x.hidden ? 'hidden' : '', yearOf(x), x.artwork?.genres?.slice(0, 2).join(' · '), x.kind === 'series' ? x.episodes.length + ' episodes' : ''].filter(Boolean).join(' · ');
    if (x.kind === 'collection') b.classList.add('collection');
    if (x.hidden) b.classList.add('hidden-title');
    // no poster: frame 0 is the card image, shown whole on a blurred copy of itself (a film is wide, the card tall).
    // Frames of the film play in the fly-out card instead, where they fit.
    const cover = art || still;
    b.innerHTML = `<span class="art${art ? '' : still ? ' from-still' : ''}">${!art && still ? '<i class="fill"></i>' : ''}${cover ? `<img class="cover" loading="lazy" decoding="async" src="${esc(cover)}" alt="">` : VIDEO_ICON}`
      + `${(q => q.length ? `<span class="formats">${q.map(t => `<span class="format">${esc(t)}</span>`).join('')}</span>` : '')(qualityBadges(x))}</span>`
      + `<span class="media-title">${esc(title(x))}</span><span class="media-sub">${esc(sub)}</span>`;
    const img = b.querySelector('img.cover'), artBox = b.querySelector('.art');
    if (img) img.addEventListener('error', () => {
      if (still && img.src.indexOf('/still?') < 0) { artBox.classList.add('from-still'); artBox.prepend(Object.assign(document.createElement('i'), { className: 'fill' })); img.src = still; }
      else img.replaceWith(document.createRange().createContextualFragment(VIDEO_ICON));
    });
    if (img) img.addEventListener('load', () => { const f = artBox.querySelector(':scope > .fill'); if (f && artBox.classList.contains('from-still')) f.style.backgroundImage = `url("${img.src}")`; });
    if (x.kind !== 'collection') flyout(b, x);
    b.addEventListener('click', () => opts.onClick ? opts.onClick() : x.kind === 'collection' ? (location.hash = collectionHash(x)) : open(x));
    if (x.kind === 'collection') b.setAttribute('aria-label', `Open collection ${title(x)}, ${plural(x.movies.length, 'movie')}`);
    return b;
  }
  /* home rows: arrows at either end to page through the covers with a mouse (touch just swipes) */
  const ARROW = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'}"/></svg>`;
  function withArrows(row) {
    const wrap = document.createElement('div'); wrap.className = 'row-wrap';
    const btn = dir => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'row-arrow ' + (dir < 0 ? 'prev' : 'next');
      b.setAttribute('aria-label', dir < 0 ? 'Scroll back' : 'Scroll on'); b.tabIndex = -1; b.innerHTML = ARROW(dir);
      b.addEventListener('click', () => {
        const card = row.firstElementChild?.getBoundingClientRect().width || 160;
        const step = Math.max(card, Math.floor((row.clientWidth - card / 2) / (card + 14)) * (card + 14)); // whole cards, keeping one in view
        row.scrollBy({ left: dir * step, behavior: 'smooth' });
      });
      return b;
    };
    const prev = btn(-1), next = btn(1);
    const update = () => {
      const max = row.scrollWidth - row.clientWidth;
      prev.hidden = row.scrollLeft <= 4; next.hidden = row.scrollLeft >= max - 4;
      const art = row.querySelector('.art'); // centered on the covers, not the titles under them
      if (art) wrap.style.setProperty('--mid', (art.offsetTop + art.offsetHeight / 2) + 'px');
    };
    row.addEventListener('scroll', update, { passive: true });
    wrap.addEventListener('pointerenter', update);
    new ResizeObserver(update).observe(row);
    wrap.append(prev, row, next);
    return wrap;
  }

  /* the fly-out card: pointing at a cover (or reaching it with the keyboard) opens a wider card over it, with
     frames of the film playing in their own shape, the year, length, genres, quality and the start of the story */
  let frameCount = 1;
  const HOLD = 1700; // ms per frame
  const fly = { el: null, card: null, x: null, timer: 0, hideTimer: 0, frames: 0, n: 0, top: 0, seq: 0, bad: new Set() };
  const canHover = matchMedia('(hover: hover) and (pointer: fine)');
  const kbd = () => document.documentElement.classList.contains('kbd');
  function flyEl() {
    if (fly.el) return fly.el;
    const el = document.createElement('div');
    el.className = 'flyout'; el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="fly-pic"><img alt=""><img alt=""><span class="fly-fallback"></span></div><div class="fly-body"><div class="fly-title"></div><div class="fly-meta"></div><div class="fly-badges"></div><p class="fly-text"></p></div>';
    el.addEventListener('pointerenter', () => clearTimeout(fly.hideTimer));
    el.addEventListener('pointerleave', () => hideFly(80));
    el.addEventListener('click', () => { const c = fly.card; hideFly(0); c?.click(); });
    document.body.append(el);
    addEventListener('scroll', () => { if (fly.card) placeFly(); }, { capture: true, passive: true });
    addEventListener('resize', () => hideFly(0));
    return (fly.el = el);
  }
  function flyout(card, x) {
    card.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch' && canHover.matches) { clearTimeout(fly.hideTimer); clearTimeout(fly.timer); fly.timer = setTimeout(() => showFly(card, x), fly.card ? 120 : 450); } });
    card.addEventListener('pointerleave', () => { clearTimeout(fly.timer); hideFly(120); });
    card.addEventListener('focus', () => { if (kbd()) { clearTimeout(fly.timer); fly.timer = setTimeout(() => showFly(card, x), 160); } });
    card.addEventListener('blur', () => { if (kbd()) hideFly(0); });
    card.addEventListener('click', () => hideFly(0));
  }
  function showFly(card, x) {
    if (!card.isConnected || E.viewer.open) return;
    const el = flyEl();
    fly.card = card; fly.x = x; fly.seq++; fly.bad.clear();
    const imgs = el.querySelectorAll('.fly-pic img');
    for (const i of imgs) { i.classList.remove('on'); i.removeAttribute('src'); }
    const backdrop = x.artwork?.backdropSrc || x.artwork?.backdrop;
    el.classList.toggle('no-pic', !x.stillFile && !backdrop);
    el.querySelector('.fly-fallback').style.backgroundImage = backdrop ? `url(${JSON.stringify(backdrop)})` : '';
    el.querySelector('.fly-title').textContent = title(x);
    el.querySelector('.fly-meta').textContent = [yearOf(x), x.kind === 'series' ? plural(x.episodes.length, 'episode') : x.artwork?.runtime, x.artwork?.genres?.slice(0, 3).join(' · '), x.artwork?.rating ? '★ ' + x.artwork.rating : ''].filter(Boolean).join('  ·  ');
    const badges = el.querySelector('.fly-badges'); badges.replaceChildren(...qualityBadges(x).map(t => Object.assign(document.createElement('span'), { className: 'format', textContent: t })));
    el.querySelector('.fly-text').textContent = x.artwork?.overview || '';
    placeFly();
    el.classList.add('open');
    // frames: start from the first, then one after another
    fly.frames = x.stillFile ? frameCount : 0; fly.n = -1; fly.top = 0;
    clearTimeout(fly.frameTimer);
    if (fly.frames) nextFrame(fly.seq);
  }
  function nextFrame(mine) {
    if (mine !== fly.seq || !fly.card) return;
    let tries = fly.frames;
    do { fly.n = (fly.n + 1) % fly.frames; } while (--tries && fly.bad.has(fly.n));
    if (fly.bad.has(fly.n)) return;
    const n = fly.n, url = stillUrl(fly.x.stillFile) + (n ? '&n=' + n : '');
    const pre = new Image(); pre.decoding = 'async';
    pre.onload = () => {
      if (mine !== fly.seq) return;
      const imgs = fly.el.querySelectorAll('.fly-pic img'), show = imgs[fly.top ^ 1], hide = imgs[fly.top];
      show.src = url; show.classList.add('on'); hide.classList.remove('on'); fly.top ^= 1;
      if (fly.frames > 1) fly.frameTimer = setTimeout(() => nextFrame(mine), HOLD);
    };
    pre.onerror = () => { fly.bad.add(n); if (mine === fly.seq && fly.bad.size < fly.frames) fly.frameTimer = setTimeout(() => nextFrame(mine), 50); };
    pre.src = url;
  }
  // over the cover, a little wider than two covers, kept inside the window
  function placeFly() {
    const el = fly.el, card = fly.card; if (!el || !card) return;
    const art = (card.querySelector('.art') || card).getBoundingClientRect();
    if (art.bottom < 0 || art.top > innerHeight || !card.isConnected) return hideFly(0);
    const w = Math.round(Math.min(440, Math.max(300, art.width * 2.1), innerWidth - 24));
    el.style.width = w + 'px';
    const h = el.offsetHeight, picH = w * 9 / 16;
    let left = art.left + art.width / 2 - w / 2, top = art.top + art.height / 2 - picH / 2 - 8;
    left = Math.max(12, Math.min(left, innerWidth - w - 12));
    top = Math.max(12, Math.min(top, innerHeight - h - 12));
    el.style.left = Math.round(left) + 'px'; el.style.top = Math.round(top) + 'px';
    el.style.transformOrigin = `${Math.round(art.left + art.width / 2 - left)}px ${Math.round(art.top + art.height / 2 - top)}px`;
  }
  function hideFly(ms) {
    clearTimeout(fly.hideTimer);
    const go = () => { if (!fly.el) return; fly.el.classList.remove('open'); fly.card = null; fly.seq++; clearTimeout(fly.frameTimer); };
    if (ms) fly.hideTimer = setTimeout(go, ms); else go();
  }

  /* continue watching: what you started and didn't finish (on a PC or in the app), newest first, and
     for a series whose last watched episode is done, the one after it. Each can be forgotten. */
  let progress = {};
  async function loadProgress() { try { progress = await req('progress') || {}; } catch { progress = {}; } }
  const watched = r => r?.done || (r?.dur > 0 && r.pos >= r.dur * 0.9); // 90% in counts as watched
  // where a series carries on: the episode watched last, or the one after it once that's done (null when there's nothing to carry on)
  function seriesResume(x) {
    let file = null, r = null;
    for (const e of x.episodes) { const p = progress[e.file]; if (p && (!r || (p.at || 0) > (r.at || 0))) { r = p; file = e.file; } }
    if (!r) return null;
    const eps = x.episodes.map(e => ({ ...e, position: episodeIndex(e) })).sort(seasonSort);
    if (watched(r)) { // finished that one: the next episode, if it hasn't been watched yet
      const nxt = eps[eps.findIndex(e => e.file === file) + 1];
      return nxt && !watched(progress[nxt.file]) ? { ep: nxt, pos: progress[nxt.file]?.pos || 0, dur: progress[nxt.file]?.dur || 0, next: true, from: file } : null;
    }
    return r.pos > 0 ? { ep: eps.find(e => e.file === file), pos: r.pos, dur: r.dur || 0 } : null;
  }
  function continueList() {
    const where = new Map();
    for (const x of grouped) for (const ep of x.episodes) where.set(ep.file, { x, ep });
    const out = [], seriesSeen = new Set();
    const entries = Object.entries(progress).filter(([f]) => where.has(f)).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
    for (const [file, r] of entries) {
      const { x, ep } = where.get(file);
      if (x.kind === 'series') {
        if (seriesSeen.has(x.file)) continue; // one card per series: the latest
        seriesSeen.add(x.file);
        const it = seriesResume(x); if (it) out.push({ x, ...it });
        continue;
      }
      if (!watched(r) && r.pos > 0) out.push({ x, ep, pos: r.pos, dur: r.dur || 0 });
    }
    return out.slice(0, homeCount());
  }
  const left = (pos, dur) => { const m = Math.max(1, Math.round((dur - pos) / 60)); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min left` : `${m} min left`; };
  function continueSection(items) {
    const el = document.createElement('section'); el.className = 'featured-section continue-section';
    const head = document.createElement('div'); head.className = 'featured-heading';
    const h = document.createElement('span'); h.className = 'featured-link continue-title'; h.textContent = 'continue watching';
    head.append(h);
    const row = document.createElement('div'); row.className = 'featured-row';
    for (const it of items) row.append(continueCard(it, el));
    el.append(head, withArrows(row));
    return el;
  }
  function continueCard(it, sectionEl) {
    const card = poster(it.x, { onClick: () => open(it.x, it.ep.file) });
    card.classList.add('resume');
    const pos = it.ep.position || episodeIndex(it.ep);
    const code = it.x.kind === 'series' && pos ? `S${String(pos.season).padStart(2, '0')}E${String(pos.episode).padStart(2, '0')}` : '';
    card.querySelector('.media-sub').textContent = [it.next ? (code ? 'next · ' + code : 'next episode') : code, it.pos && it.dur ? left(it.pos, it.dur) : ''].filter(Boolean).join(' · ') || 'started';
    card.setAttribute('aria-label', `Continue ${title(it.x)}${code ? ' ' + code : ''}`);
    const art = card.querySelector('.art');
    if (it.pos && it.dur) {
      const bar = document.createElement('span'); bar.className = 'resume-bar';
      bar.innerHTML = `<i style="width:${Math.min(100, Math.max(2, it.pos / it.dur * 100)).toFixed(1)}%"></i>`;
      art.append(bar);
    }
    // forget it: the × on the cover (Delete with the keyboard)
    const forget = document.createElement('span');
    forget.className = 'forget'; forget.setAttribute('role', 'button'); forget.setAttribute('aria-label', 'Remove from continue watching'); forget.title = 'remove from continue watching'; forget.dataset.arrowSkip = '';
    forget.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
    const drop = async () => {
      const file = it.next ? it.from : it.ep.file; // a suggested next episode goes by forgetting the one before
      card.classList.add('forgetting');
      try {
        await fetch('/~/media-suite/progress', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' }, body: JSON.stringify({ file, forget: true }) });
        delete progress[file];
      } catch {}
      hideFly(0);
      const row = card.parentElement, nextFocus = card.nextElementSibling || card.previousElementSibling;
      setTimeout(() => { card.remove(); if (!row.querySelector('.media-card')) sectionEl.remove(); else if (document.documentElement.classList.contains('kbd')) nextFocus?.focus(); }, 180);
    };
    forget.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); drop(); });
    card.addEventListener('keydown', e => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); drop(); } });
    art.append(forget);
    return card;
  }
  // back to the page (from the player, the app or another tab): the row catches up
  document.addEventListener('visibilitychange', async () => {
    if (!document.hidden && E.viewer.open && selected?.kind === 'series') { const x = selected; await loadProgress(); if (selected === x) renderResume(x); return; }
    if (document.hidden || routeKind() !== 'all' || filtering() || E.viewer.open) return;
    const before = JSON.stringify(progress); await loadProgress();
    if (JSON.stringify(progress) !== before) render(true);
  });

  /* newly added: the latest arrivals, films and series together (a series counts from its newest episode) */
  const NEW_DAYS = 60;
  function newlyAdded() {
    const since = new Date(Date.now() - NEW_DAYS * 86400000).toISOString();
    return grouped.filter(x => x.kind !== 'collection' && String(x.added || '') > since)
      .sort((a, b) => String(b.added).localeCompare(String(a.added)))
      .slice(0, homeCount());
  }
  const ago = iso => {
    const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
    return d <= 0 ? 'added today' : d === 1 ? 'added yesterday' : d < 14 ? `added ${d} days ago` : `added ${Math.round(d / 7)} weeks ago`;
  };
  function newlyAddedSection(items) {
    const el = document.createElement('section'); el.className = 'featured-section new-section';
    const head = document.createElement('div'); head.className = 'featured-heading';
    const h = document.createElement('span'); h.className = 'featured-link continue-title'; h.textContent = 'newly added'; // films and series together: no single list to open
    head.append(h);
    const row = document.createElement('div'); row.className = 'featured-row';
    for (const x of items) {
      const card = poster(x);
      if (x.kind === 'series') { // which episode is new
        const newest = x.episodes.reduce((a, b) => String(b.added || '') > String(a.added || '') ? b : a);
        const pos = episodeIndex(newest);
        card.querySelector('.media-sub').textContent = [pos ? 'new · ' + episodeCode({ position: pos }) : 'new episodes', ago(x.added)].join(' · ');
      } else card.querySelector('.media-sub').textContent = [x.year || x.artwork?.year, ago(x.added)].filter(Boolean).join(' · ');
      row.append(card);
    }
    el.append(head, withArrows(row));
    return el;
  }

  const yearSpan = c => c.years[0] === c.years[1] ? String(c.years[0]) : `${c.years[0]}–${c.years[1]}`;
  // the window got wider (rotated, maximised, a bigger screen): top the rows up without reshuffling what's shown
  let topUpTimer = 0;
  addEventListener('resize', () => {
    clearTimeout(topUpTimer);
    topUpTimer = setTimeout(() => {
      if (routeKind() !== 'all' || filtering()) return;
      const n = homeCount();
      let grew = false;
      for (const type of ['movie', 'collection', 'series']) {
        if (samples[type].length >= n) continue;
        const have = new Set(samples[type].map(x => x.file));
        const more = shuffle(homeList(type).filter(x => !have.has(x.file))).slice(0, n - samples[type].length);
        if (more.length) { samples[type].push(...more); grew = true; }
      }
      if (grew) render(true);
    }, 250);
  });
  function shuffle(items) { const a = [...items]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  // the home page rows: a fresh random pick each visit (titles shown last time go to the back)
  const homeList = type => type === 'collection' ? collections : grouped.filter(x => x.kind === type);
  // enough cards to fill the row on any screen (a 4K screen fits ~19), plus a few to scroll to
  function homeCount() {
    const w = document.querySelector('.featured-row')?.clientWidth || document.documentElement.clientWidth - 48;
    const card = Math.min(190, Math.max(132, innerWidth * .12)) + 14;
    return Math.min(60, Math.max(12, Math.ceil(w / card) + 4));
  }
  function sampleSections() {
    for (const type of ['movie', 'collection', 'series']) {
      const previous = new Set(samples[type].map(x => x.file));
      const current = homeList(type);
      samples[type] = [...shuffle(current.filter(x => !previous.has(x.file))), ...shuffle(current.filter(x => previous.has(x.file)))].slice(0, homeCount());
    }
  }
  const routeKind = () => { const h = location.hash.replace(/^#/, '').toLowerCase(); return h === 'movies' || h.startsWith('movies/') ? 'movie' : h === 'collections' || h.startsWith('collections/') ? 'collection' : h === 'series' ? 'series' : 'all'; };
  // #movies/Alien%20Collection — the collection's folder name
  const routeCollection = () => { const m = location.hash.match(/^#(?:movies|collections)\/(.+)$/i); if (!m) return null; const k = decode(m[1]); return collections.find(c => c.slug === k) || null; };
  const collectionHash = c => '#collections/' + encodeURIComponent(c.slug);
  const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

  function section(type, items, { grid, total }) {
    const el = document.createElement('section');
    el.className = 'featured-section';
    const head = document.createElement('div'); head.className = 'featured-heading';
    const link = document.createElement('a');
    link.href = type === 'series' ? '#series' : type === 'collection' ? '#collections' : '#movies'; link.className = 'featured-link';
    link.textContent = type === 'movie' ? 'movies' : type === 'collection' ? 'collections' : 'series';
    link.insertAdjacentHTML('beforeend', ' <span aria-hidden="true">→</span>');
    const count = document.createElement('span'); count.className = 'featured-count';
    count.textContent = plural(total, type === 'movie' ? 'movie' : type === 'collection' ? 'collection' : 'title');
    head.append(link, count);
    const row = document.createElement('div');
    row.className = grid ? 'results-grid' : 'featured-row';
    for (const x of items) row.append(poster(x));
    if (!items.length) { const p = document.createElement('p'); p.className = 'featured-empty'; p.textContent = filtering() ? 'nothing matches here.' : 'no titles yet.'; row.append(p); }
    el.append(head, grid ? row : withArrows(row));
    return el;
  }
  function appendNext() {
    if (kind === 'all' || shown >= renderedData.length) return;
    const next = renderedData.slice(shown, shown + PAGE), f = document.createDocumentFragment();
    for (const x of next) f.append(poster(x));
    E.library.append(f);
    shown += next.length;
  }
  function fillViewport() {
    if (kind === 'all' || shown >= renderedData.length) return;
    if (E.sentinel.getBoundingClientRect().top < innerHeight + 500) { appendNext(); requestAnimationFrame(fillViewport); }
  }
  function render(reset = true) {
    kind = routeKind();
    const home = kind === 'all';
    renderChips();
    E.home.hidden = !home; E.category.hidden = home; E.sentinel.hidden = home;
    $('#sort').hidden = home && !filtering(); // the home rows are a random pick: sorting only means something in lists and results
    const coll = kind === 'movie' || kind === 'collection' ? routeCollection() : null;
    const under = coll || kind === 'collection' ? 'collections' : kind === 'movie' ? 'movies' : 'series';
    E.crumbCategory.hidden = home;
    E.crumbCategory.textContent = home ? '' : '/' + under;
    E.crumbCategory.href = home ? '' : '#' + under;
    E.crumbCollection.hidden = !coll;
    if (coll) { E.crumbCollection.textContent = '/' + title(coll); E.crumbCollection.href = collectionHash(coll); }
    if (home) {
      if (!reset) return;
      E.home.replaceChildren();
      if (filtering()) {
        // results view: every match, both categories, as grids
        let total = 0;
        for (const type of ['movie', 'series']) {
          const items = sorted((query() ? groupedAll : grouped).filter(x => x.kind === type));
          total += items.length;
          if (items.length) E.home.append(section(type, items, { grid: true, total: items.length }));
        }
        if (!total) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = 'nothing matches these filters.'; E.home.append(p); }
        E.count.textContent = `${plural(total, 'match')}`.replace('matchs', 'matches');
        return;
      }
      const going = continueList();
      if (going.length) E.home.append(continueSection(going));
      for (const type of ['movie', 'collection', 'series']) {
        const items = samples[type].filter(x => homeList(type).includes(x));
        if (type === 'collection' && !items.length) continue;
        E.home.append(section(type, items, { grid: false, total: homeList(type).length }));
      }
      const fresh = newlyAdded();
      if (fresh.length) E.home.append(newlyAddedSection(fresh));
      E.count.textContent = `${plural(grouped.length, 'title')} · ${plural(all.length, 'file')}`;
      return;
    }
    if (!reset) { appendNext(); return; }
    // inside a collection: its movies in release order (filters and search narrow them)
    renderedData = coll ? coll.movies.filter(matches) : kind === 'collection' ? sorted(collections) : sorted(browseList(kind));
    shown = 0;
    E.library.replaceChildren();
    E.count.textContent = coll ? `${plural(renderedData.length, 'movie')}${coll.years ? ' · ' + yearSpan(coll) : ''}`
      : `${plural(renderedData.length, kind === 'movie' ? 'title' : kind === 'collection' ? 'collection' : 'series').replace('seriess', 'series')}${filtering() ? ' match' : ''}`;
    if (!renderedData.length) {
      const e = document.createElement('p'); e.className = 'empty';
      e.textContent = all.length ? 'nothing matches.' : 'no media indexed yet — set the media folders in HFS admin.';
      E.library.append(e);
      return;
    }
    appendNext();
    requestAnimationFrame(fillViewport);
  }

  /* =====================================================================
   * title view
   * ===================================================================== */
  // ISO 639-2 codes as found in media files; bibliographic codes (chi, cze, dut…) mapped to names Intl knows.
  const LANG = { jap: 'Japanese', ger: 'German', fre: 'French', chi: 'Chinese', cze: 'Czech', dut: 'Dutch', gre: 'Greek', rum: 'Romanian', per: 'Persian', slo: 'Slovak', ice: 'Icelandic', alb: 'Albanian', arm: 'Armenian', baq: 'Basque', bur: 'Burmese', geo: 'Georgian', mac: 'Macedonian', mao: 'Maori', may: 'Malay', tib: 'Tibetan', wel: 'Welsh', und: 'Undetermined', zxx: 'None', mul: 'Multiple' };
  let langNames = null; try { langNames = new Intl.DisplayNames(['en'], { type: 'language' }); } catch {}
  const lang = x => {
    const code = String(x || '').toLowerCase();
    if (LANG[code]) return LANG[code];
    try { const name = langNames?.of(code); if (name && name.toLowerCase() !== code) return name; } catch {}
    return code.toUpperCase();
  };
  const languages = streams => [...new Set((Array.isArray(streams) ? streams : []).map(s => s.language).filter(Boolean).map(lang))].join(', ');

  function renderTechnical(x, meta) {
    const v = meta?.video, a = meta?.audio || [], sub = meta?.subtitles || [];
    const rows = [['file', x.name], ['size', human(x.size)]];
    const q = fileQuality(x), pv = x.video;
    if (pv?.w || v?.width) rows.push(['resolution', `${pv?.w || v.width} × ${pv?.h || v.height}${q?.res ? ' · ' + q.res : ''}`]);
    const vcodec = v?.codec || pv?.vc;
    if (vcodec || q?.hdr.length) rows.push(['video', [vcodec && String(vcodec).toUpperCase(), q?.hdr.length ? q.hdr.join(' + ') : v?.hdr].filter(Boolean).join(' · ')]);
    if (q?.audio) rows.push(['main audio', q.audio.label]);
    if (Number.isFinite(meta?.duration_seconds)) rows.push(['duration', Math.round(meta.duration_seconds / 60) + ' min']);
    if (a.length) rows.push(['audio', (languages(a) || a.length + ' track' + (a.length === 1 ? '' : 's')) + ' · ' + [...new Set(a.map(t => t.codec?.toUpperCase()).filter(Boolean))].join(', ')]);
    if (sub.length) rows.push(['subtitles', languages(sub) || sub.length + ' track' + (sub.length === 1 ? '' : 's')]);
    const el = $('#viewerMeta');
    el.replaceChildren();
    for (const [name, value] of rows) {
      const pair = document.createElement('span'); pair.className = 'technical-item';
      const label = document.createElement('span'); label.className = 'technical-label'; label.textContent = name;
      const data = document.createElement('span'); data.textContent = value;
      pair.append(label, data); el.append(pair);
    }
  }
  function renderCredits(x) {
    const box = $('#viewerCredits');
    box.replaceChildren();
    const personButton = (name, filterKey) => {
      if (!filterKey) { const s = document.createElement('span'); s.textContent = name; return s; }
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'person'; b.textContent = name; b.title = `everything with ${name}`;
      b.addEventListener('click', () => showPerson(filterKey, name));
      return b;
    };
    const row = (label, shown, hidden, filterKey) => {
      if (!shown.length && !hidden.length) return;
      if (!shown.length) { shown = hidden.slice(0, 4); hidden = hidden.slice(4); } // no top billing known: start with a few
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd');
      for (const n of shown) dd.append(personButton(n, filterKey));
      if (hidden.length) {
        const more = document.createElement('button');
        more.type = 'button'; more.className = 'more-people'; more.textContent = `see more (${hidden.length})`;
        more.setAttribute('aria-label', `Show ${hidden.length} more ${label}`);
        more.addEventListener('click', () => { more.remove(); for (const n of hidden) dd.append(personButton(n, filterKey)); });
        dd.append(more);
      }
      box.append(dt, dd);
    };
    const director = list(x.artwork?.director), writer = list(x.artwork?.writer);
    row('directed by', director.slice(0, 6), director.slice(6), 'director');
    // main cast = Cinemeta's top-billed stars; the rest comes from Wikidata
    const main = list(x.artwork?.cast);
    row('cast', main.slice(0, 8), [...main.slice(8), ...list(x.artwork?.castMore)], 'actor');
    row('written by', writer.slice(0, 4), writer.slice(4), null);
  }

  /* ---------- series ---------- */
  function cleanEpisodeTitle(ep) {
    const n = ep.position?.episode;
    let raw = String(ep.name || '').replace(/\.[^.]+$/, '');
    raw = raw.replace(/[._]+/g, ' ').replace(/\bS\d{1,2}\s*E\d{1,3}\b/i, ' ').replace(/\b\d{1,2}x\d{1,3}\b/i, ' ');
    raw = raw.replace(/\b(?:2160p|1080p|720p|480p|WEB[- ]?DL|WEBRip|BluRay|BDRip|HDRip|DVDRip|DSNP|AMZN|NF|HMAX|FLUX|HEVC|H\.?265|H\.?264|x265|x264|DDP(?:5\.?1)?|Atmos|DOVI|DV|HDR10?|REMUX|AAC|EAC3|AC3)\b.*$/i, '');
    raw = raw.replace(/\([^)]*\)?|\[[^\]]*\]?/g, ' ');
    const show = selected ? title(selected) : '';
    if (show) raw = raw.replace(new RegExp('^\\s*' + show.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s._-]+'), 'i'), ' ');
    raw = raw.replace(/\b(?:19|20)\d{2}\b/g, ' ').replace(/(?:\s*-\s*){2,}/g, ' - ');
    raw = raw.replace(/^[\s\-.:]+|[\s\-.:(]+$/g, '').replace(/\s+/g, ' ').trim();
    return raw && raw.length < 65 ? raw : (n ? `Episode ${n}` : 'Episode');
  }
  const seasonSort = (a, b) => (a.position?.season ?? 999) - (b.position?.season ?? 999) || (a.position?.episode ?? 999) - (b.position?.episode ?? 999) || a.name.localeCompare(b.name, undefined, { numeric: true });
  const episodeCode = ep => ep.position ? `S${String(ep.position.season).padStart(2, '0')}E${String(ep.position.episode).padStart(2, '0')}` : 'S??E??';
  let episodeRequest = 0, seriesRecords = [];
  function episodeTechnical(meta, ep) {
    const out = [], q = ep ? fileQuality(ep) : null;
    if (q?.res) out.push([q.res, ...q.hdr].join(' '));
    else if (meta?.video?.width && meta?.video?.height) out.push(`${meta.video.width} × ${meta.video.height}`);
    if (meta?.video?.codec) out.push(String(meta.video.codec).toUpperCase());
    if (!q?.res && meta?.video?.hdr) out.push(meta.video.hdr);
    if (q?.audio) out.push(q.audio.label);
    if (meta?.audio?.length) out.push(`audio: ${languages(meta.audio) || meta.audio.length + ' tracks'}`);
    if (meta?.subtitles?.length) out.push(`subtitles: ${languages(meta.subtitles) || meta.subtitles.length + ' tracks'}`);
    return out;
  }
  function inlineEpisodePanel(ep) {
    const box = document.createElement('section');
    box.className = 'episode-expanded'; box.setAttribute('aria-label', 'Selected episode details');
    const info = ep.info || {};
    const h = document.createElement('h3'); h.textContent = `${episodeCode(ep)} · ${info.title || cleanEpisodeTitle(ep)}`;
    const synopsis = document.createElement('p'); synopsis.textContent = info.overview || 'No episode synopsis available.';
    const credits = document.createElement('div'); credits.className = 'episode-credits';
    for (const [label, value] of [['aired', info.released], ['runtime', info.runtime], ['director', (info.directors || []).join(', ')], ['cast', (info.cast || []).join(', ')]]) {
      if (!value) continue;
      const entry = document.createElement('span'); entry.textContent = label + ': ' + value; credits.append(entry);
    }
    const meta = document.createElement('div'); meta.className = 'episode-technical'; meta.dataset.technicalFor = ep.file;
    for (const value of episodeTechnical(ep.meta, ep)) { const pill = document.createElement('span'); pill.textContent = value; meta.append(pill); }
    const actions = document.createElement('div'); actions.className = 'episode-inline-actions';
    const act = (text, fn, primary = false, only = '') => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn' + (primary ? ' primary' : '') + (only ? ' ' + only : ''); b.textContent = text; b.addEventListener('click', fn); actions.append(b); };
    act('▶ play', () => $('#browserPlay').click(), true, 'here-only');
    act('▶ play on ' + pcLabel, () => $('#playPC').click(), true, 'pc-only');
    actions.append(downloadLink(ep));
    const folder = document.createElement('a'); folder.className = 'btn open-hfs'; folder.textContent = 'open in hfs'; folder.href = ep.dir; folder.target = '_blank'; folder.rel = 'noopener';
    actions.append(folder);
    const note = document.createElement('p'); note.className = 'episode-inline-notice'; note.setAttribute('role', 'status');
    box.append(h, makePath(ep.file, 'episode-expanded-path'), synopsis, credits, meta, actions, note);
    return box;
  }
  function fillEpisodeList(season) {
    const dest = $('#episodeList');
    // the list is rebuilt when episode details arrive: keep the keyboard where it was
    const was = document.activeElement, inList = dest.contains(was);
    const keep = inList ? (was.closest('.episode-row')?.dataset.file ? { row: was.closest('.episode-row').dataset.file } : was.classList.contains('primary') ? { play: true } : null) : null;
    dest.replaceChildren();
    for (const ep of seriesRecords.filter(z => (z.position?.season ?? -1) === season).sort(seasonSort)) {
      const info = ep.info || {}, isSelected = selectedFile?.file === ep.file;
      const row = document.createElement('button');
      row.type = 'button'; row.dataset.file = ep.file; row.className = 'episode-row'; row.classList.toggle('selected', isSelected); row.setAttribute('aria-expanded', String(isSelected));
      const picture = document.createElement('span'); picture.className = 'episode-thumb';
      const thumb = info.thumbnail || (stillsEnabled ? stillUrl(ep.file) : null);
      if (thumb) { const img = document.createElement('img'); img.src = thumb; img.alt = ''; img.loading = 'lazy'; img.addEventListener('error', () => { img.remove(); picture.innerHTML = icon('<path d="M9 7v10l8-5z"/>'); }, { once: true }); picture.append(img); }
      else picture.innerHTML = icon('<path d="M9 7v10l8-5z"/>');
      const body = document.createElement('span'); body.className = 'episode-body';
      const name = document.createElement('strong'); name.textContent = `${episodeCode(ep)} · ${info.title || cleanEpisodeTitle(ep)}`;
      const facts = document.createElement('span'); facts.className = 'episode-facts';
      facts.textContent = [info.released ? new Date(info.released).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '', durationOf(ep) ? Math.round(durationOf(ep) / 60) + ' min' : ''].filter(Boolean).join(' · ');
      const desc = document.createElement('span'); desc.className = 'episode-desc'; desc.textContent = info.overview || 'Episode details not available.';
      body.append(name, makePath(ep.file, 'episode-path'), facts, desc);
      row.append(picture, body);
      row.addEventListener('click', () => { if (isSelected) { selectedFile = null; fillEpisodeList(season); } else { chooseFile(ep); focusPlay(); } });
      dest.append(row);
      if (isSelected) dest.append(inlineEpisodePanel(ep));
    }
    if (keep?.play) [...dest.querySelectorAll('.btn.primary')].find(b => b.offsetParent)?.focus({ preventScroll: true });
    else if (keep?.row) [...dest.querySelectorAll('.episode-row')].find(r => r.dataset.file === keep.row)?.focus({ preventScroll: true });
  }
  /* "continue where you left off": at the top of a series that's in continue watching, the episode to carry on with,
     played on the chosen target from where you stopped (each target resumes by itself), no scrolling to find it */
  let noticeAt = null; // the line that tells how playback went: the resume box's when it started playback
  function renderResume(x) {
    const box = $('#resumeSeries'), it = x?.kind === 'series' ? seriesResume(x) : null;
    box.hidden = !it; box.replaceChildren(); noticeAt = null;
    if (!it) return;
    const ep = it.ep, info = seriesRecords.find(e => e.file === ep.file)?.info || {};
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn primary resume-play';
    b.textContent = it.next ? '▶ next episode' : '▶ continue where you left off';
    const what = document.createElement('span'); what.className = 'resume-what';
    what.textContent = [`${episodeCode(ep)} · ${info.title || cleanEpisodeTitle(ep)}`, it.pos && it.dur ? left(it.pos, it.dur) : ''].filter(Boolean).join(' · ');
    const line = document.createElement('div'); line.className = 'resume-line'; line.append(b, what);
    box.append(line);
    if (it.pos && it.dur) {
      const bar = document.createElement('span'); bar.className = 'resume-progress';
      bar.innerHTML = `<i style="width:${Math.min(100, Math.max(2, it.pos / it.dur * 100)).toFixed(1)}%"></i>`;
      box.append(bar);
    }
    const note = document.createElement('p'); note.className = 'viewer-notice resume-notice'; note.setAttribute('role', 'status');
    box.append(note);
    b.addEventListener('click', () => {
      const rec = seriesRecords.find(e => e.file === ep.file); if (!rec) return;
      chooseFile(rec); // opens it in the list too, with its play buttons
      const play = [...E.viewer.querySelectorAll('.episode-expanded .btn.primary')].find(el => el.offsetParent !== null);
      if (!play) { E.viewer.querySelector('.episode-expanded')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
      noticeAt = note; note.textContent = '';
      play.click();
    });
  }
  async function showSeries(x) {
    const generation = ++episodeRequest;
    const area = $('#seasonLibrary'); area.hidden = false;
    const episodes = x.episodes.map(ep => ({ ...ep, position: episodeIndex(ep), info: null }));
    seriesRecords = episodes;
    const seasons = [...new Set(episodes.filter(z => z.position).map(z => z.position.season))].sort((a, b) => a - b);
    if (episodes.some(ep => !ep.position)) seasons.push(-1); // never hide files without an episode number
    const picker = $('#seasonPicker'); picker.replaceChildren();
    if (!seasons.length) { area.hidden = true; $('#viewerNotice').textContent = 'No episodes indexed for this series.'; return; }
    for (const number of seasons) picker.append(new Option(number === -1 ? 'unnumbered' : number === 0 ? 'specials' : `season ${number}`, number));
    picker.value = String(seasons[0]);
    selectedFile = null;
    fillEpisodeList(seasons[0]);
    picker.onchange = () => { selectedFile = null; fillEpisodeList(Number(picker.value)); };
    // Episode titles/thumbnails load after the list is usable; never block navigation.
    req('episodes?file=' + encodeURIComponent(episodes[0]?.file || x.file)).then(result => {
      if (generation !== episodeRequest || selected !== x) return;
      const lookup = new Map((result.episodes || []).map(i => [i.season + ':' + i.episode, i]));
      for (const ep of episodes) ep.info = ep.position ? lookup.get(ep.position.season + ':' + ep.position.episode) : null;
      fillEpisodeList(Number(picker.value));
      if (!$('#resumeSeries').hidden && !noticeAt) renderResume(x); // now with the episode's title
      if (result.warning) console.warn('Episode metadata:', result.warning);
    }).catch(e => console.warn('Episode metadata unavailable', e));
    // where you left off, fresh (a phone or a PC may have moved it); opening doesn't wait long for it
    await Promise.race([loadProgress(), new Promise(r => setTimeout(r, 1500))]);
    if (generation === episodeRequest && selected === x) renderResume(x);
  }
  // the file itself, saved under its own name
  function downloadLink(x) {
    const a = document.createElement('a'); a.className = 'btn download-file'; a.textContent = '⤓ download'; a.href = x.file;
    let name = x.file.slice(x.file.lastIndexOf('/') + 1); try { name = decodeURIComponent(name); } catch {}
    a.download = name; a.title = 'download ' + name;
    return a;
  }
  async function chooseFile(x) {
    selectedFile = x; noticeAt = null;
    if (selected?.kind === 'series') {
      const picker = $('#seasonPicker');
      if (x.position && picker.value !== String(x.position.season)) picker.value = String(x.position.season);
      fillEpisodeList(Number(picker.value));
    } else renderTechnical(x, x.meta);
    $('#openFolder').href = x.dir;
    const dl = downloadLink(x); $('#downloadFile').href = dl.href; $('#downloadFile').download = dl.download;
    $('#viewerNotice').textContent = ''; $('#viewerNotice').dataset.warn = 'false';
    E.player.replaceChildren(); E.player.hidden = true;
    try {
      const r = await fetch('/~/media-suite/technical?file=' + encodeURIComponent(x.file), { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) return;
      const j = await r.json();
      if (selectedFile?.file !== x.file || !j.meta) return;
      x.meta = j.meta;
      if (selected?.kind === 'series') {
        const target = [...E.viewer.querySelectorAll('[data-technical-for]')].find(z => z.dataset.technicalFor === x.file);
        if (target) { target.replaceChildren(); for (const value of episodeTechnical(j.meta, x)) { const pill = document.createElement('span'); pill.textContent = value; target.append(pill); } }
      } else renderTechnical(x, j.meta);
    } catch {}
  }
  function displayPath(x) {
    if (x.kind === 'series' && Array.isArray(x.episodes)) {
      const dirs = [...new Set(x.episodes.map(z => z.dir || z.file?.replace(/[^/]*$/, '')).filter(Boolean))].sort();
      if (dirs.length === 1) return dirs[0];
      if (dirs.length > 1) return dirs.length <= 3 ? dirs.join(' · ') : `${dirs.slice(0, 2).join(' · ')} · +${dirs.length - 2} folders`;
    }
    return x.file || x.dir || '';
  }
  function open(x, file = null) {
    selected = x;
    $('#viewerTitle').textContent = title(x);
    $('#viewerFacts').textContent = [yearOf(x), x.artwork?.rating ? '★ ' + x.artwork.rating : null, x.artwork?.runtime || null, x.artwork?.genres?.join(' · ') || x.kind].filter(Boolean).join('  ·  ');
    $('#viewerOverview').textContent = x.artwork?.overview || 'No description available for this title.';
    renderCredits(x);
    const still = x.stillFile ? stillUrl(x.stillFile) : null;
    // the picture across the top, in cinema shape (2.4:1): a scope film's own frames fit whole, a 16:9 backdrop
    // loses only a little top and bottom (it used to be a thin 4:1 slice through the middle)
    const backdrop = x.artwork?.backdropSrc || x.artwork?.backdrop || still;
    $('#viewerBackdrop').style.backgroundImage = backdrop ? `url(${JSON.stringify(backdrop)})` : '';
    $('#viewerLocation').textContent = $('#viewerLocation').title = readablePath(displayPath(x));
    const posterBox = $('#viewerPoster'); posterBox.replaceChildren();
    const p = x.artwork?.posterSrc || x.artwork?.poster || x.poster || still;
    // no poster (or it fails to load): a frame of the film, shown whole on a blurred copy of itself
    const asFrame = () => { posterBox.classList.add('from-still'); posterBox.prepend(Object.assign(document.createElement('i'), { className: 'fill', style: `background-image:url("${still}")` })); };
    posterBox.classList.remove('from-still');
    if (p) {
      const img = document.createElement('img'); img.alt = ''; img.src = p;
      img.addEventListener('error', () => { if (still && p !== still && !posterBox.classList.contains('from-still')) { asFrame(); img.src = still; } else img.remove(); });
      posterBox.append(img);
      if (p === still) asFrame();
    }
    const series = x.kind === 'series';
    $('#resumeSeries').hidden = true; $('#resumeSeries').replaceChildren(); noticeAt = null; // a series fills it in once progress is read
    $('#seasonLibrary').hidden = !series; $('#viewerMeta').hidden = series; $('#viewerActions').hidden = series;
    renderTitleMenu(x);
    if (!$('.title-menu').hidden) window.msAccount?.into($('#titleMenu')); else window.msAccount?.back(); // one ☰ on screen
    if (!E.viewer.open) { E.viewer.showModal(); E.viewer.scrollTop = 0; }
    hideFly(0);
    window.msRemote?.mount(E.viewer); // a modal viewer makes the rest of the page inert: the remote moves in with it
    if (series) return showSeries(x).then(() => { const ep = file && seriesRecords.find(e => e.file === file); if (ep && selected === x) chooseFile(ep); focusPlay(); });
    else { chooseFile((file && x.episodes.find(e => e.file === file)) || x.episodes[0]); focusPlay(); }
  }
  // opened with the keyboard: straight onto "play" (for a series without a chosen episode, the first episode)
  function focusPlay() {
    if (!document.documentElement.classList.contains('kbd')) return;
    requestAnimationFrame(() => {
      const visible = el => el && el.offsetParent !== null && !el.disabled;
      const play = [...E.viewer.querySelectorAll('.episode-expanded .btn.primary, #resumeSeries .btn.primary, #viewerActions .btn.primary')].find(visible)
        || [...E.viewer.querySelectorAll('#episodeList button, .episode-row, #seasonLibrary button')].find(visible);
      if (play) { play.focus({ preventScroll: true }); play.scrollIntoView({ block: 'nearest' }); }
    });
  }
  function close() {
    episodeRequest++; selected = null; selectedFile = null;
    E.player.replaceChildren(); E.viewer.append(E.player);
    if (E.viewer.open) E.viewer.close();
    window.msRemote?.mount();
  }
  const clockOf = sec => { const t = Math.round(sec), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = String(t % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
  const noticeEl = () => noticeAt?.isConnected ? noticeAt : selected?.kind === 'series' ? E.viewer.querySelector('.episode-inline-notice') : $('#viewerNotice');
  function setPlaybackNotice(message) {
    const el = noticeEl();
    if (el) el.textContent = message;
  }

  /* ---------- playback ---------- */
  // where you stopped last time (shared by this page, the Android app and every device)
  const resumeAt = async file => { try { const r = await req('progress?file=' + encodeURIComponent(file)); return r.pos > 0 ? r.pos : 0; } catch { return 0; } };
  const saveProgress = (file, pos, dur) => fetch('/~/media-suite/progress', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' }, body: JSON.stringify({ file, pos, dur }) }).catch(() => {});
  const playItem = ep => ({
    file: ep.file, url: new URL(ep.file, location.href).href,
    title: title(selected || ep),
    subtitle: selected?.kind === 'series' ? [episodeCode({ ...ep, position: ep.position || episodeIndex(ep) }), ep.info?.name || ep.info?.title].filter(Boolean).join(' · ') : [ep.artwork?.year || selected?.artwork?.year].filter(Boolean).join(''),
  });
  /* "this pc": MPC-HC on the Windows computer you're on, through the Media Suite helper (a hfsmedia:// link it registered).
     The helper gets what the app gets: the file, its address, the titles, where you stopped and where to save the position;
     it asks the library for the next episode itself, like the app. */
  const b64url = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  $('#playPC').addEventListener('click', async () => {
    if (!selectedFile) return;
    if (!await checkPc()) { // the helper isn't running: where to get it
      const el = noticeEl();
      if (el) { const a = Object.assign(document.createElement('a'), { href: '/~/media-suite/MediaSuiteHelper.exe', textContent: 'Download MediaSuiteHelper.exe' }); a.download = ''; el.replaceChildren('The Media Suite helper isn\'t running on this computer. ', a, ', run it, then play again.'); }
      return;
    }
    const file = selectedFile.file, start = await resumeAt(file);
    const item = { ...playItem(selectedFile), start, progress: new URL('/~/media-suite/progress', location.href).href };
    if (viaPc) {
      try { await askPc('play', item); } catch (e) { return setPlaybackNotice(e.message); }
      return setPlaybackNotice(`Playing in MPC-HC on ${pcName}${start ? `, from ${clockOf(start)}` : ''}.` + (pcRemote ? ` Its remote is at ${pcRemote}` : ''));
    }
    location.href = 'hfsmedia://play/?d=' + b64url(JSON.stringify(item));
    setPlaybackNotice(start ? `Opening in MPC-HC on this PC, from ${clockOf(start)}.` : 'Opening in MPC-HC on this PC.');
  });
  $('#browserPlay').addEventListener('click', async () => {
    if (!selectedFile) return;
    const file = selectedFile.file, start = await resumeAt(file);
    // in the Android app: its own player (every format, subtitles, HDR), carrying on with the next episodes
    if (window.MediaSuiteApp?.play) {
      const eps = selected?.kind === 'series' ? selected.episodes.map(e => ({ ...e, position: e.position || episodeIndex(e) })).sort(seasonSort) : [];
      const after = eps.slice(eps.findIndex(e => e.file === file) + 1);
      window.MediaSuiteApp.play(JSON.stringify({ ...playItem(selectedFile), start, queue: after.map(playItem), progress: new URL('/~/media-suite/progress', location.href).href }));
      return;
    }
    // videos don't play in the browser: this pc or the download link
  });


  /* ---------- a title's menu (☰ in the viewer): edit details, change cover, find cover again, hide ---------- */
  const menu = $('#titleMenu'), menuBtn = $('#menuBtn'), editForm = $('#editForm');
  const setMenu = open => { menu.hidden = !open; menuBtn.setAttribute('aria-expanded', String(open)); };
  const tellViewer = (text, warn = false) => { const n = $('#viewerNotice'); n.textContent = text; n.dataset.warn = String(warn); };
  function renderTitleMenu(x, keepForm = false) {
    setMenu(false);
    $('.title-menu').hidden = !x.titleKey;
    if (!keepForm) editForm.hidden = true;
    const a = x.artwork || {};
    $('#hideToggle').textContent = x.hidden ? 'show again' : x.kind === 'series' ? 'hide series' : 'hide movie';
    $('#coverReset').textContent = a.customCover ? 'use the matched cover again' : 'find cover again';
    $('#adminFacts').textContent = [a.matched ? 'matched on Cinemeta' : 'not matched yet', a.customCover ? 'your cover' : '', a.edited ? 'details edited here' : '', x.hidden ? 'hidden' : ''].filter(Boolean).join(' · ');
    editForm.title.value = a.title || title(x); editForm.year.value = yearOf(x) || ''; editForm.genre.value = (a.genres || []).join(', '); editForm.overview.value = a.overview || '';
  }
  // after a change: the catalog again, and the viewer shows the title as it is now
  async function refreshTitle(done) {
    const key = selected?.titleKey, file = selectedFile?.file || null;
    try {
      all = prepare(await req('catalog'));
      rebuild(); sampleSections(); render(true);
      const x = groupedAll.find(g => g.titleKey === key);
      if (x && E.viewer.open) await open(x, file);
      tellViewer(done);
    } catch (e) { tellViewer(e.message, true); }
  }
  async function titleAction(run, done) {
    const key = selected?.titleKey; if (!key) return;
    setMenu(false);
    try { await run('?key=' + encodeURIComponent(key)); await refreshTitle(done); }
    catch (e) { tellViewer(e.message, true); }
  }
  menuBtn.addEventListener('click', e => { e.stopPropagation(); setMenu(menu.hidden); if (!menu.hidden) menu.querySelector('button, label').focus?.(); });
  E.viewer.addEventListener('click', e => { if (!menu.hidden && !e.target.closest('.title-menu')) setMenu(false); });
  E.viewer.addEventListener('cancel', e => { if (!menu.hidden) { e.preventDefault(); setMenu(false); menuBtn.focus(); } }); // Esc closes the menu first
  $('#editToggle').addEventListener('click', () => {
    setMenu(false); if (selected) renderTitleMenu(selected);
    editForm.hidden = false; editForm.title.focus(); editForm.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  $('#editCancel').addEventListener('click', () => { editForm.hidden = true; });
  editForm.addEventListener('submit', e => {
    e.preventDefault();
    const f = editForm, body = { title: f.title.value, year: f.year.value, genre: f.genre.value, overview: f.overview.value };
    f.hidden = true;
    titleAction(q => req('title-edit' + q, body), 'saved');
  });
  $('#editRevert').addEventListener('click', () => { editForm.hidden = true; titleAction(q => req('title-edit' + q, { title: '', year: '', genre: '', overview: '' }), 'back to the matched details'); });
  $('#coverFile').addEventListener('change', e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    tellViewer('uploading cover…');
    titleAction(async q => {
      const r = await fetch('/~/media-suite/title-cover' + q, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': file.type || 'application/octet-stream', 'x-hfs-anti-csrf': '1' }, body: file });
      let j = {}; try { j = await r.json(); } catch {}
      if (!r.ok) throw Error(j.error || 'HTTP ' + r.status);
    }, 'cover changed');
  });
  $('#coverReset').addEventListener('click', () => {
    const custom = !!selected?.artwork?.customCover;
    titleAction(q => req('title-cover-reset' + q, {}), custom ? 'back to the matched cover' : 'looking for the title again; its cover appears in a moment');
    if (!custom) setTimeout(() => { if (E.viewer.open) refreshTitle(''); }, 6000);
  });
  $('#hideToggle').addEventListener('click', () => {
    const hide = !selected?.hidden;
    titleAction(q => req('title-edit' + q, { hidden: hide }), hide ? 'hidden: it only shows up when you search for it' : 'shown again');
  });

  /* ---------- wiring ---------- */
  let searchTimer;
  E.search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => render(true), 120); });
  E.sort.addEventListener('change', () => render(true));
  addEventListener('hashchange', () => { render(true); window.scrollTo({ top: 0, behavior: 'instant' }); });
  $('#closeViewer').addEventListener('click', close);
  E.viewer.addEventListener('click', e => { if (e.target === E.viewer) close(); });
  E.viewer.addEventListener('close', () => { E.player.replaceChildren(); window.msRemote?.mount(); window.msAccount?.back(); });
  addEventListener('scroll', () => document.documentElement.classList.toggle('scrolled', scrollY > 4), { passive: true });
  if ('IntersectionObserver' in window) new IntersectionObserver(entries => { if (kind !== 'all' && entries.some(e => e.isIntersecting)) appendNext(); }, { rootMargin: '650px 0px' }).observe(E.sentinel);
  else addEventListener('scroll', () => { if (kind !== 'all' && E.sentinel.getBoundingClientRect().top < innerHeight + 650) appendNext(); }, { passive: true });
  load();
})();
