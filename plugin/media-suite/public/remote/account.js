/* the ☰ menu of the media, music and status pages: who's signed in (HFS's own login), switch account, sign out, the other
   library and full screen. While a title or album is open, the items move into that one's ☰ and the top ☰ hides
   (window.msAccount.into(menu) / back()). Through a PC's helper with a saved login, that login is used for everything,
   so the menu only says whose it is. Works the same with any HFS theme: these pages don't use the theme. */
(() => {
  const script = document.currentScript, page = ['music', 'media'].includes(script?.dataset.page) ? script.dataset.page : 'other'
  const bar = document.querySelector('.top-actions') // where the ☰ goes
  const root = document.documentElement
  const inApp = !!window.MediaSuiteApp || /MediaSuiteApp\//.test(navigator.userAgent) // the app only opens pages under /media
  const viaPc = root.classList.contains('via-pc')
  const style = document.createElement('style')
  style.textContent = `.pm{position:relative;flex:none}
.pm-btn{display:inline-grid;place-items:center;width:38px;height:38px;padding:0;border:1px solid transparent;border-radius:10px;background:var(--field,rgba(0,0,0,.28));color:var(--text-2,rgba(245,246,247,.8));cursor:pointer;transition:background-color .2s}
.pm-btn:hover,.pm-btn[aria-expanded=true]{background:rgba(255,255,255,.12);color:var(--text,#f5f6f7)}
.pm-btn svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round}
.pm-list{position:absolute;right:0;top:calc(100% + 8px);z-index:60;min-width:220px;max-width:min(320px,86vw);padding:6px;border:1px solid rgba(255,255,255,.08);border-radius:12px;background:var(--panel,#2a2e3a);box-shadow:0 14px 34px rgba(0,0,0,.45)}
.pm-list[hidden]{display:none}
.pm-who{margin:4px 12px 8px;color:var(--muted,rgba(245,246,247,.63));font-size:.78rem;overflow-wrap:anywhere}
.pm-who b{color:var(--text,#f5f6f7);font-weight:500}
.pm-list>a,.pm-list>button{display:block;width:100%;box-sizing:border-box;padding:9px 12px;border:0;border-radius:8px;background:none;color:var(--text-2,rgba(245,246,247,.8));font:inherit;font-size:.86rem;text-align:left;text-decoration:none;cursor:pointer}
.pm-list>a:hover,.pm-list>button:hover,.pm-list>a:focus-visible,.pm-list>button:focus-visible{background:rgba(255,255,255,.08);color:var(--text,#f5f6f7);outline:none}
.pm-list>[hidden]{display:none}
.pm-sep{height:1px;margin:6px 4px;background:rgba(255,255,255,.07)}
.pm-note{margin:6px 12px 4px;color:#d9c27e;font-size:.76rem}
.pm-note:empty{display:none}
body:has(dialog[open]) .pm,.pm-moved .pm{visibility:hidden}
.pm-items .pm-lead{display:none}
.menu .pm-items .pm-lead{display:block}
.pm-items>a,.pm-items>button{display:block;width:100%;box-sizing:border-box;padding:9px 12px;border:0;border-radius:8px;background:none;color:var(--text-2,rgba(245,246,247,.8));font:inherit;font-size:.86rem;text-align:left;text-decoration:none;cursor:pointer}
.pm-items>a:hover,.pm-items>button:hover,.pm-items>a:focus-visible,.pm-items>button:focus-visible{background:rgba(255,255,255,.08);color:var(--text,#f5f6f7);outline:none}
.pm-items>[hidden]{display:none}`
  document.head.append(style)
  const wrap = document.createElement('div'); wrap.className = 'pm'
  wrap.innerHTML = `<button type="button" class="pm-btn" aria-label="Menu" title="menu" aria-haspopup="menu" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
<div class="pm-list" role="menu" hidden><div class="pm-items">
<div class="pm-sep pm-lead"></div>
<p class="pm-who">signed in</p>
<a role="menuitem" class="pm-other" href="#"></a>
<div class="pm-sep pm-mid"></div>
<button role="menuitem" type="button" class="pm-switch">switch account</button>
<button role="menuitem" type="button" class="pm-out">sign out</button>
<p class="pm-note" role="status"></p>
<div class="pm-sep pm-fs-sep"></div>
<button role="menuitem" type="button" class="pm-fs">full screen</button>
</div></div>`
  const btn = wrap.querySelector('.pm-btn'), list = wrap.querySelector('.pm-list'), items = wrap.querySelector('.pm-items'), who = wrap.querySelector('.pm-who'), note = wrap.querySelector('.pm-note')
  const other = items.querySelector('.pm-other')
  other.textContent = page === 'media' ? 'music' : 'movies & series'
  other.href = page === 'media' ? (inApp ? '/media/music/' : '/listen/') : '/media/'
  const getJson = async url => { const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } }); if (!r.ok) throw Error('HTTP ' + r.status); return r.json() }
  let looked = false
  async function look() {
    if (looked) return; looked = true
    if (page === 'media' && !inApp) getJson('/~/media-suite/music/status').then(j => { if (j.page) other.href = j.page }).catch(() => {}) // its address can be changed in the plugin
    let user = ''; try { user = (await getJson('/~/media-suite/whoami')).user || '' } catch {}
    let pcLogin = ''
    if (viaPc) try { pcLogin = (await getJson('/~/media-suite-pc/ping')).signedIn || '' } catch {}
    who.replaceChildren()
    if (user) { who.append('signed in as '); const b = document.createElement('b'); b.textContent = user; who.append(b) } else who.textContent = 'not signed in'
    if (pcLogin) { // everything through this PC uses the helper's login: signing out here would only sign you straight back in
      who.append(` · through ${root.dataset.pcName || 'this PC'}'s helper login`)
      items.querySelector('.pm-switch').hidden = items.querySelector('.pm-out').hidden = true
      items.querySelector('.pm-mid').hidden = true
    }
  }
  const setOpen = open => { list.hidden = !open; btn.setAttribute('aria-expanded', String(open)); if (open) { note.textContent = ''; look() } }
  btn.addEventListener('click', e => { e.stopPropagation(); setOpen(list.hidden); if (!list.hidden) list.querySelector('a, button:not([hidden])')?.focus({ preventScroll: true }) })
  document.addEventListener('click', e => { if (!list.hidden && !wrap.contains(e.target)) setOpen(false) })
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); setOpen(false); btn.focus() } }, true)
  // HFS's own sign-out; then its sign-in page, which brings you back here (switch account) or the server's home (sign out)
  async function signOut(back) {
    note.textContent = ''
    try {
      const r = await fetch('/~/api/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' }, body: '{}' })
      if (!r.ok && r.status !== 401) throw Error('HTTP ' + r.status)
    } catch (e) { note.textContent = 'couldn\'t sign out: ' + e.message; return }
    location.href = back || inApp ? '/~/media-suite/login?return=' + encodeURIComponent(location.pathname) : '/'
  }
  items.querySelector('.pm-switch').addEventListener('click', () => signOut(true))
  items.querySelector('.pm-out').addEventListener('click', () => signOut(false))
  // full screen (on a TV or a PC hooked to one); hidden where the browser can't
  const fsBtn = items.querySelector('.pm-fs')
  const fsLabel = () => { fsBtn.textContent = document.fullscreenElement ? 'leave full screen' : 'full screen' }
  if (!document.fullscreenEnabled || inApp) fsBtn.hidden = items.querySelector('.pm-fs-sep').hidden = true
  fsBtn.addEventListener('click', () => { setOpen(false); (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}) })
  document.addEventListener('fullscreenchange', fsLabel)
  if (bar) bar.append(wrap)

  // a title's or album's own ☰ takes these items while it's open, so only one ☰ shows
  window.msAccount = {
    into(menu) { if (!menu) return; setOpen(false); note.textContent = ''; items.dataset.moved = '1'; menu.append(items); root.classList.add('pm-moved'); look() },
    back() {
      root.classList.remove('pm-moved')
      if (!items.dataset.moved) return
      delete items.dataset.moved
      if (items.parentElement !== list) list.append(items)
    },
  }
})()
