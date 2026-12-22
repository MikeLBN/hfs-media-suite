/* the media and music pages: when the Media Suite helper on this PC is older than the one the server carries, a small card
   offers the new one. "Update" asks the helper to fetch it and restart itself (helpers from 1.0.26 on); an older
   helper gets the download and how to swap it once. Not in the Android app, and only on a Windows PC or through a PC's
   helper address. "Not now" hides it until the server carries a newer one again. */
(() => {
  if (window.MediaSuiteApp || /MediaSuiteApp\//.test(navigator.userAgent)) return
  const root = document.documentElement, viaPc = root.classList.contains('via-pc')
  if (!viaPc && !/Windows NT/.test(navigator.userAgent)) return
  const SELF_UPDATE = [1, 0, 26] // the first helper that can update itself
  const parse = v => /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim())?.slice(1).map(Number) || null
  const newer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false }
  const getJson = async (url, opts = {}) => {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 2500)
    try { const r = await fetch(url, { cache: 'no-store', signal: ctl.signal, ...opts }); return r.ok ? await r.json() : null } catch { return null } finally { clearTimeout(timer) }
  }
  const ping = () => viaPc ? getJson('/~/media-suite-pc/ping', { credentials: 'same-origin' }) : getJson('http://127.0.0.1:13580/api/ping', { credentials: 'omit' })
  const b64url = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const SKIP = 'media-suite:helper-skip'

  const style = document.createElement('style')
  style.textContent = `#hu{position:fixed;right:16px;top:72px;z-index:1300;width:min(320px,calc(100vw - 32px));box-sizing:border-box;padding:14px 16px;border:1px solid rgba(255,255,255,.08);border-radius:14px;background:rgba(36,40,52,.94);-webkit-backdrop-filter:blur(24px);backdrop-filter:blur(24px);box-shadow:0 14px 34px rgba(0,0,0,.4);color:rgba(245,246,247,.8);font:300 13px/1.45 BlinkMacSystemFont,-apple-system,Inter,"Segoe UI Variable","Segoe UI",sans-serif}
#hu b{color:#f5f6f7;font-weight:500}
#hu p{margin:0 0 10px}
#hu .hu-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#hu button,#hu a.hu-btn{padding:7px 14px;border:1px solid rgba(255,255,255,.1);border-radius:999px;background:rgba(255,255,255,.08);color:#f5f6f7;font:inherit;text-decoration:none;cursor:pointer}
#hu .hu-main{background:rgba(255,255,255,.18)}
#hu button:hover,#hu a.hu-btn:hover{background:rgba(255,255,255,.24)}
#hu button:disabled{opacity:.5;cursor:default}
#hu .hu-note{margin:10px 0 0;color:rgba(245,246,247,.63)}
#hu .hu-note:empty{display:none}
@media(max-width:650px){#hu{top:auto;bottom:64px;right:12px;left:12px;width:auto}}`

  async function check() {
    const [mine, carried] = await Promise.all([ping(), getJson('/~/media-suite/helper-version', { credentials: 'same-origin' })])
    const have = parse(mine?.helper === 'media-suite' && mine.version), offer = parse(carried?.version)
    if (!have || !offer || !newer(offer, have)) return
    try { if (localStorage.getItem(SKIP) === carried.version) return } catch {}
    show(mine.version, carried.version, !newer(SELF_UPDATE, have), mine.name)
  }

  function show(have, offer, canSelf, name) {
    if (document.getElementById('hu')) return
    document.head.append(style)
    const card = document.createElement('section'); card.id = 'hu'; card.setAttribute('role', 'status')
    const where = viaPc ? (name || root.dataset.pcName || 'that PC') : 'this PC'
    card.innerHTML = '<p></p><div class="hu-row"></div><p class="hu-note"></p>'
    const text = card.querySelector('p'), row = card.querySelector('.hu-row'), note = card.querySelector('.hu-note')
    text.append('A new Media Suite helper is ready: ')
    const b = document.createElement('b'); b.textContent = offer; text.append(b, `. The one on ${where} is ${have}.`)
    const later = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Not now' })
    later.addEventListener('click', () => { try { localStorage.setItem(SKIP, offer) } catch {} card.remove() })
    if (canSelf) {
      const go = Object.assign(document.createElement('button'), { type: 'button', className: 'hu-main', textContent: 'Update' })
      go.addEventListener('click', async () => {
        go.disabled = true; note.textContent = 'Updating. The helper restarts by itself.'
        if (viaPc) {
          try {
            const r = await fetch('/~/media-suite-pc/update', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json', 'x-hfs-anti-csrf': '1' }, body: '{}' })
            if (!r.ok) { let j = {}; try { j = await r.json() } catch {} throw Error(j.error || 'the helper answered ' + r.status) }
          } catch (e) { note.textContent = 'Couldn\'t update: ' + e.message; go.disabled = false; return }
        } else location.href = 'hfsmedia://update/?d=' + b64url(JSON.stringify({ server: location.origin }))
        for (let i = 0; i < 30; i++) { // the new one answers once the old one has closed
          await new Promise(r => setTimeout(r, 1500))
          const now = await ping()
          if (now?.version === offer) { note.textContent = ''; text.replaceChildren(`The Media Suite helper on ${where} is now ${offer}.`); row.replaceChildren(); setTimeout(() => card.remove(), 5000); return }
        }
        note.textContent = 'The helper hasn\'t come back yet. If its icon shows a message, it says what went wrong.'; go.disabled = false
      })
      row.append(go, later)
    } else {
      // helpers before 1.0.26 can't replace themselves: this one time by hand
      const dl = Object.assign(document.createElement('a'), { className: 'hu-btn hu-main', href: '/~/media-suite/MediaSuiteHelper.exe', textContent: 'Download' }); dl.download = ''
      row.append(dl, later)
      note.textContent = viaPc ? `Do this on ${where}: exit the helper (its tray icon, Exit), put the new MediaSuiteHelper.exe in place of the old one and start it. Later updates are one click.`
        : 'Exit the helper (its tray icon, Exit), put the new MediaSuiteHelper.exe in place of the old one and start it. Later updates are one click.'
    }
    document.body.append(card)
  }

  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', () => setTimeout(check, 800)); else setTimeout(check, 800)
})()
