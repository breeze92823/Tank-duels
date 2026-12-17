// Hub stall shops: a panel at the side (a bottom sheet on portrait phones) listing
// what the stall sells, over a transparent catcher that turns the showcase camera
// when dragged. Garage: armour, engine, tracks. Armory: the Main Gun line + the main-gun
// Arsenal. Rocket Bay: the Secondary line + the secondary Arsenal. Paint Shop: paint
// schemes. Everything costs Coins (earned, never premium).
//
// Arsenal tab (stalls with a slot): one card per weapon of that slot: icon, blurb, stat
// bars (with your upgrades), Buy (Coins + a Wins gate, then equipped) / Equip / Equipped,
// and Try (drives it in the Test Range, onTryWeapon); then greyed "Coming soon" teasers.
//
// Upgrade cards show the line's Mk tier and level bar, each stat now -> after the
// next level, and the button's state: Upgrade / Unlock Mk N (a new look) / short of
// coins / locked until N Wins / maxed. "Peek" puts the next Mk tier's kit on the tank
// until the panel closes or something is bought. Paint cards preview on tap.
import './shop.css'
import { CAMERA, COMING_WEAPONS, PAINTS, UPGRADES, WEAPONS } from './config.js'
import { statsFor, tierOf } from './loadout.js'
import { ICON, formatCoins, keycap } from './hud.js'

export const STALL_LINES = { garage: ['armour', 'engine', 'tracks'], armory: ['main'], rocketBay: ['secondary'], drones: ['support'] }
// Stalls that also sell weapons (an Arsenal tab) and for which slot.
export const STALL_SLOT = { armory: 'main', rocketBay: 'secondary', drones: 'support' }

const COIN = `<svg viewBox="0 0 40 40"><circle cx="20" cy="21" r="16" fill="#c98a12"/><circle cx="20" cy="19" r="16" fill="#ffd23f" stroke="#7a5200" stroke-width="2"/><circle cx="20" cy="19" r="11" fill="none" stroke="#e0a91c" stroke-width="2.5"/></svg>`
const TROPHY = `<svg viewBox="0 0 40 40"><path d="M11 5 H29 V15 A9 9 0 0 1 11 15 Z" fill="#ffd23f" stroke="#7a5200" stroke-width="2"/><rect x="17" y="23" width="6" height="7" fill="#e8b923"/><rect x="12" y="30" width="16" height="5" rx="1.5" fill="#ffd23f" stroke="#7a5200" stroke-width="2"/></svg>`

// What each line's Mk tiers are called (the look you unlock).
const TIER_TITLES = {
  armour: ['Plated', 'Skirted', 'Spaced', 'Reactive', 'Energy'],
  engine: ['Diesel', 'Shielded', 'Quad Stack', 'Turbo', 'Afterburner'],
  tracks: ['Standard', 'Mudguard', 'Steel', 'Hazard', 'Glow'],
}
// Slot lines take their Mk titles from the equipped weapon.
const WEAPON_TIER_TITLES = {
  cannon: ['Standard', 'Extractor', 'Heat Ring', 'Twin', 'Plasma'],
  autocannon: ['Twin', 'Shrouded', 'Cooled', 'Drum-fed', 'Overclocked'],
  railgun: ['Prototype', 'Coiled', 'Long Rail', 'Supercoil', 'Singularity'],
  flak: ['Scatter', 'Drum', 'Banded', 'Shielded', 'Inferno'],
  napalm: ['Mortar', 'Shrouded', 'Twin', 'Drum', 'Blue Flame'],
  rocketPod: ['Six-pack', 'Armoured', 'Hot Tips', 'Twin Pod', 'Firestorm'],
  homing: ['Seeker', 'Railed', 'Hot Seeker', 'Long Dish', 'Predator'],
  mines: ['Dispenser', 'Plated', 'Warning Bar', 'Twin Chute', 'Minefield'],
  attackDrone: ['Scout', 'Rimmed', 'Masted', 'Overclocked', 'Hunter-Killer'],
  repairDrone: ['Medic', 'Rimmed', 'Masted', 'Field Surgeon', 'Lifeline'],
  shield: ['Ward', 'Rimmed', 'Masted', 'Aegis', 'Fortress'],
}
const BLURB = {
  armour: 'Thicker plating: more armour.',
  engine: 'More speed, faster acceleration, quicker boost.',
  tracks: 'Sharper turns, quicker dash and jump.',
  main: 'Upgrades whichever main gun you have equipped.',
  secondary: 'Upgrades whichever secondary you have equipped.',
  support: 'Upgrades whichever drone or shield you have equipped.',
}
const sec = (v) => `${v.toFixed(2)}s`
// [label, read(stats), format, lowerIsBetter]
const STATS = {
  armour: [['Armour', (s) => s.hp, (v) => String(Math.round(v))]],
  engine: [
    ['Top speed', (s) => s.maxSpeed * 3.6, (v) => `${v.toFixed(0)} km/h`],
    ['Acceleration', (s) => s.accel, (v) => v.toFixed(1)],
    ['Boost cooldown', (s) => s.boost.cooldown, (v) => `${v.toFixed(1)}s`, true],
  ],
  tracks: [
    ['Turn rate', (s) => (s.turnRate * 180) / Math.PI, (v) => `${v.toFixed(0)}°/s`],
    ['Dash cooldown', (s) => s.dashCooldown, sec, true],
    ['Jump cooldown', (s) => s.jumpCooldown, sec, true],
  ],
}
// Slot lines: weapon fields worth a row, shown when the equipped weapon has the field and
// the line changes it. [label, field, format, lowerIsBetter]
const WEAPON_ROWS = [
  ['Damage', 'damage', (v) => v.toFixed(1)],
  ['Burn', 'dps', (v) => `${v.toFixed(1)}/s`],
  ['Fire pools', 'puddles', (v) => String(Math.round(v))],
  ['Reload', 'reload', sec, true],
  ['Shell speed', 'speed', (v) => `${v.toFixed(0)} m/s`],
  ['Heal', 'heal', (v) => `${Math.round(v * 100)}%`],
  ['Shield', 'absorb', (v) => String(Math.round(v))],
  ['Active for', 'duration', (v) => `${v.toFixed(1)}s`],
  ['Cooldown', 'cooldown', (v) => `${v.toFixed(1)}s`, true],
]
function statRows(line, weaponId) {
  if (STATS[line]) return STATS[line]
  const spec = UPGRADES.lines[line]
  const w = WEAPONS[weaponId]
  if (!w) return [] // nothing equipped in that slot yet
  return WEAPON_ROWS.filter(([, f]) => typeof w[f] === 'number' && (spec.weaponStats?.[f] || spec.weaponPerTier?.[f])).map(([label, f, fmt, lower]) => [label, (s) => s.weapons[weaponId][f], fmt, lower])
}

// Arsenal stat bars: what a weapon does per shot, how often, how far, how wide.
// Bars are relative to the best weapon of the slot (or a floor, so one weapon isn't "full").
// Support items: what they do (zap rate / heal / soak), how long it lasts vs its cooldown,
// how soon it is back.
const SUPPORT_BARS = [
  ['Effect', (w) => (w.role === 'attack' ? (w.damage / w.interval) * 9 : w.role === 'repair' ? w.heal * 220 : w.absorb), 80],
  ['Uptime', (w) => (100 * w.duration) / w.cooldown, 40],
  ['Recharge', (w) => 60 / w.cooldown, 5],
]
// Damage = per trigger pull (every pellet, any burn); Fire rate = rounds a minute kept up.
const BARS = [
  ['Damage', (w) => w.damage * (w.pellets ?? 1) + (w.dps ?? 0) * (w.burnTime ?? 0) * (w.puddles ?? 0), 120],
  ['Fire rate', (w) => (60 * (w.magazine ?? 1)) / ((w.magazine - 1) * (w.interval ?? 0) + w.reload + (w.charge ?? 0)), 60],
  ['Range', (w) => (w.kind === 'lob' ? w.maxRange : w.kind === 'beam' ? w.range * 0.7 : w.kind === 'mine' ? 12 : Math.min(250, w.speed * w.life * 0.6)), 220],
  ['Splash', (w) => w.splashRadius + (w.puddles ? w.spread : 0) + (w.pierce ? 2 : 0), 8],
]

function el(tag, cls, html = '') {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html) e.innerHTML = html
  return e
}
const coins = (n) => `${COIN}${formatCoins(n)}`
// Same rule as shop.css: portrait phones get a bottom sheet, everything else a side panel.
const sheetQuery = matchMedia('(orientation: portrait) and (max-width: 700px)')
const isPortraitSheet = () => sheetQuery.matches

// profile: profile.js; onBuy({ kind: 'line' | 'paint' | 'weapon', id, result }); onPreview(look | null)
// with look = { tiers } | { paint }; onClose(); onDrag(dxPixels); onTryWeapon(id) (Arsenal Try).
export function createShop({ profile, onBuy, onPreview, onClose, onDrag, onTryWeapon }) {
  const root = el('div', 'shop hidden')
  const catcher = el('div', 'shop-catcher')
  const panel = el(
    'div',
    'shop-panel',
    `<div class="head"><div class="title outlined"></div><div class="wallet"><span class="c outlined"></span><span class="w outlined"></span></div><button class="close tap" type="button" aria-label="Close">✕</button></div><div class="tabs"><button class="tab tap" type="button" data-tab="upgrades">Upgrades</button><button class="tab tap" type="button" data-tab="arsenal">Arsenal</button></div><div class="list"></div><div class="foot"></div>`,
  )
  root.append(catcher, panel)
  document.body.appendChild(root)
  const list = panel.querySelector('.list')

  let zone = null
  let preview = null // { line } | { paint }
  let tab = 'upgrades' // stalls with a slot: 'upgrades' | 'arsenal'
  for (const b of panel.querySelectorAll('.tab')) {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (tab === b.dataset.tab) return
      tab = b.dataset.tab
      if (preview) setPreview(null)
      list.scrollTop = 0
      render()
    })
  }

  // --- Drag the showcase round (mouse or finger) on the catcher ---
  let drag = null
  catcher.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    drag = { id: e.pointerId, x: e.clientX }
    catcher.setPointerCapture?.(e.pointerId)
  })
  catcher.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return
    onDrag?.(e.clientX - drag.x)
    drag.x = e.clientX
  })
  const endDrag = (e) => {
    if (drag && e.pointerId === drag.id) drag = null
  }
  catcher.addEventListener('pointerup', endDrag)
  catcher.addEventListener('pointercancel', endDrag)
  panel.addEventListener('pointerdown', (e) => e.stopPropagation())
  panel.querySelector('.close').addEventListener('pointerdown', (e) => {
    e.preventDefault()
    shop.close()
  })
  window.addEventListener('keydown', (e) => {
    if (!zone || e.repeat) return
    if (e.code === 'Backspace') shop.close()
  })

  function setPreview(p) {
    preview = p
    onPreview?.(!p ? null : p.paint ? { paint: PAINTS[p.paint] } : { tiers: { ...tiersNow(), [p.line]: tierOf(profile.level(p.line)) + 1 } })
  }
  function tiersNow() {
    const t = {}
    for (const line of Object.keys(UPGRADES.lines)) t[line] = tierOf(profile.level(line))
    return t
  }

  // --- Cards ---------------------------------------------------------------------------------
  function lineCard(line) {
    const level = profile.level(line)
    const tier = tierOf(level)
    const max = UPGRADES.maxLevel
    const per = UPGRADES.levelsPerTier
    const levels = profile.data.levels
    const now = statsFor(levels)
    const next = level < max ? statsFor({ ...levels, [line]: level + 1 }) : null
    const blocker = profile.blocker(line)
    const cost = profile.cost(line)
    const nextTier = level < max ? tierOf(level + 1) : tier
    const tierUp = next && nextTier !== tier
    const card = el('div', `item line${tierUp ? ' tierup' : ''}`)
    card.dataset.line = line

    let bar = ''
    for (let t = 0; t < UPGRADES.tierNames.length; t++) {
      let cells = ''
      for (let i = 1; i <= per; i++) cells += `<i class="${t * per + i <= level ? 'on' : ''}"></i>`
      bar += `<span class="tier${t === tier ? ' cur' : ''}">${cells}</span>`
    }
    const slot = UPGRADES.lines[line].slot
    const weaponId = slot ? profile.data.loadout[slot] : null
    const titles = TIER_TITLES[line] ?? WEAPON_TIER_TITLES[weaponId] ?? UPGRADES.tierNames
    const rows = statRows(line, weaponId)
      .map(([label, read, fmt, lower]) => {
        const a = read(now)
        const b = next ? read(next) : a
        const better = lower ? b < a - 1e-6 : b > a + 1e-6
        return `<div class="stat"><span>${label}</span><b>${fmt(a)}</b>${next ? `<em class="${better ? 'up' : ''}">→ ${fmt(b)}</em>` : ''}</div>`
      })
      .join('')

    let btn
    if (blocker === 'empty') btn = `<button class="buy locked tap" type="button">Get one in the Arsenal →</button>`
    else if (blocker === 'max') btn = `<button class="buy maxed" type="button" disabled>MAXED</button>`
    else if (blocker === 'wins') btn = `<button class="buy locked tap" type="button">🔒 Needs ${UPGRADES.tierWins[nextTier]} Wins</button>`
    else btn = `<button class="buy tap${tierUp ? ' gold' : ''}${blocker === 'coins' ? ' short' : ''}" type="button">${tierUp ? `Unlock ${UPGRADES.tierNames[nextTier]}` : 'Upgrade'}<span class="price">${coins(cost)}</span></button>`
    const canPeek = tier < UPGRADES.tierNames.length - 1 && blocker !== 'empty'
    const peeking = preview?.line === line
    const peekBtn = canPeek ? `<button class="peek tap${peeking ? ' on' : ''}" type="button">👁 ${UPGRADES.tierNames[tier + 1]}</button>` : ''

    card.innerHTML = `<div class="top"><div class="name outlined">${UPGRADES.lines[line].name}${weaponId ? ` <small>· ${WEAPONS[weaponId].name}</small>` : ''}</div><div class="mk">${blocker === 'empty' ? 'Nothing equipped' : `${UPGRADES.tierNames[tier]} · ${titles[tier]}`}</div></div><div class="blurb">${BLURB[line]}</div><div class="bar">${bar}</div><div class="lvl">Level ${level} / ${max}${tierUp ? ` · next: <b>${titles[nextTier]}</b> look` : ''}</div><div class="stats">${rows}</div><div class="actions">${peekBtn}${btn}</div>`
    card.querySelector('.buy')?.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (blocker === 'max') return
      if (blocker === 'empty') {
        tab = 'arsenal'
        render()
        return
      }
      if (preview) setPreview(null)
      const result = profile.buy(line)
      onBuy?.({ kind: 'line', id: line, result })
      if (!result.ok) nudge(card.querySelector('.buy'))
      else flash(line)
    })
    card.querySelector('.peek')?.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      setPreview(peeking ? null : { line })
      render()
    })
    return card
  }

  function paintCard(id) {
    const p = PAINTS[id]
    const owned = profile.data.paints.includes(id)
    const worn = profile.data.paint === id
    const card = el('div', `item paint${preview?.paint === id ? ' previewing' : ''}${worn ? ' worn' : ''}`)
    card.dataset.paint = id
    let btn
    if (worn) btn = `<button class="buy maxed" type="button" disabled>Equipped</button>`
    else if (owned) btn = `<button class="buy tap" type="button">Equip</button>`
    else if (p.video) btn = `<button class="buy maxed" type="button" disabled>🎬 Video reward</button>`
    else btn = `<button class="buy tap${profile.data.coins < p.cost ? ' short' : ''}" type="button"><span class="price">${coins(p.cost)}</span></button>`
    card.innerHTML = `<div class="swatch tap"><i style="background:${p.hull}"></i><i style="background:${p.dark}"></i><i style="background:${p.light}"></i><s style="background:linear-gradient(90deg, ${p.flag[1]} 0 22%, ${p.flag[0]} 22%)"></s></div><div class="name outlined">${p.name}</div>${btn}`
    card.querySelector('.swatch').addEventListener('pointerdown', (e) => {
      e.preventDefault()
      setPreview(preview?.paint === id || worn ? null : { paint: id })
      render()
    })
    card.querySelector('.buy')?.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (worn) return
      preview = null // before the purchase re-renders the cards
      let result
      if (owned) result = { ok: profile.equipPaint(id), equip: true }
      else result = profile.buyPaint(id)
      if (!result.ok) render()
      onBuy?.({ kind: 'paint', id, result })
      if (!result.ok) nudge(card.querySelector('.buy'))
      else flash(id)
    })
    return card
  }

  // --- Arsenal ---------------------------------------------------------------------------------
  function weaponCard(id, slot, stats) {
    const w = WEAPONS[id]
    const owned = profile.data.weapons.includes(id)
    const worn = profile.data.loadout[slot] === id
    const blocker = owned ? null : profile.weaponBlocker(id)
    const card = el('div', `item weapon${worn ? ' worn' : ''}`)
    card.dataset.weapon = id
    const peers = Object.keys(WEAPONS).filter((k) => WEAPONS[k].slot === slot)
    const bars = (slot === 'support' ? SUPPORT_BARS : BARS).map(([label, read, floor]) => {
      const top = Math.max(floor, ...peers.map((k) => read(stats.weapons[k])))
      const v = read(stats.weapons[id])
      return `<div class="wbar"><span>${label}</span><i><b style="width:${Math.round((100 * v) / top)}%"></b></i></div>`
    }).join('')
    let btn
    if (worn) btn = `<button class="buy maxed" type="button" disabled>Equipped</button>`
    else if (owned) btn = `<button class="buy tap" type="button">Equip</button>`
    else if (blocker === 'wins') btn = `<button class="buy locked tap" type="button">🔒 Needs ${w.wins} Wins</button>`
    else btn = `<button class="buy tap gold${blocker === 'coins' ? ' short' : ''}" type="button">Unlock<span class="price">${coins(w.price)}</span></button>`
    card.innerHTML = `<div class="top"><div class="wicon">${ICON[w.icon] ?? ''}</div><div><div class="name outlined">${w.name}</div><div class="blurb">${w.blurb ?? ''}</div></div></div><div class="wbars">${bars}</div><div class="actions"><button class="peek tap" type="button">Try</button>${btn}</div>`
    card.querySelector('.peek').addEventListener('pointerdown', (e) => {
      e.preventDefault()
      onTryWeapon?.(id)
    })
    card.querySelector('.buy')?.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (worn) return
      const result = owned ? { ok: profile.equipWeapon(id), equip: true } : profile.buyWeapon(id)
      onBuy?.({ kind: 'weapon', id, result })
      if (!result.ok) nudge(card.querySelector('.buy'))
      else flash(id)
    })
    return card
  }
  function arsenal(slot) {
    const stats = statsFor(profile.data.levels)
    for (const id of Object.keys(WEAPONS)) if (WEAPONS[id].slot === slot) list.appendChild(weaponCard(id, slot, stats))
    for (const t of COMING_WEAPONS[slot] ?? []) list.appendChild(el('div', 'item weapon soon', `<div class="top"><div class="wicon">?</div><div><div class="name outlined">${t.name}</div><div class="blurb">${t.blurb}</div></div></div><div class="soonTag">Coming soon</div>`))
  }

  function render() {
    if (!zone) return
    panel.querySelector('.c').innerHTML = coins(profile.data.coins)
    panel.querySelector('.w').innerHTML = `${TROPHY}${profile.data.wins}`
    const slot = STALL_SLOT[zone.id]
    panel.querySelector('.tabs').style.display = slot ? '' : 'none'
    for (const b of panel.querySelectorAll('.tab')) b.classList.toggle('on', b.dataset.tab === tab)
    const scroll = list.scrollTop
    list.innerHTML = ''
    list.classList.toggle('grid', zone.id === 'paint')
    if (zone.id === 'paint') for (const id of Object.keys(PAINTS)) list.appendChild(paintCard(id))
    else if (slot && tab === 'arsenal') arsenal(slot)
    else for (const line of STALL_LINES[zone.id] ?? []) list.appendChild(lineCard(line))
    list.scrollTop = scroll
  }
  // The card just bought from glows once (after the re-render the purchase caused).
  function flash(id) {
    requestAnimationFrame(() => list.querySelector(`[data-line="${id}"], [data-paint="${id}"], [data-weapon="${id}"]`)?.classList.add('bought'))
  }
  function nudge(button) {
    button?.classList.remove('nudge')
    void button?.offsetWidth
    button?.classList.add('nudge')
  }
  profile.onChange(() => render())

  const shop = {
    get isOpen() {
      return !!zone
    },
    get stall() {
      return zone
    },
    // tab: 'upgrades' | 'arsenal' for stalls that sell weapons. Default: upgrades, except a
    // stall whose slot is still empty (the Drone Hangar before your first drone) opens on its
    // Arsenal.
    open(z, openTab) {
      zone = z
      preview = null
      const slot = STALL_SLOT[z.id]
      tab = openTab ?? (slot && !profile.data.loadout[slot] ? 'arsenal' : 'upgrades')
      panel.style.setProperty('--accent', z.color)
      panel.querySelector('.title').textContent = z.name
      panel.querySelector('.foot').innerHTML = `<span class="desk">Drag to look round · ${keycap('E')} close</span><span class="touch">Drag to look round</span>`
      root.classList.remove('hidden')
      panel.classList.remove('in')
      void panel.offsetWidth
      panel.classList.add('in')
      document.body.classList.add('shopping')
      document.exitPointerLock?.()
      list.scrollTop = 0
      render()
    },
    close() {
      if (!zone) return
      zone = null
      if (preview) setPreview(null)
      root.classList.add('hidden')
      document.body.classList.remove('shopping')
      onClose?.()
    },
    // Where the showcase camera puts the tank: left of the side panel, or above the sheet.
    // The side panel covers a share of the screen's width: shift the look point right by
    // that share of the half-view width at the showcase distance, so the tank sits centred
    // in the open part.
    framing() {
      const tanHalf = Math.tan(((CAMERA.fov / 2) * Math.PI) / 180)
      if (isPortraitSheet()) {
        // The sheet covers the bottom share of the screen: look below the tank by that share.
        const distance = 12
        const share = (panel.getBoundingClientRect().height + 12) / window.innerHeight
        return { shiftX: 0, shiftY: -share * distance * tanHalf, distance }
      }
      const distance = 10
      const share = (panel.getBoundingClientRect().width + 16) / window.innerWidth
      const halfWidth = distance * tanHalf * (window.innerWidth / window.innerHeight)
      return { shiftX: share * halfWidth, shiftY: -0.2, distance }
    },
    // Where centre-screen banners should sit so the panel doesn't cover them ([left, top] CSS).
    bannerAt() {
      if (isPortraitSheet()) return ['50%', '16%']
      const share = (panel.getBoundingClientRect().width + 16) / window.innerWidth
      return [`${((1 - share) / 2) * 100}%`, '30%']
    },
  }
  return shop
}
