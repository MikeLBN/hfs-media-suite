// Takes the screenshots for the README, the website and the wiki: the plugin's pages in a real HFS with its stock theme,
// and the helper's phone remote with a made-up "now playing".  node shots.mjs <HFS address> <output folder> <repo folder>
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const [B, OUT, REPO] = process.argv.slice(2)
fs.mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()
const wait = ms => new Promise(r => setTimeout(r, ms))
const shot = async (page, name, clip) => { await wait(1200); await page.screenshot({ path: path.join(OUT, name + '.png'), clip }); console.log('shot', name) }
const desktop = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' }
const phone = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark',
  userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' }

async function signedIn(opts) {
  const ctx = await browser.newContext(opts)
  const r = await ctx.request.post(B + '/~/api/login', { data: { username: 'admin', password: 'adminpw' }, headers: { 'x-hfs-anti-csrf': '1' } })
  if (!r.ok()) throw Error('login ' + r.status())
  return ctx
}

// the sign-in page
{
  const ctx = await browser.newContext(desktop), page = await ctx.newPage()
  await page.goto(B + '/media/'); await page.waitForSelector('form#f'); await page.fill('input[name=username]', 'alice')
  await shot(page, 'sign-in'); await ctx.close()
}
// films and series, music, status, HFS's own page with the menu bar buttons
{
  const ctx = await signedIn(desktop), page = await ctx.newPage()
  await page.goto(B + '/'); await page.waitForSelector('text=Movies & series', { timeout: 30000 })
  await shot(page, 'hfs-menu-bar')
  await page.goto(B + '/media/'); await page.waitForSelector('.media-card', { timeout: 30000 }); await wait(4000)
  await shot(page, 'movies-and-series')
  await page.locator('.media-card', { hasText: 'Metropolis' }).first().click().catch(() => page.locator('.media-card').first().click())
  await wait(3000); await shot(page, 'title', { x: 0, y: 0, width: 1440, height: 700 }) // above the demo file's technical details
  await page.keyboard.press('Escape')
  await page.goto(B + '/media/#series').catch(() => {}); await wait(1500)
  await page.goto(B + '/listen/'); await page.waitForSelector('.album-card', { timeout: 30000 }); await wait(2500)
  await shot(page, 'music')
  await page.locator('.album-card').first().click(); await wait(2500)
  await shot(page, 'album')
  await page.goto(B + '/media/status'); await wait(4000)
  await shot(page, 'status')
  await ctx.close()
}
// on a phone
{
  const ctx = await signedIn(phone), page = await ctx.newPage()
  await page.goto(B + '/media/'); await page.waitForSelector('.media-card', { timeout: 30000 }); await wait(4000)
  await shot(page, 'phone-movies')
  await page.goto(B + '/listen/'); await page.waitForSelector('.album-card', { timeout: 30000 }); await wait(2500)
  await shot(page, 'phone-music')
  await ctx.close()
}
// the helper's remote, with a made-up film playing
{
  const html = fs.readFileSync(path.join(REPO, 'helper/web/remote.html'), 'utf8')
  const status = { reachable: true, state: 2, machine: 'living-room-pc', title: 'Metropolis', subtitle: '1927', position: 2710, duration: 9180,
    volume: 72, muted: false, rate: 1, next: '', tracks: 'ok',
    audio: [{ id: 'a1', name: 'English · AAC 2.0' }, { id: 'a2', name: 'German · AAC 2.0' }], activeAudio: 'a1',
    subtitles: [{ id: 's1', name: 'English · SRT' }, { id: 's2', name: 'French · SRT' }], activeSubtitle: 's1' }
  const ctx = await browser.newContext(phone), page = await ctx.newPage()
  await page.route('http://remote.test/**', route => {
    const u = new URL(route.request().url())
    if (u.pathname.endsWith('/api/status')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(status) })
    if (u.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: '{}' })
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
  })
  await page.goto('http://remote.test/'); await wait(2500)
  await shot(page, 'phone-remote')
  await ctx.close()
}
await browser.close()
