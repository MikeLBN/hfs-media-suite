'use strict';{
  // HFS's own file pages (any theme that keeps HFS's menu bar, the stock one included): buttons to the media pages
  const { h } = HFS
  const cfg = HFS.getPluginConfig() || {}
  const clean = (p, fallback) => { p = '/' + String(p || fallback).trim().replace(/^\/+|\/+$/g, ''); return /^\/[a-z0-9._~-]+$/i.test(p) ? p : fallback }
  const go = p => () => { location.href = (HFS.prefixUrl || '') + p + '/' }
  HFS.onEvent('appendMenuBar', () => cfg.menuLinks === false ? null : [
    h(HFS.Btn, { key: 'ms-media', icon: 'play', label: 'Movies & series', tooltip: 'Movies and series', onClick: go(clean(cfg.mediaPagePath, '/media')) }),
    h(HFS.Btn, { key: 'ms-music', icon: '🎵', label: 'Music', tooltip: 'Music', onClick: go(clean(cfg.listenPath, '/listen')) }),
  ])
}
