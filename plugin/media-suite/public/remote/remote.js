/* Media Suite pills at the bottom of the pages:
   - now playing: while MPC-HC plays on a PC for this account (the Media Suite helper tells the server), a quiet "PC · title"
     line that opens its controls (play/pause, seek, ±10 s, previous/next, volume, audio, subtitles, speed, stop, close).
     the server relays them to that PC. Shown everywhere this script is, the Android app included.
   - "open a link" (data-idle="link", media page with "this pc"): a link plays in MPC-HC on this PC through the helper.
   Pages reach it through window.msRemote: refresh(), mount(parent). */
(() => {
  if (window.msRemote) return
  const script = document.currentScript
  const inApp = !!window.MediaSuiteApp || /MediaSuiteApp\//.test(navigator.userAgent)
  const OPT = { idle: script?.dataset.idle || 'hide', placeholder: script?.dataset.placeholder || 'paste a youtube or video link' }
  const root = document.documentElement
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`
  const FILM = svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4"/>')
  const TV = svg('<rect x="3" y="7" width="18" height="12" rx="2"/><path d="M8.5 3l3.5 4 3.5-4"/>')
  const NOTE = svg('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>')
  const RATES = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2]
  const clock = sec => { if (!(sec >= 0)) return ''; const t = Math.floor(sec), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = String(t % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}` }

  /* ---------- now playing on a PC ---------- */
  const host = document.createElement('div')
  host.innerHTML = `<button type="button" id="np-line" hidden data-mode="live" aria-haspopup="dialog" aria-expanded="false"><span class="np-kind" aria-hidden="true"></span><span class="np-label"></span><span class="np-time"></span></button>
<section id="np-panel" hidden role="dialog" aria-label="Player controls" data-mode="live">
<div class="np-live">
<div class="np-head"><span class="np-art"></span><span class="np-what"><span class="np-where"></span><strong class="np-title"></strong><span class="np-sub"></span></span></div>
<div class="np-seek"><span class="np-at"></span><div class="np-bar" role="slider" tabindex="0" aria-label="Position" aria-valuemin="0" aria-valuemax="100"><i></i></div><span class="np-dur"></span></div>
<div class="np-transport">
<button type="button" data-act="prev" aria-label="Previous" title="previous"><svg viewBox="0 0 24 24"><path d="M7 6v12"/><path class="solid" d="M18 6.5v11L10 12z"/></svg></button>
<button type="button" data-act="back" aria-label="Back 10 seconds" title="back 10 s"><svg viewBox="0 0 24 24"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/><path d="M10 10v5M13 10h2.5v5H13z"/></svg></button>
<button type="button" data-act="playpause" class="np-play" aria-label="Play or pause"><svg class="i-play" viewBox="0 0 24 24"><path class="solid" d="M8 5v14l11-7z"/></svg><svg class="i-pause" viewBox="0 0 24 24"><path d="M9 5.5v13M15 5.5v13"/></svg></button>
<button type="button" data-act="forward" aria-label="Forward 10 seconds" title="forward 10 s"><svg viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/><path d="M8.5 10v5M11.5 10H14v5h-2.5z"/></svg></button>
<button type="button" data-act="next" aria-label="Next" title="next"><svg viewBox="0 0 24 24"><path d="M17 6v12"/><path class="solid" d="M6 6.5v11l8-5.5z"/></svg></button>
</div>
<div class="np-tools">
<button type="button" class="np-icon np-volbtn" data-menu="volume" aria-haspopup="dialog" aria-expanded="false" aria-label="Volume" title="volume"><svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path class="v-on" d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10"/><path class="v-off" d="M16 10l4 4M20 10l-4 4"/></svg></button>
<button type="button" class="np-icon" data-menu="audio" aria-haspopup="menu" aria-expanded="false" aria-label="Audio track" title="audio track"><svg viewBox="0 0 24 24"><path d="M5 10v4M9 7v10M13 4v16M17 8v8M21 11v2"/></svg></button>
<button type="button" class="np-icon" data-menu="subtitle" aria-haspopup="menu" aria-expanded="false" aria-label="Subtitles" title="subtitles"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 15h4M13 15h4M7 11.5h2M11 11.5h6"/></svg></button>
<button type="button" class="np-icon" data-menu="rate" aria-haspopup="menu" aria-expanded="false" aria-label="Speed" title="speed"><svg viewBox="0 0 24 24"><path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="M12 13.5l4-4.5"/><circle cx="12" cy="14" r="1.3" class="solid"/></svg><span class="np-badge"></span></button>
<button type="button" class="np-icon" data-act="fullscreen" aria-label="Fullscreen" title="fullscreen"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
<span class="np-gap"></span>
<button type="button" class="np-icon" data-act="stop" aria-label="Stop" title="stop"><svg viewBox="0 0 24 24"><rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/></svg></button>
<button type="button" class="np-icon np-exit" data-act="exit" aria-label="Close MPC-HC" title="close mpc-hc"><svg viewBox="0 0 24 24"><path d="M12 3.5v8"/><path d="M7 6.5a7.5 7.5 0 1 0 10 0"/></svg></button>
</div>
</div>
<div class="np-menu" role="menu" hidden></div>
<template id="np-vol-tpl"><div class="np-row np-volrow"><button type="button" data-act="mute" class="np-icon" aria-label="Mute" title="mute"><svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path class="v-on" d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10"/><path class="v-off" d="M16 10l4 4M20 10l-4 4"/></svg></button><input type="range" class="np-vol" min="0" max="100" step="1" aria-label="Volume"><span class="np-volv"></span></div></template>
<p class="np-note" role="status"></p>
</section>`
  const line = host.querySelector('#np-line'), panel = host.querySelector('#np-panel'), tpl = host.querySelector('#np-vol-tpl')
  document.body.append(line, panel)
  const $ = s => panel.querySelector(s)
  let player = null, at = 0, pollBusy = false
  const st = () => player?.status
  async function poll() {
    if (document.hidden || pollBusy) return
    pollBusy = true
    try {
      const r = await fetch('/~/media-suite/players', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })
      const j = r.ok ? await r.json() : {}
      player = (j.players || [])[0] || null
    } catch { player = null }
    finally { pollBusy = false }
    at = Date.now()
    render()
  }
  function render() {
    const s = st(), on = !!(s && s.title && (s.state === 1 || s.state === 2))
    root.classList.toggle('np-live', on)
    if (!on) { line.hidden = true; if (!panel.hidden) closePanel(); renderPill(); return }
    const state = s.state === 2 ? 'playing' : 'paused'
    line.hidden = false
    line.dataset.state = panel.dataset.state = state
    const label = line.querySelector('.np-label'); label.textContent = player.name.toLowerCase() + ' · '
    const b = document.createElement('b'); b.textContent = s.title; label.append(b)
    if (s.subtitle) label.append(' · ' + s.subtitle)
    const kind = s.library ? (s.subtitle ? 'series' : 'movie') : /\.(flac|mp3|m4a|ogg|opus|wav|wv|ape|aac)$/i.test(s.title) ? 'music' : 'movie'
    const k = line.querySelector('.np-kind'); if (k.dataset.kind !== kind) { k.dataset.kind = kind; k.innerHTML = kind === 'series' ? TV : kind === 'music' ? NOTE : FILM }
    line.title = `${player.name.toLowerCase()} · controls`
    renderPill()
    if (panel.hidden) { tick(); return }
    $('.np-where').textContent = `${player.name.toLowerCase()} · ${state}` + (s.via === 'stream' ? ' · streamed, not from the share' : '')
    $('.np-title').textContent = s.title
    $('.np-sub').textContent = s.subtitle || ''
    $('.np-art').innerHTML = kind === 'series' ? TV : kind === 'music' ? NOTE : FILM
    if (document.activeElement !== volInput) volInput.value = String(s.volume ?? 100)
    volValue.textContent = volInput.value; volInput.style.setProperty('--v', volInput.value + '%')
    panel.dataset.muted = String(!!s.muted)
    panel.querySelector('[data-menu=audio]').hidden = !((s.audio || []).length > 1)
    panel.querySelector('[data-menu=subtitle]').hidden = !((s.subtitles || []).length > 0)
    const rate = Math.round((s.rate || 1) * 100) / 100
    $('[data-menu=rate] .np-badge').textContent = rate !== 1 ? rate + '×' : ''
    panel.querySelector('[data-act=next]').title = s.next ? 'next: ' + s.next : 'next'
    if (menuFor && menuFor !== 'volume' && !menu.hidden) fillMenu(menuFor)
    tick()
  }
  function tick() {
    const s = st(); if (!s || line.hidden) return
    const dur = Number(s.duration) || 0
    const pos = Math.min((Number(s.position) || 0) + (s.state === 2 ? (Date.now() - at) / 1000 : 0), dur || Infinity)
    line.querySelector('.np-time').textContent = dur > 0 ? `${clock(pos)} / ${clock(dur)}` : ''
    if (panel.hidden) return
    $('.np-at').textContent = clock(pos); $('.np-dur').textContent = clock(dur)
    $('.np-bar i').style.width = dur > 0 ? Math.min(100, pos / dur * 100) + '%' : '0'
    $('.np-bar').setAttribute('aria-valuenow', String(dur > 0 ? Math.round(pos / dur * 100) : 0))
  }
  const note = (t, warn) => { const n = $('.np-note'); n.textContent = t || ''; n.dataset.warn = String(!!warn) }
  async function act(cmd, quiet) {
    if (!player) return
    try {
      const r = await fetch('/~/media-suite/player-cmd', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' }, body: JSON.stringify({ name: player.name, cmd }) })
      let j = {}; try { j = await r.json() } catch {}
      if (!r.ok || j.ok === false) throw Error(j.error || 'HTTP ' + r.status)
      if (!quiet) note('')
    } catch (e) { note(e.message, true) }
    setTimeout(poll, 400)
  }
  /* volume / audio / subtitles / speed menus */
  const menu = $('.np-menu'); let menuFor = ''
  const volRow = tpl.content.firstElementChild.cloneNode(true)
  const volInput = volRow.querySelector('.np-vol'), volValue = volRow.querySelector('.np-volv')
  function menuItems(kind) {
    const s = st() || {}
    if (kind === 'rate') { const r = Math.round((s.rate || 1) * 100) / 100; return RATES.map(x => [x === 1 ? 'normal' : x + '×', { rate: x }, x === r]) }
    const list = kind === 'audio' ? s.audio || [] : s.subtitles || [], active = kind === 'audio' ? s.activeAudio : s.activeSubtitle
    return list.map(t => [t.name || t.id, { track: t.id }, t.id === active])
  }
  function fillMenu(kind) {
    const head = document.createElement('div'); head.className = 'np-menu-head'; head.textContent = { audio: 'audio', subtitle: 'subtitles', rate: 'speed', volume: 'volume' }[kind]
    if (kind === 'volume') { menu.replaceChildren(head, volRow); return }
    const items = menuItems(kind).map(([label, body, on]) => {
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(!!on)); b.textContent = label
      b.addEventListener('click', e => { e.stopPropagation(); closeMenu(); act(body) })
      return b
    })
    menu.replaceChildren(head, ...items)
    if (kind === 'subtitle') { // timing, for subtitles a little out of sync
      const row = document.createElement('div'); row.className = 'np-pills'; row.append('timing')
      for (const [t, c] of [['earlier', 'subearlier'], ['later', 'sublater']]) { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.addEventListener('click', e => { e.stopPropagation(); act({ command: c }, true) }); row.append(b) }
      menu.append(row)
    }
  }
  function openMenu(btn) {
    const kind = btn.dataset.menu
    if (menuFor === kind && !menu.hidden) return closeMenu()
    closeMenu(); menuFor = kind; fillMenu(kind)
    btn.setAttribute('aria-expanded', 'true'); menu.hidden = false
    const pr = panel.getBoundingClientRect(), br = btn.getBoundingClientRect()
    menu.style.left = Math.max(12, Math.min(br.left - pr.left, pr.width - menu.offsetWidth - 12)) + 'px'
    menu.style.bottom = (pr.bottom - br.top + 6) + 'px'
    ;(kind === 'volume' ? volInput : menu.querySelector('[aria-checked=true]'))?.focus({ preventScroll: true })
  }
  function closeMenu() { menu.hidden = true; menuFor = ''; for (const b of panel.querySelectorAll('[data-menu]')) b.setAttribute('aria-expanded', 'false') }
  let exitTimer = null
  panel.addEventListener('click', e => {
    const m = e.target.closest('[data-menu]'); if (m) return openMenu(m)
    if (!menu.contains(e.target)) closeMenu()
    const b = e.target.closest('[data-act]'); if (!b) return
    const a = b.dataset.act
    if (a === 'exit') { // two taps, so a stray tap doesn't close the player
      const disarm = () => { b.dataset.armed = 'false'; b.title = 'close mpc-hc'; note('') }
      if (b.dataset.armed !== 'true') { b.dataset.armed = 'true'; b.title = 'tap again to close'; note('tap again to close mpc-hc', true); exitTimer = setTimeout(disarm, 3500); return }
      clearTimeout(exitTimer); disarm(); return act({ command: 'exit' })
    }
    if (a === 'back' || a === 'forward') return act({ skip: a === 'back' ? -10 : 10 })
    act({ command: a })
  })
  const bar = $('.np-bar')
  bar.addEventListener('click', e => { const s = st(); if (!s?.duration) return; const r = bar.getBoundingClientRect(); act({ seek: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * s.duration }) })
  bar.addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); act({ skip: e.key === 'ArrowLeft' ? -10 : 10 }) } })
  let volTimer
  volInput.addEventListener('input', e => { volValue.textContent = e.target.value; volInput.style.setProperty('--v', e.target.value + '%'); clearTimeout(volTimer); volTimer = setTimeout(() => act({ volume: Number(e.target.value) }, true), 150) })
  function openPanel() { panel.hidden = false; line.setAttribute('aria-expanded', 'true'); render(); poll(); $('.np-play').focus({ preventScroll: true }) }
  function closePanel() { closeMenu(); panel.hidden = true; line.setAttribute('aria-expanded', 'false'); note('') }
  line.addEventListener('click', e => { e.stopPropagation(); panel.hidden ? openPanel() : closePanel() })
  document.addEventListener('click', e => { if (e.isTrusted && !panel.hidden && !panel.contains(e.target) && !line.contains(e.target)) closePanel() })
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { e.stopPropagation(); if (!menu.hidden) return closeMenu(); closePanel(); line.focus() } }, true)

  /* ---------- "open a link" on this pc ---------- */
  let pill = null, renderPill = () => {}
  if (OPT.idle === 'link' && !inApp) {
    const LINK = '<svg viewBox="0 0 24 24"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/></svg>'
    pill = document.createElement('form')
    pill.id = 'np-pill'; pill.hidden = true; pill.autocomplete = 'off'; pill.noValidate = true; pill.tabIndex = 0
    pill.innerHTML = `${LINK}<span class="np-pill-label">open a link</span>
<input type="url" inputmode="url" enterkeyhint="go" spellcheck="false" aria-label="Link to open on this pc" tabindex="-1">
<button type="submit" class="np-pill-go" aria-label="Open on this pc" title="open on this pc" tabindex="-1"><svg viewBox="0 0 24 24"><path class="solid" d="M8 5v14l11-7z"/></svg></button>
<span class="np-pill-note" role="status"></span>`
    document.body.append(pill)
    const urlInput = pill.querySelector('input'); urlInput.placeholder = OPT.placeholder
    const pillNote = (t, warn) => { const n = pill.querySelector('.np-pill-note'); n.textContent = t || ''; n.dataset.warn = String(!!warn) }
    const onPc = () => document.body.dataset.where === 'pc'
    const b64url = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const setOpen = open => { pill.classList.toggle('open', open); for (const c of pill.querySelectorAll('input, button')) c.tabIndex = open ? 0 : -1 }
    renderPill = () => {
      pill.hidden = !onPc() || !line.hidden // the now-playing line takes its place
      if (pill.hidden) { setOpen(false); return }
      const target = window.msPc?.via ? window.msPc.name : 'this pc'
      urlInput.setAttribute('aria-label', 'Link to open on ' + target)
      const go = pill.querySelector('.np-pill-go'); go.title = 'open on ' + target; go.setAttribute('aria-label', 'Open on ' + target)
    }
    pill.addEventListener('click', e => { setOpen(true); if (!e.target.closest('button')) urlInput.focus() })
    pill.addEventListener('focus', e => { if (e.target === pill) { setOpen(true); urlInput.focus() } })
    pill.addEventListener('focusout', () => setTimeout(() => { if (!pill.contains(document.activeElement) && !urlInput.value.trim()) setOpen(false) }, 0))
    pill.addEventListener('mouseenter', () => { urlInput.tabIndex = 0 })
    urlInput.addEventListener('keydown', e => { if (e.key === 'Escape') { urlInput.value = ''; urlInput.blur(); setOpen(false) } })
    urlInput.addEventListener('input', () => pillNote(''))
    pill.addEventListener('submit', async e => {
      e.preventDefault()
      const url = urlInput.value.trim()
      if (!url) return urlInput.focus()
      if (window.msPc && !await window.msPc.check()) return pillNote('the Media Suite helper isn\'t running on this computer', true)
      const link = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : 'https://' + url // "youtu.be/…" without a scheme
      if (!/^https?:\/\//i.test(link)) return pillNote('that doesn\'t look like a link', true)
      if (window.msPc?.via) { // the page came through the helper on that PC: ask it directly
        try { await window.msPc.open(link) } catch (err) { return pillNote(err.message, true) }
        urlInput.value = ''; urlInput.blur(); setOpen(false); pillNote('opening in MPC-HC on ' + window.msPc.name)
      } else {
        location.href = 'hfsmedia://open/?d=' + b64url(JSON.stringify({ server: location.origin, url: link }))
        urlInput.value = ''; urlInput.blur(); setOpen(false); pillNote('opening in MPC-HC on this pc')
      }
      setTimeout(poll, 3000); setTimeout(poll, 8000)
    })
    new MutationObserver(() => renderPill()).observe(document.body, { attributes: true, attributeFilter: ['data-where'] })
  }

  window.msRemote = {
    refresh: () => poll(),
    mount: parent => { (parent || document.body).append(line, panel); if (pill) (parent || document.body).append(pill) }, // e.g. into an open <dialog>
    close: closePanel,
    status: () => ({}), onChange: () => () => {}, addTool() {},
  }
  render(); poll()
  setInterval(() => { if (!panel.hidden) poll() }, 2000) // panel open: keep up closely
  setInterval(() => { if (panel.hidden) poll() }, 5000)  // otherwise a light look now and then
  setInterval(tick, 1000)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll() })
})()
