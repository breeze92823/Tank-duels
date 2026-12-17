// Video items: items that cost 1-10 Boxity videos, progress saved on the server ("3/6"). Boxity plays and
// checks each video, its admins decide what is on, how many videos each costs and in which order (the
// config); the server verifies the token, keeps the count and says when an item is earned (net.js
// earnVideoItem). This file is the panel (a Hub button -> list with progress), the offer popup and
// applying the reward. Hidden whenever Boxity cannot show videos (adsAvailable). Never Gems.
import './videoItems.css'
import { adsAvailable, popupDismissed, reviveConfig, takePopupTurn, watchItem } from './bloxity.js'

// The look of each declared item (backend videoRewards.ts VIDEO_ITEMS); the names, counts and order come
// from Boxity's config. `paint` = the video-only paint the item unlocks (owned = done).
const LOOKS = {
  'coin-pouch': { icon: '💰' },
  'double-coins': { icon: '✨' },
  'paint-gold': { icon: '🥇', paint: 'videogold' },
  'paint-platinum': { icon: '💎', paint: 'platinum' },
}
const POPUP_EVERY_MS = 10_000 // Boxity decides how often it may open; never ask more than this
const CFG_MS = 60_000

function el(tag, cls, html = '') {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html) e.innerHTML = html
  return e
}
function onTap(e, fn) {
  e.addEventListener('pointerdown', (ev) => {
    ev.preventDefault()
    ev.stopPropagation()
    fn(ev)
  })
}
const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`

// profile: profile.js; net: net.js `net` (videoProgress); earn(id, token) -> Promise<result>; message(big, small, s, color);
// isCalm(): true when a popup may open (Hub, nothing else open); onGrant(): called after a reward is applied (save now).
export function createVideoItems({ profile, net, earn, message, isCalm, onGrant }) {
  const btn = el('button', 'vid-btn tap hidden', '🎬<span>Free gifts</span>')
  btn.type = 'button'
  const panel = el('div', 'vid-modal hidden', `<div class="card"><div class="title outlined">Free gifts</div><div class="sub outlined">Watch short videos to earn them</div><div class="list"></div><div class="note outlined"></div><button class="back tap" type="button">Back</button></div>`)
  const popup = el('div', 'vid-popup hidden')
  document.body.append(btn, panel, popup)
  panel.addEventListener('pointerdown', (e) => e.stopPropagation())
  popup.addEventListener('pointerdown', (e) => e.stopPropagation())
  const note = panel.querySelector('.note')

  let cfg = null
  let cfgAt = -Infinity
  let busy = false
  let cooldownUntil = 0
  let lastTry = 0
  let popupTimer = 0
  let popupItem = null

  async function config() {
    if (performance.now() - cfgAt > CFG_MS) {
      cfgAt = performance.now()
      cfg = await reviveConfig()
    }
    return cfg
  }
  // The items to show, in the config's order (items switched off are left out).
  async function items() {
    const c = await config()
    return (c?.items ?? []).filter((i) => i.enabled !== false && LOOKS[i.id]).map((i) => ({ ...i, ...LOOKS[i.id] }))
  }
  const progress = (id) => net.videoProgress?.[id] ?? 0
  const owned = (i) => !!i.paint && profile.data.paints.includes(i.paint)

  function label(i) {
    if (owned(i)) return 'Owned'
    const wait = cooldownUntil - Date.now()
    if (wait > 0) return `Next video in ${mmss(wait)}`
    return `▶ ${Math.min(progress(i.id), i.videos)}/${i.videos}`
  }

  async function renderList() {
    const list = panel.querySelector('.list')
    const rows = await items()
    list.innerHTML = ''
    for (const i of rows) {
      const row = el('div', `row${i.best ? ' best' : ''}`)
      row.innerHTML = `<div class="icon">${i.icon}</div><div class="info"><div class="name outlined">${i.name}${i.best ? '<em>BEST</em>' : ''}</div><div class="desc"></div><div class="bar"><i style="width:${Math.min(100, (progress(i.id) / i.videos) * 100)}%"></i></div></div><button class="go tap" type="button"></button>`
      row.querySelector('.desc').textContent = i.description ?? ''
      const go = row.querySelector('.go')
      go.textContent = label(i)
      go.disabled = owned(i) || cooldownUntil > Date.now()
      onTap(go, () => !go.disabled && watch(i))
      list.appendChild(row)
    }
    if (!rows.length) list.appendChild(el('div', 'empty', 'No gifts right now. Come back later!'))
  }

  function openPanel() {
    note.textContent = ''
    panel.classList.remove('hidden')
    document.exitPointerLock?.()
    renderList()
  }
  const closePanel = () => panel.classList.add('hidden')
  onTap(panel.querySelector('.back'), closePanel)
  onTap(panel, (ev) => ev.target === panel && closePanel())
  onTap(btn, () => (panel.classList.contains('hidden') ? openPanel() : closePanel()))

  // One video toward `item`: the panel and popup close while it plays (the player lands back in the game),
  // and come back only if the video did not count.
  async function watch(item) {
    if (busy) return
    busy = true
    const wasPanel = !panel.classList.contains('hidden')
    closePanel()
    closePopup(false)
    const r = await watchItem(item.id)
    let failed = ''
    if (r.status === 'completed') {
      const res = await earn(item.id, r.rewardToken)
      if (res.ok) {
        if (res.grant) {
          const line = profile.grantVideo(res.grant)
          onGrant?.()
          message('VIDEO REWARD', `${item.name}: ${line ?? 'unlocked'}`, 2.6, '#ffd23f')
        } else message(item.name.toUpperCase(), `${res.progress}/${res.videos} videos`, 1.6, '#7dff8a')
      } else failed = res.reason === 'disabled' ? 'That gift is not available right now.' : 'That video could not be counted. Try again.'
    } else if (r.status === 'denied' && r.reason === 'cooldown') {
      cooldownUntil = Date.now() + (r.retryAfterMs ?? 30000)
      failed = 'Next video in a moment…'
    } else failed = 'No video right now, try again later.'
    busy = false
    if (failed && wasPanel) {
      openPanel()
      note.textContent = failed
    }
  }

  // --- The offer popup ("Comet Trail FREE! 3/7"), side of the screen, only at calm moments ------
  function closePopup(dismissed = true) {
    clearTimeout(popupTimer)
    if (popup.classList.contains('hidden')) return
    popup.classList.add('hidden')
    popupItem = null
    if (dismissed) popupDismissed()
  }
  async function offer() {
    const rows = (await items()).filter((i) => !owned(i))
    if (!rows.length) return false
    const item = rows.find((i) => progress(i.id) > 0) ?? rows[0] // the one already started, else the first
    popupItem = item
    popup.innerHTML = `<div class="icon">${item.icon}</div><div class="txt"><b class="outlined"></b><span>FREE! ${Math.min(progress(item.id), item.videos)}/${item.videos}</span></div><button class="x tap" type="button" aria-label="Close">✕</button>`
    popup.querySelector('b').textContent = item.name
    onTap(popup.querySelector('.x'), () => closePopup())
    onTap(popup.querySelector('.icon'), () => watch(item)) // pressing it starts the video, never earlier
    onTap(popup.querySelector('.txt'), () => watch(item))
    popup.classList.remove('hidden')
    popupTimer = setTimeout(() => closePopup(), (cfg?.popup?.showSec ?? 8) * 1000)
    return true
  }

  return {
    // Call every frame: the button follows the Hub; the popup asks Boxity at calm moments.
    tick() {
      const on = adsAvailable() && document.body.classList.contains('in-hub') && !document.body.classList.contains('shopping')
      btn.classList.toggle('hidden', !on)
      if (!on && !panel.classList.contains('hidden')) closePanel()
      const now = performance.now()
      if (!on || busy || popupItem || now - lastTry < POPUP_EVERY_MS || !isCalm() || !panel.classList.contains('hidden')) return
      lastTry = now
      config().then(async () => {
        if (cfg?.popup?.enabled === false || !isCalm()) return
        if ((await takePopupTurn()) && !(await offer())) popupDismissed() // nothing to offer: counts as closed
      })
    },
    get open() {
      return !panel.classList.contains('hidden')
    },
    // A cooldown text that counts down while the panel is open.
    refresh() {
      if (!panel.classList.contains('hidden')) renderList()
    },
  }
}
