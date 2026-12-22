/* Keyboard: the arrow keys move between things on the page by where they are on screen (covers, rows,
   buttons), Enter or Space opens what's focused, Escape closes, "/" jumps to the search.
   Works with a keyboard, and with a TV remote's arrows in the Android app. Shared by the media, music
   and status pages. */
(() => {
  if (window.msKeys) return
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), summary'
  // reachable with Tab, but not worth a stop on the arrow keys (they sit on top of a card that is itself a stop)
  const SKIP = '.card-play, .row-arrow, .add-one, #np-pill *, #np-pill, #np-line, [data-arrow-skip], [tabindex="-1"]' // the PC remote floats over everything: Tab reaches it
  const START = '.media-card, .album-open, .tile, [data-arrow-start]' // where the arrows begin: the covers / tiles
  const TYPING = 'input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select, [contenteditable=""], [contenteditable=true]'

  /* focus only shows while you're actually using the keyboard: a mouse or a finger never sees it */
  const root = document.documentElement
  const NAV_KEYS = new Set(['Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' ', 'Escape', '/', 'Home', 'End', 'PageUp', 'PageDown'])
  addEventListener('keydown', e => { if (NAV_KEYS.has(e.key)) root.classList.add('kbd') }, true)
  addEventListener('pointerdown', () => root.classList.remove('kbd'), true)
  addEventListener('mousemove', e => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 3) root.classList.remove('kbd') }, { capture: true, passive: true })
  const style = document.createElement('style')
  style.textContent = `
html:not(.kbd) :focus, html:not(.kbd) :focus-visible { outline: none !important; }
html.kbd :focus-visible { outline: none !important; background-color: rgba(255,255,255,.1) !important; box-shadow: 0 0 0 4px rgba(255,255,255,.1) !important; border-radius: 8px; }
html.kbd :is(.media-card, .album-open, .tile):focus-visible { box-shadow: 0 0 0 9px rgba(255,255,255,.08) !important; background-color: rgba(255,255,255,.08) !important; border-radius: 14px; }
html.kbd .media-card:focus-visible .art { transform: translateY(-3px); box-shadow: 0 16px 34px rgba(0,0,0,.35); }
html.kbd :is(input, textarea, select, .search, .field):focus-visible { background-color: revert-layer !important; box-shadow: none !important; }`
  document.head.append(style)

  const visible = el => {
    if (el.closest('[hidden], [inert]')) return false
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return false
    const s = getComputedStyle(el)
    return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05
  }
  // the part of the page that's in front: an open dialog or popup panel, else the page
  function scope() {
    const open = [...document.querySelectorAll('dialog[open], [role=dialog]:not([hidden]), [role=menu]:not([hidden]), .floating')].filter(visible)
    return open.at(-1) || document
  }
  const candidates = root => [...root.querySelectorAll(FOCUSABLE)].filter(el => !el.matches(SKIP) && visible(el))

  // the nearest thing in that direction: straight ahead counts most, sideways offset costs extra
  function best(from, dir, list) {
    const a = from.getBoundingClientRect()
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2
    let pick = null, score = Infinity
    for (const el of list) {
      if (el === from || el.contains(from) || from.contains(el)) continue
      const b = el.getBoundingClientRect()
      const bx = b.left + b.width / 2, by = b.top + b.height / 2
      let main, side
      if (dir === 'left') { if (b.right > a.left + 4 && bx >= ax) continue; main = a.left - b.right; side = Math.max(0, Math.abs(by - ay) - (a.height + b.height) / 4) }
      else if (dir === 'right') { if (b.left < a.right - 4 && bx <= ax) continue; main = b.left - a.right; side = Math.max(0, Math.abs(by - ay) - (a.height + b.height) / 4) }
      else if (dir === 'up') { if (b.bottom > a.top + 4 && by >= ay) continue; main = a.top - b.bottom; side = Math.abs(bx - ax) }
      else { if (b.top < a.bottom - 4 && by <= ay) continue; main = b.top - a.bottom; side = Math.abs(bx - ax) }
      const d = Math.max(0, main) + side * (dir === 'up' || dir === 'down' ? 0.6 : 2.5)
      if (d < score) { score = d; pick = el }
    }
    return pick
  }

  function go(el) {
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  const DIRS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    const t = document.activeElement
    const typing = t && t.matches?.(TYPING)

    // "/" : the search box
    if (e.key === '/' && !typing) {
      const s = [...document.querySelectorAll('input[type=search], .search input, input[name=search]')].find(visible)
      if (s) { e.preventDefault(); s.focus(); s.select?.() }
      return
    }
    // Escape in a search box: out of it, back to the page
    if (e.key === 'Escape' && typing && t.matches('input[type=search], .search input')) { t.blur(); return }

    const dir = DIRS[e.key]
    if (!dir || e.shiftKey) return
    if (typing) { // in a text box, up / down leave it; left / right stay for the cursor
      if (dir === 'left' || dir === 'right') return
    }
    if (t?.matches?.('input[type=range]') && (dir === 'left' || dir === 'right')) return // sliders keep their arrows
    if (t?.matches?.('[role=slider]') && (dir === 'left' || dir === 'right')) return
    const root = scope()
    const list = candidates(root)
    if (!list.length) return
    let from = t && t !== document.body && root.contains(t) && visible(t) ? t : null
    // nothing focused yet: the first thing near the top-left of what's in view
    if (!from) {
      const inView = list.filter(el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight })
      const first = (inView.length ? inView : list).sort((x, y) => { const a = x.getBoundingClientRect(), b = y.getBoundingClientRect(); return (Math.round(a.top / 24) - Math.round(b.top / 24)) || (a.left - b.left) }) // row by row, left to right
      // the covers or tiles if there are any, else the content below the top bar
      const content = first.find(el => el.matches(START)) || first.find(el => !el.closest('header, nav, .crumbbar, .topbar')) || first[0]
      e.preventDefault(); go(content); return
    }
    const next = best(from, dir, list)
    if (next) { e.preventDefault(); go(next) }
  })

  window.msKeys = { focusFirst: () => { const l = candidates(scope()); if (l[0]) go(l[0]) } }
})()
