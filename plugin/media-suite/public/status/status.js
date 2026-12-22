/* the media status page — how the media plugin is doing, and fixing titles it couldn't match */
'use strict';
(() => {
  const $ = s => document.querySelector(s);
  const API = '/~/media-suite/';
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  async function req(endpoint, body) {
    const r = await fetch(API + endpoint, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: body === undefined ? { accept: 'application/json' } : { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw Object.assign(Error(j.error || 'HTTP ' + r.status), { status: r.status });
    return j;
  }
  const when = t => t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
  const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const ICON = {
    movie: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4"/></svg>',
    series: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="12" rx="2"/><path d="M8.5 3l3.5 4 3.5-4"/></svg>',
  };

  let dash = null, music = null, albums = null, view = 'attention', shown = 60, editing = null;

  /* ---------- overview cards ---------- */
  function renderCards() {
    const d = dash, m = music;
    if (d) {
      const movies = d.titles.filter(t => t.kind === 'movie').length, series = d.titles.length - movies;
      $('#videoTitles').textContent = `${plural(d.titles.length, 'title')} · ${plural(movies, 'movie')} · ${series.toLocaleString()} series`;
      $('#videoFiles').textContent = `${plural(d.files, 'file')} · ${plural(d.images.posters + d.images.stills, 'image')} cached`;
      const scan = $('#videoScan');
      scan.textContent = d.scanning ? 'scanning — ' + (d.progress || '…') : d.error ? d.error : `last scan ${when(d.scannedAt)}${d.enriching ? ' · looking up titles' : ''}${d.images.queue ? ` · ${d.images.queue} images queued` : ''}${d.quality?.left ? ` · quality ${d.quality.reading ? 'being read' : 'not read'} for ${d.quality.left} files` : ''}`;
      scan.classList.toggle('warn', !d.scanning && !!d.error);
      $('#videoRescan').disabled = d.scanning;
    }
    if (m) {
      $('#musicAlbums').textContent = `${plural(m.albums, 'album')} · ${plural(m.tracks, 'track')}`;
      $('#musicTracks').textContent = `${plural(m.covers, 'cover')}${m.coversQueued ? ` · finding ${m.coversQueued.toLocaleString()}` : ''}`;
      const scan = $('#musicScan');
      scan.textContent = m.scanning ? 'scanning — ' + (m.progress || '…') : m.error ? m.error : `last scan ${when(m.scannedAt)}`;
      scan.classList.toggle('warn', !m.scanning && !!m.error);
      $('#musicRescan').disabled = m.scanning;
    }
    // tools
    const rows = [];
    if (d) rows.push(['ffmpeg', d.ffmpeg.ok ? ['ok', d.ffmpeg.version] : d.ffmpeg.checked === false ? ['', 'not checked yet'] : ['bad', d.ffmpeg.error || 'not found']]);
    if (m) rows.push(['ffprobe', m.tagsFromFiles ? ['ok', 'reads tags and quality'] : ['bad', 'not found — music names come from folders only']]);
    if (d) rows.push(['stills', !d.images.enabled ? ['', 'turned off'] : d.ffmpeg.ok && !d.ffmpeg.webp ? ['bad', 'this ffmpeg has no webp encoder'] : ['ok', d.ffmpeg.tonemap ? 'webp · hdr tone-mapping' : 'webp']]);
    $('#tools').replaceChildren(...rows.map(([name, [kind, text]]) => {
      const li = el('li'), s = el('span');
      s.append(el('i', null, kind === 'ok' ? '✓ ' : kind === 'bad' ? '! ' : ''), text || '');
      if (kind === 'bad') s.classList.add('warn');
      li.append(el('b', null, name), s); return li;
    }));
    $('#updated').textContent = 'updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  /* ---------- matching ---------- */
  const needsLook = t => t.state === 'not_found' || t.state === 'retry';
  function stateText(t) {
    if (t.state === 'matched') return [`→ ${t.match.title}${t.match.year ? ' (' + t.match.year + ')' : ''}${t.manual ? ' · by hand' : ''}`, ''];
    if (t.state === 'not_found') return ['no match found', 'warn'];
    if (t.state === 'retry') return [`couldn't ask cinemeta — retrying${t.reason ? ' (' + t.reason + ')' : ''}`, 'faint'];
    if (t.state === 'ignored') return ['ignored', 'faint'];
    return ['not looked up yet', 'faint'];
  }
  function visibleTitles() {
    const q = $('#filter').value.trim().toLowerCase();
    let list = dash?.titles || [];
    list = view === 'attention' ? list.filter(needsLook) : view === 'ignored' ? list.filter(t => t.state === 'ignored') : list;
    if (q) list = list.filter(t => [t.label, t.folder, t.year, t.match?.title].join(' ').toLowerCase().includes(q));
    return list.slice().sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));
  }
  function renderSummary() {
    const all = dash?.titles || [], count = s => all.filter(t => t.state === s).length;
    const parts = [[count('matched'), 'matched', ''], [count('not_found'), 'not found', 'warn'], [count('retry'), 'retrying', ''], [count('waiting'), 'waiting', ''], [all.filter(t => t.manual).length, 'by hand', '']]
      .filter(([n], i) => n || i === 0);
    $('#matchSummary').replaceChildren(...parts.flatMap(([n, label, cls], i) => [...(i ? [document.createTextNode(' · ')] : []), el('span', cls, `${n.toLocaleString()} ${label}`)]));
    $('#nAttention').textContent = all.filter(needsLook).length || '';
    $('#nIgnored').textContent = count('ignored') || '';
  }
  function renderTitles() {
    renderSummary();
    const list = visibleTitles(), box = $('#titles');
    box.replaceChildren();
    if (!list.length) {
      box.append(el('li', 'empty', view === 'attention' ? 'every title is matched — nothing needs a look.' : view === 'ignored' ? 'nothing is ignored.' : 'no titles.'));
    }
    for (const t of list.slice(0, shown)) box.append(titleRow(t));
    $('#showMore').hidden = list.length <= shown;
    $('#showMore').textContent = `show more (${list.length - shown})`;
  }
  function titleRow(t) {
    const li = el('li'); li.dataset.key = t.key;
    const row = el('div', 'row');
    const thumb = el('span', 'thumb');
    if (t.match?.poster) thumb.style.backgroundImage = `url("${API}art?key=${encodeURIComponent(t.key)}&type=poster")`;
    else thumb.innerHTML = ICON[t.kind] || ICON.movie;
    const what = el('span', 'what');
    const [stext, scls] = stateText(t);
    const line = el('span', 'line');
    line.append(el('span', 'state ' + scls, stext));
    what.append(el('strong', null, t.label + (t.year ? ` (${t.year})` : '')), line,
      el('span', 'line path', `${t.kind === 'series' ? plural(t.files, 'episode') : plural(t.files, 'file')} · ${t.folder}`));
    const act = el('span', 'row-act');
    const btn = el('button', 'btn small', t.state === 'matched' ? 'change' : 'match');
    btn.type = 'button'; btn.addEventListener('click', () => openEditor(li, t));
    act.append(btn);
    if (t.state === 'ignored') {
      const back = el('button', 'btn small', 'restore'); back.type = 'button';
      back.title = 'look for it again automatically';
      back.addEventListener('click', () => apply({ key: t.key, reset: true }, null, 'restored — looking it up'));
      act.append(back);
    }
    row.append(thumb, what, act); li.append(row);
    return li;
  }

  /* the match editor: search Cinemeta (or paste an IMDb link), pick the right one */
  function openEditor(li, t) {
    closeEditor();
    const ed = $('#editorTpl').content.firstElementChild.cloneNode(true);
    editing = { key: t.key, li, ed, kind: t.kind };
    li.append(ed);
    const input = ed.querySelector('input'), note = ed.querySelector('.editor-note');
    input.value = t.label;
    const setKind = k => { editing.kind = k; for (const b of ed.querySelectorAll('[data-kind]')) b.setAttribute('aria-checked', String(b.dataset.kind === k)); };
    setKind(t.kind);
    ed.querySelector('[data-do=reset]').hidden = t.state === 'waiting';
    ed.querySelector('[data-do=ignore]').hidden = t.state === 'ignored';
    for (const b of ed.querySelectorAll('[data-kind]')) b.addEventListener('click', () => { setKind(b.dataset.kind); search(); });
    let seq = 0;
    async function search() {
      const q = input.value.trim(); if (!q) return;
      const mine = ++seq;
      note.textContent = 'looking…'; note.className = 'editor-note';
      try {
        const { results } = await req(`match-search?kind=${editing.kind}&q=${encodeURIComponent(q)}`);
        if (mine !== seq || !editing || editing.ed !== ed) return;
        note.textContent = results.length ? 'pick the right one' : `nothing found as a ${editing.kind} — try another title${editing.kind === 'movie' ? ', series' : ', movie'} or an IMDb link`;
        ed.querySelector('.results').replaceChildren(...results.map(r => {
          const item = el('li'), b = el('button'); b.type = 'button';
          if (r.id === t.match?.imdbId) b.setAttribute('aria-current', 'true');
          const poster = el('span', 'poster'); if (r.poster) poster.style.backgroundImage = `url("${r.poster.replace(/"/g, '%22')}")`;
          b.append(poster, el('span', 'name', r.name), el('span', 'year', [r.year, r.id].filter(Boolean).join(' · ')));
          b.addEventListener('click', () => apply({ key: t.key, imdbId: r.id, kind: editing.kind }, note, `matched to ${r.name}`));
          item.append(b); return item;
        }));
      } catch (e) { if (mine === seq) { note.textContent = e.message; note.className = 'editor-note warn'; } }
    }
    ed.querySelector('form').addEventListener('submit', e => { e.preventDefault(); search(); });
    ed.querySelector('[data-do=cancel]').addEventListener('click', closeEditor);
    ed.querySelector('[data-do=ignore]').addEventListener('click', () => apply({ key: t.key, ignore: true }, note, `${t.label} ignored`));
    ed.querySelector('[data-do=reset]').addEventListener('click', () => apply({ key: t.key, reset: true }, note, 'forgotten — looking it up again'));
    input.focus(); input.select();
    search();
  }
  function closeEditor() { editing?.ed.remove(); editing = null; }
  async function apply(body, note, done) {
    if (note) { note.textContent = 'saving…'; note.className = 'editor-note'; }
    try {
      await req('match', body);
      closeEditor();
      flash(done);
      await loadDash();
    } catch (e) { if (note) { note.textContent = e.message; note.className = 'editor-note warn'; } else flash(e.message, true); }
  }
  function flash(text, warn) { const u = $('#updated'); u.textContent = text; u.classList.toggle('warn', !!warn); u.style.display = 'inline'; setTimeout(() => { u.classList.remove('warn'); u.style.display = ''; }, 4000); }

  /* ---------- music library needs ---------- */
  function renderMusicNeeds() {
    const box = $('#musicNeeds');
    if (!albums) { box.replaceChildren(el('li', 'empty', 'music library not loaded')); return; }
    const unknown = a => a.artist === 'unknown artist' || (a.tracks || []).some(t => t.a === 'unknown artist');
    const items = [
      [albums.filter(a => !a.cover && !a.singles && !a.hidden).length, 'without a cover'],
      [albums.filter(a => unknown(a) && !a.hidden).length, 'unknown artist'],
      [albums.filter(a => !a.year && !a.singles && !a.hidden).length, 'without a year'],
    ];
    const need = items.filter(([n]) => n);
    if (!need.length) { box.replaceChildren(el('li', 'empty', 'nothing to fix — every album has a cover, an artist and a year.')); return; }
    box.replaceChildren(...need.map(([n, label]) => {
      const li = el('li'), a = el('a'); a.href = (music?.page || '/listen/') + '#manage';
      a.append(el('b', null, n.toLocaleString()), document.createTextNode(label)); li.append(a); return li;
    }));
  }

  /* ---------- loading ---------- */
  let dashSig = '';
  async function loadDash() {
    try { dash = await req('dashboard'); }
    catch (e) {
      if (e.status === 403) { $('#denied').hidden = false; for (const s of document.querySelectorAll('.cards, .block')) s.hidden = true; return false; }
      flash(e.message, true); return true;
    }
    renderCards();
    const sig = JSON.stringify(dash.titles.map(t => [t.key, t.state, t.manual, t.match?.imdbId]));
    if (sig !== dashSig && !editing) { dashSig = sig; renderTitles(); } else renderSummary();
    return true;
  }
  async function loadMusic(withTools) {
    try { music = await req('music/status' + (withTools ? '?tools=1' : '')); if (music.page) $('#musicHead').href = music.page; renderCards(); } catch { music = null; }
  }
  async function loadAlbums() {
    try { albums = (await req('music/catalog')).albums; } catch { albums = null; }
    renderMusicNeeds();
  }
  async function start() {
    if (!(await loadDash())) return;
    await loadMusic(true);
    loadAlbums();
    let tick = 0;
    setInterval(() => {
      if (document.hidden) return;
      tick++;
      const busy = dash?.scanning || dash?.enriching || music?.scanning || music?.coversQueued;
      if (busy || tick % 3 === 0) { loadDash(); loadMusic(false); }
      if (tick % 12 === 0) loadAlbums();
    }, 5000);
  }

  /* ---------- events ---------- */
  for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => {
    view = b.dataset.view; shown = 60; closeEditor();
    for (const x of document.querySelectorAll('[data-view]')) x.setAttribute('aria-selected', String(x === b));
    renderTitles();
  });
  $('#filter').addEventListener('input', () => { shown = 60; closeEditor(); renderTitles(); });
  $('#showMore').addEventListener('click', () => { shown += 120; renderTitles(); });
  $('#videoRescan').addEventListener('click', async () => { $('#videoRescan').disabled = true; try { await req('scan', {}); } catch (e) { flash(e.message, true); } setTimeout(loadDash, 800); });
  $('#musicRescan').addEventListener('click', async () => { $('#musicRescan').disabled = true; try { await req('music/scan', {}); } catch (e) { flash(e.message, true); } setTimeout(() => loadMusic(false), 800); });
  addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 4), { passive: true });
  start();
})();
