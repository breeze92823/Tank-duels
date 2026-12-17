// DOM HUD. Built once; update() only touches the DOM when a value changed.
import './hud.css'
import { SLOTS } from './config.js'

export const ICON = {
  attackDrone: `<svg viewBox="0 0 100 70"><rect x="36" y="28" width="28" height="14" rx="4" fill="#5a6170" stroke="#22252c" stroke-width="3"/><path d="M36 32 L18 22 M64 32 L82 22 M36 40 L18 50 M64 40 L82 50" stroke="#22252c" stroke-width="4"/><ellipse cx="18" cy="20" rx="13" ry="4" fill="#9aa1b2"/><ellipse cx="82" cy="20" rx="13" ry="4" fill="#9aa1b2"/><ellipse cx="18" cy="52" rx="13" ry="4" fill="#9aa1b2"/><ellipse cx="82" cy="52" rx="13" ry="4" fill="#9aa1b2"/><circle cx="50" cy="44" r="5" fill="#ff4a3a"/><path d="M50 50 L58 66" stroke="#ff4a3a" stroke-width="3"/></svg>`,
  repairDrone: `<svg viewBox="0 0 100 70"><rect x="36" y="22" width="28" height="14" rx="4" fill="#5a6170" stroke="#22252c" stroke-width="3"/><path d="M36 26 L20 18 M64 26 L80 18" stroke="#22252c" stroke-width="4"/><ellipse cx="20" cy="16" rx="12" ry="4" fill="#9aa1b2"/><ellipse cx="80" cy="16" rx="12" ry="4" fill="#9aa1b2"/><rect x="42" y="44" width="16" height="22" rx="3" fill="#5be37b" stroke="#1a5a2a" stroke-width="2.5"/><rect x="39" y="49" width="22" height="12" rx="3" fill="#5be37b" stroke="#1a5a2a" stroke-width="2.5"/></svg>`,
  shield: `<svg viewBox="0 0 100 70"><path d="M50 4 C70 10 82 12 84 14 C84 42 70 58 50 66 C30 58 16 42 16 14 C18 12 30 10 50 4 Z" fill="#43e6ff" fill-opacity="0.35" stroke="#43e6ff" stroke-width="4"/><path d="M50 14 C62 18 70 19 72 20 C72 40 62 50 50 56 C38 50 28 40 28 20 C30 19 38 18 50 14 Z" fill="#7fe3ff" fill-opacity="0.5"/></svg>`,
  rocketPod: `<svg viewBox="0 0 100 70"><g transform="rotate(-12 50 35)"><rect x="22" y="14" width="56" height="42" rx="6" fill="#5a6170" stroke="#2b2e36" stroke-width="3"/><g fill="#e8443a" stroke="#2b2e36" stroke-width="2"><circle cx="80" cy="24" r="5"/><circle cx="80" cy="36" r="5"/><circle cx="80" cy="48" r="5"/><circle cx="68" cy="24" r="5"/><circle cx="68" cy="36" r="5"/><circle cx="68" cy="48" r="5"/></g><path d="M8 30 L22 34 L8 38 Z" fill="#ff8a1f"/></g></svg>`,
  homing: `<svg viewBox="0 0 100 70"><g transform="rotate(-14 50 35)"><rect x="18" y="22" width="56" height="10" rx="5" fill="#e4e0d8" stroke="#2b2e36" stroke-width="2.5"/><rect x="18" y="40" width="56" height="10" rx="5" fill="#e4e0d8" stroke="#2b2e36" stroke-width="2.5"/><path d="M74 22 L88 27 L74 32 Z M74 40 L88 45 L74 50 Z" fill="#e8443a" stroke="#2b2e36" stroke-width="2"/></g><circle cx="22" cy="12" r="9" fill="none" stroke="#ff4a3a" stroke-width="3"/><path d="M22 4 V20 M14 12 H30" stroke="#ff4a3a" stroke-width="2.5"/></svg>`,
  mines: `<svg viewBox="0 0 100 70"><ellipse cx="50" cy="44" rx="34" ry="12" fill="#3b3f48" stroke="#22252c" stroke-width="3"/><ellipse cx="50" cy="38" rx="34" ry="12" fill="#5a6170" stroke="#22252c" stroke-width="3"/><rect x="40" y="24" width="20" height="12" rx="4" fill="#5a6170" stroke="#22252c" stroke-width="3"/><circle cx="50" cy="22" r="5" fill="#ff4a3a"/></svg>`,
  autocannon: `<svg viewBox="0 0 100 60"><g transform="rotate(14 50 30)"><rect x="4" y="18" width="64" height="8" rx="4" fill="#7a8090" stroke="#2b2e36" stroke-width="2.5"/><rect x="4" y="32" width="64" height="8" rx="4" fill="#7a8090" stroke="#2b2e36" stroke-width="2.5"/><rect x="60" y="14" width="30" height="30" rx="5" fill="#9aa1b2" stroke="#2b2e36" stroke-width="3"/><rect x="70" y="44" width="16" height="12" rx="2" fill="#c7b06a" stroke="#2b2e36" stroke-width="2.5"/><circle cx="6" cy="22" r="3" fill="#ffd23f"/><circle cx="6" cy="36" r="3" fill="#ffd23f"/></g></svg>`,
  railgun: `<svg viewBox="0 0 100 60"><g transform="rotate(10 50 30)"><rect x="6" y="18" width="70" height="7" rx="2" fill="#9aa1b2" stroke="#2b2e36" stroke-width="2.5"/><rect x="6" y="35" width="70" height="7" rx="2" fill="#9aa1b2" stroke="#2b2e36" stroke-width="2.5"/><rect x="8" y="28" width="66" height="4" rx="2" fill="#7fe3ff"/><ellipse cx="30" cy="30" rx="4" ry="15" fill="none" stroke="#43e6ff" stroke-width="3"/><ellipse cx="50" cy="30" rx="4" ry="15" fill="none" stroke="#43e6ff" stroke-width="3"/><rect x="70" y="14" width="22" height="32" rx="5" fill="#5a6170" stroke="#2b2e36" stroke-width="3"/></g></svg>`,
  flak: `<svg viewBox="0 0 100 60"><g transform="rotate(12 50 30)"><path d="M10 16 L26 20 L26 40 L10 44 Z" fill="#9aa1b2" stroke="#2b2e36" stroke-width="3" stroke-linejoin="round"/><rect x="24" y="20" width="44" height="20" rx="6" fill="#7a8090" stroke="#2b2e36" stroke-width="3"/><rect x="64" y="16" width="26" height="28" rx="5" fill="#5a6170" stroke="#2b2e36" stroke-width="3"/><circle cx="74" cy="48" r="7" fill="#c7b06a" stroke="#2b2e36" stroke-width="2.5"/></g><circle cx="4" cy="14" r="3" fill="#ff8a1f"/><circle cx="2" cy="28" r="3" fill="#ff8a1f"/><circle cx="6" cy="40" r="3" fill="#ff8a1f"/></svg>`,
  coin: `<svg viewBox="0 0 40 40"><circle cx="20" cy="21" r="16" fill="#c98a12"/><circle cx="20" cy="19" r="16" fill="#ffd23f" stroke="#7a5200" stroke-width="2"/><circle cx="20" cy="19" r="11" fill="none" stroke="#e0a91c" stroke-width="2.5"/><path d="M20 11 L22.4 16.4 L28 17 L23.8 20.8 L25 26.4 L20 23.5 L15 26.4 L16.2 20.8 L12 17 L17.6 16.4 Z" fill="#fff3b0" stroke="#b07800" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  bolt: `<svg viewBox="0 0 40 40"><path d="M23 3 L8 23 H19 L16 37 L32 15 H21 Z" fill="#7fe3ff" stroke="#0f5a78" stroke-width="2.5" stroke-linejoin="round"/></svg>`,
  cannon: `<svg viewBox="0 0 100 60"><g transform="rotate(18 50 30)"><rect x="6" y="20" width="62" height="16" rx="7" fill="#7a8090" stroke="#2b2e36" stroke-width="3"/><rect x="62" y="16" width="30" height="24" rx="6" fill="#9aa1b2" stroke="#2b2e36" stroke-width="3"/><rect x="2" y="17" width="16" height="22" rx="5" fill="#5d6372" stroke="#2b2e36" stroke-width="3"/><rect x="20" y="22" width="44" height="4" rx="2" fill="#b4bac8"/></g></svg>`,
  napalm: `<svg viewBox="0 0 100 70"><g transform="rotate(-15 50 35)"><rect x="34" y="26" width="52" height="22" rx="8" fill="#9b8fd8" stroke="#2b2e36" stroke-width="3"/><rect x="72" y="30" width="20" height="14" rx="4" fill="#c7bdf2" stroke="#2b2e36" stroke-width="3"/><ellipse cx="30" cy="37" rx="22" ry="25" fill="#ff8a1c" stroke="#2b2e36" stroke-width="3"/><ellipse cx="30" cy="37" rx="12" ry="15" fill="#2b2e36"/><ellipse cx="30" cy="37" rx="7" ry="9" fill="#ffd34a"/></g></svg>`,
  speed: `<svg viewBox="0 0 100 70"><path d="M58 30 L96 4 L84 30 L98 26 L70 48 Z" fill="#ffcf3a" stroke="#ff7a00" stroke-width="3" stroke-linejoin="round"/><g transform="rotate(-24 45 46)"><rect x="6" y="34" width="72" height="24" rx="12" fill="#2a2d35" stroke="#15171c" stroke-width="3"/><circle cx="20" cy="46" r="7" fill="#7b8396"/><circle cx="36" cy="46" r="7" fill="#7b8396"/><circle cx="52" cy="46" r="7" fill="#7b8396"/><circle cx="66" cy="46" r="7" fill="#7b8396"/></g></svg>`,
  jump: `<svg viewBox="0 0 40 40"><path d="M20 4 L36 20 H27 V36 H13 V20 H4 Z" stroke-linejoin="round"/></svg>`,
  dash: `<svg viewBox="0 0 40 40"><path d="M4 20 L16 9 V15 H34 V25 H16 V31 Z" stroke-linejoin="round"/><path d="M24 11 H36 M26 29 H36" stroke-width="3" stroke="#b9bcc4" stroke-linecap="round"/></svg>`,
  mouseL: `<svg viewBox="0 0 24 32"><rect x="2" y="2" width="20" height="28" rx="10" fill="#e8eaf0" stroke="#22252c" stroke-width="2"/><path d="M12 2 V13 M2 13 H22" stroke="#22252c" stroke-width="2"/><path d="M3 13 V12 A9 9 0 0 1 12 3 V13 Z" fill="#3c414d"/></svg>`,
  mouseR: `<svg viewBox="0 0 24 32"><rect x="2" y="2" width="20" height="28" rx="10" fill="#e8eaf0" stroke="#22252c" stroke-width="2"/><path d="M12 2 V13 M2 13 H22" stroke="#22252c" stroke-width="2"/><path d="M21 13 V12 A9 9 0 0 0 12 3 V13 Z" fill="#3c414d"/></svg>`,
  trophy: `<svg viewBox="0 0 40 40"><path d="M11 5 H29 V15 A9 9 0 0 1 11 15 Z" fill="#ffd23f" stroke="#7a5200" stroke-width="2"/><path d="M11 8 H5 V11 A6 6 0 0 0 12 17 M29 8 H35 V11 A6 6 0 0 1 28 17" fill="none" stroke="#7a5200" stroke-width="2.5"/><rect x="17" y="23" width="6" height="7" fill="#e8b42a"/><rect x="11" y="30" width="18" height="6" rx="2" fill="#ffd23f" stroke="#7a5200" stroke-width="2"/></svg>`,
  check: `<svg viewBox="0 0 64 64"><path d="M6 34 L24 52 L58 10" fill="none" stroke="#1d6b12" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 34 L24 52 L58 10" fill="none" stroke="#7dff3a" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
}

// Tank modules (hit-location damage, damage.js MODULES order): small status icons.
const MOD_ICON = {
  engine: `<svg viewBox="0 0 24 24"><path d="M3 9h3V7h3V5h6v2h2l2 3h2v6h-2l-2 3H9l-3-3H3z" fill="currentColor"/><circle cx="12" cy="12.5" r="2.6" fill="#1b1d24"/></svg>`,
  track: `<svg viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="10" rx="5" fill="none" stroke="currentColor" stroke-width="2.6"/><circle cx="7.5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="16.5" cy="12" r="2" fill="currentColor"/></svg>`,
  turret: `<svg viewBox="0 0 24 24"><path d="M4 17c0-5 3.5-8 8-8s8 3 8 8z" fill="currentColor"/><rect x="12" y="10" width="10" height="2.6" rx="1.2" fill="currentColor"/><rect x="3" y="17" width="18" height="3" rx="1.4" fill="currentColor"/></svg>`,
  gun: `<svg viewBox="0 0 24 24"><rect x="2" y="9" width="8" height="7" rx="1.5" fill="currentColor"/><rect x="9" y="11" width="13" height="3" rx="1.4" fill="currentColor"/><rect x="19" y="10" width="3" height="5" rx="1" fill="currentColor"/></svg>`,
  ammo: `<svg viewBox="0 0 24 24"><path d="M9 21V9c0-3 1.3-5.5 3-7 1.7 1.5 3 4 3 7v12z" fill="currentColor"/><rect x="8" y="17" width="8" height="2.2" fill="#1b1d24"/></svg>`,
}
const MODULE_UI = [
  ['engine', 'ENGINE', MOD_ICON.engine],
  ['trackL', 'L TRACK', MOD_ICON.track],
  ['trackR', 'R TRACK', MOD_ICON.track],
  ['turret', 'TURRET', MOD_ICON.turret],
  ['gun', 'GUN', MOD_ICON.gun],
  ['ammo', 'AMMO', MOD_ICON.ammo],
]
// Labels over a damage number: where the round landed.
const HIT_TAG = { ricochet: 'RICOCHET', armor: 'ARMOR', engine: 'ENGINE', ammo: 'AMMO RACK', track: 'TRACK', turret: 'TURRET', gun: 'GUN' }

// The drill commander: a blocky soldier with a beret and a moustache, pointing.
const COMMANDER = `<svg viewBox="0 0 120 160">
  <rect x="36" y="118" width="20" height="40" fill="#2c3a2c"/><rect x="60" y="118" width="20" height="40" fill="#2c3a2c"/>
  <rect x="34" y="150" width="22" height="9" rx="2" fill="#1a1a1a"/><rect x="60" y="150" width="22" height="9" rx="2" fill="#1a1a1a"/>
  <rect x="30" y="66" width="56" height="56" rx="4" fill="#4d6a46"/>
  <rect x="55" y="66" width="6" height="56" fill="#3f5939"/>
  <rect x="36" y="76" width="14" height="9" rx="2" fill="#3f5939"/><rect x="66" y="76" width="14" height="9" rx="2" fill="#3f5939"/>
  <circle cx="58" cy="92" r="2.2" fill="#d9c25a"/><circle cx="58" cy="104" r="2.2" fill="#d9c25a"/>
  <rect x="30" y="112" width="56" height="6" fill="#2b2b2b"/><rect x="54" y="111" width="9" height="8" fill="#c9a640"/>
  <rect x="12" y="68" width="18" height="46" rx="4" fill="#4d6a46"/><rect x="12" y="110" width="18" height="10" rx="3" fill="#e9c39a"/>
  <g transform="rotate(-62 94 72)"><rect x="86" y="68" width="18" height="44" rx="4" fill="#4d6a46"/><rect x="86" y="108" width="18" height="12" rx="3" fill="#e9c39a"/></g>
  <rect x="38" y="18" width="40" height="46" rx="8" fill="#e9c39a"/>
  <path d="M33 26 Q58 4 84 20 L84 28 L36 30 Z" fill="#2f5a31"/>
  <rect x="34" y="26" width="48" height="6" rx="3" fill="#24461f"/>
  <circle cx="74" cy="22" r="4" fill="#d9c25a"/>
  <rect x="46" y="38" width="6" height="7" rx="1" fill="#1b1b1b"/><rect x="64" y="38" width="6" height="7" rx="1" fill="#1b1b1b"/>
  <rect x="44" y="33" width="10" height="3" rx="1" fill="#3a2a1a"/><rect x="62" y="33" width="10" height="3" rx="1" fill="#3a2a1a"/>
  <path d="M44 51 Q58 45 72 51 L72 55 Q58 50 44 55 Z" fill="#3a2a1a"/>
  <rect x="53" y="56" width="10" height="2" rx="1" fill="#9b5a46"/>
</svg>`

// The commander saluting (first-duel send-off): right arm up to the beret.
const COMMANDER_SALUTE = COMMANDER.replace(
  '<g transform="rotate(-62 94 72)"><rect x="86" y="68" width="18" height="44" rx="4" fill="#4d6a46"/><rect x="86" y="108" width="18" height="12" rx="3" fill="#e9c39a"/></g>',
  '<g transform="rotate(-150 94 72)"><rect x="86" y="68" width="18" height="30" rx="4" fill="#4d6a46"/></g><g transform="rotate(-80 84 46)"><rect x="70" y="40" width="16" height="30" rx="4" fill="#4d6a46"/><rect x="70" y="30" width="16" height="12" rx="3" fill="#e9c39a"/></g>',
)

// Scoreboard icons: the enemy is a cartoon tank with eyes; the player falls back to a
// helmeted face when the platform gives no profile picture.
const FOE_TANK = `<svg viewBox="0 0 64 64"><rect x="8" y="34" width="48" height="16" rx="8" fill="#2f6a33"/><circle cx="17" cy="42" r="5" fill="#ffe15a"/><circle cx="32" cy="42" r="5" fill="#ffe15a"/><circle cx="47" cy="42" r="5" fill="#ffe15a"/><path d="M12 34 Q14 22 32 21 Q50 22 52 34 Z" fill="#6fcf5a"/><rect x="38" y="20" width="20" height="5" rx="2.5" fill="#6fcf5a" transform="rotate(-18 38 22)"/><circle cx="26" cy="28" r="3.2" fill="#1d2a1d"/><circle cx="36" cy="28" r="3.2" fill="#1d2a1d"/><circle cx="27" cy="27" r="1.1" fill="#fff"/><circle cx="37" cy="27" r="1.1" fill="#fff"/><path d="M27 32 Q31 35 35 32" stroke="#1d2a1d" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>`
const YOU_FACE = `<svg viewBox="0 0 64 64"><rect x="16" y="18" width="32" height="34" rx="7" fill="#e9c39a"/><path d="M12 26 Q32 4 52 26 L52 30 L12 30 Z" fill="#3e6b3a"/><rect x="12" y="27" width="40" height="5" rx="2.5" fill="#2c4f29"/><rect x="21" y="34" width="9" height="7" rx="2" fill="#1b1b1b"/><rect x="34" y="34" width="9" height="7" rx="2" fill="#1b1b1b"/><path d="M26 46 Q32 50 38 46" stroke="#7a3d2a" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>`

function el(tag, cls, html = '') {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html) e.innerHTML = html
  return e
}

export function keycap(text, extra = '') {
  return `<span class="key ${extra}">${text}</span>`
}

// 1234 -> "1,234"; 150000 -> "150K"; 2500000 -> "2.5M".
export function formatCoins(n) {
  n = Math.round(n)
  if (n < 100000) return n.toLocaleString('en-US')
  const units = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ]
  for (const [v, s] of units) if (n >= v) return `${+(n / v).toFixed(n >= v * 100 ? 0 : 1)}${s}`
  return String(n)
}

export function createHud({ onSlot, onJump, onDash, onSkip, onContinue, onAd } = {}) {
  const root = el('div', 'hud')

  // Centre.
  const cross = el('div', 'crosshair', '<i></i><i></i><i></i><i></i><b></b><b></b><s class="up"></s><s class="right"></s><s class="down"></s><s class="left"></s>')
  const reticle = el('div', 'gun-reticle')
  const hitmarker = el('div', 'hitmarker')
  const vignette = el('div', 'vignette')
  const boostVignette = el('div', 'vignette boost')
  const floaters = el('div', 'floaters')
  const labels = el('div', 'labels')
  const msg = el('div', 'msg outlined', '<div class="big"></div><div class="small"></div>')

  // Bottom left.
  const bl = el('div', 'bl')
  const abilities = el('div', 'abilities')
  const mkAbility = (key, icon, fn) => {
    const a = el('div', 'ability tap', `${icon}${keycap(key, 'small')}<span class="cd outlined"></span>`)
    a.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      fn?.()
    })
    abilities.appendChild(a)
    return { el: a, cd: a.querySelector('.cd'), last: -1 }
  }
  const jumpA = mkAbility('SPACE', ICON.jump, onJump)
  const dashA = mkAbility('Q', ICON.dash, onDash)
  const health = el('div', 'health', '<div class="lag"></div><div class="fill"></div><span class="num outlined">100</span>')
  // Damaged modules, shown just above the health bar (only the ones that are hurt).
  const modules = el('div', 'modules')
  const modEls = {}
  for (const [id, label, icon] of MODULE_UI) {
    const m = el('div', 'mod outlined', `${icon}<span>${label}</span>`)
    modules.appendChild(m)
    modEls[id] = m
  }
  bl.append(abilities, modules, health)

  // Bottom centre.
  const bc = el('div', 'bc')
  // Context hints: what the mouse does with the selected weapon.
  const hints = el('div', 'hints outlined', `<span class="hint">${ICON.mouseL}Fire</span><span class="hint">${ICON.mouseR}Zoom</span><span class="hint">${keycap('ESC')}Cursor</span>`)
  const hintsLob = el('div', 'hints lob outlined', `<span class="hint">${ICON.mouseL}Use Napalm</span>`)
  hintsLob.style.display = 'none'
  const hotbar = el('div', 'hotbar')
  const mkSlot = (n, name, icon) => {
    const wrap = el('div', 'slotwrap tap', `${keycap(String(n))}`)
    const s = el('div', 'slot', `<div class="reload"></div>${icon}<span class="ammo outlined"></span><span class="label outlined">${name}</span>`)
    wrap.appendChild(s)
    wrap.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onSlot?.(n)
    })
    hotbar.appendChild(wrap)
    return { el: s, reload: s.querySelector('.reload'), ammo: s.querySelector('.ammo'), label: s.querySelector('.label'), name, cache: {} }
  }
  // One slot per weapon slot (config SLOTS: its name and icon follow the tank's loadout),
  // then the Speed boost.
  const slots = [...SLOTS.map((id, i) => mkSlot(i + 1, '', ICON.cannon)), mkSlot(SLOTS.length + 1, 'Speed', ICON.speed), mkSlot('R', 'Support', ICON.attackDrone)]
  const supSlot = slots[SLOTS.length + 1] // shown only with a support item equipped
  bc.append(hints, hintsLob, hotbar)

  // Top.
  const tutor = el(
    'div',
    'tutor hidden',
    `<div class="portrait"><span class="pose-point">${COMMANDER}</span><span class="pose-salute">${COMMANDER_SALUTE}</span></div><div class="title outlined"></div><div class="line outlined"></div><div class="bar"><i></i></div><div class="check">${ICON.check}</div><button class="skip tap" type="button">Skip tutorial</button>`,
  )
  tutor.querySelector('.skip').addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    onSkip?.()
  })
  const score = el(
    'div',
    'score',
    `<div class="row"><div class="coins pill">${ICON.coin}<span class="outlined">0</span></div><div class="wins pill">${ICON.trophy}<span class="outlined">0</span></div></div><div class="row"><div class="round outlined"></div><div class="power outlined">${ICON.bolt}<span>0</span></div></div>`,
  )
  const coinsPill = score.querySelector('.coins')
  // Results screen: a full-screen card that waits for the player (Continue / Enter).
  const results = el(
    'div',
    'results hidden',
    `<div class="card"><div class="title outlined"></div><div class="sub outlined"></div><div class="stars"></div><div class="rows"></div><div class="total"><span class="outlined">Total</span><span class="amt outlined">${ICON.coin}<b>0</b></span></div><div class="extra outlined"></div><button class="adbtn tap hidden" type="button"></button><div class="btns"><button class="hubbtn tap" type="button">Hub</button><button class="go tap" type="button"></button></div></div>`,
  )
  const board = el(
    'div',
    'board hidden',
    `<div class="side you"><div class="pfp">${YOU_FACE}</div><span class="pts outlined">0</span></div><div class="clock outlined">3:00</div><div class="side foe"><span class="pts outlined">0</span><div class="pfp">${FOE_TANK}</div></div>`,
  )
  const fps = el('div', 'fps')

  root.append(vignette, boostVignette, labels, floaters, cross, reticle, hitmarker, msg, bl, bc, board, tutor, score, results, fps)

  // --- Coins counter: eases toward the saved amount, so gains visibly count up ---------
  let coinsTarget = null
  let coinsShown = 0
  function bumpCoins() {
    coinsPill.classList.remove('bump')
    void coinsPill.offsetWidth
    coinsPill.classList.add('bump')
  }

  // --- Results screen -----------------------------------------------------------------
  let resultsArmed = false
  let countRaf = 0
  // action: 'next' (the next duel / a retry) or 'hub'.
  function continueResults(action, viaPointer) {
    if (!resultsArmed) return
    resultsArmed = false
    onContinue?.(action, viaPointer)
  }
  for (const [sel, action] of [
    ['.go', 'next'],
    ['.hubbtn', 'hub'],
  ]) {
    results.querySelector(sel).addEventListener('pointerdown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      continueResults(action, e.pointerType === 'mouse')
    })
  }
  // Optional rewarded ad (Boxity plays it): the duel's coins again. r.ad = { coins }.
  const adBtn = results.querySelector('.adbtn')
  let adBusy = false
  adBtn.addEventListener('pointerdown', async (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (adBusy || !adBtn.dataset.coins) return
    adBusy = true
    adBtn.disabled = true
    const coins = Number(adBtn.dataset.coins)
    const ok = await onAd?.(coins)
    adBusy = false
    if (ok) {
      adBtn.dataset.coins = ''
      adBtn.innerHTML = `${ICON.coin}+${formatCoins(coins)} bonus!`
      bumpCoins()
    } else {
      adBtn.disabled = false
      adBtn.innerHTML = 'No video right now, try again later'
      setTimeout(() => adBtn.dataset.coins && (adBtn.innerHTML = `▶ Watch an ad: ${ICON.coin}+${formatCoins(coins)}`), 2200)
    }
  })
  // Taps on the backdrop must not reach the game (no stray shots or camera drags).
  results.addEventListener('pointerdown', (e) => e.stopPropagation())
  window.addEventListener('keydown', (e) => {
    if (e.repeat || results.classList.contains('hidden')) return
    if (e.code === 'Enter' || e.code === 'NumpadEnter') continueResults('next', false)
  })
  document.body.appendChild(root)

  const cache = {}
  const set = (key, value, fn) => {
    if (cache[key] === value) return
    cache[key] = value
    fn(value)
  }

  let msgTimer = 0
  let vignetteLevel = 0
  let lastHp = 100

  const labelEls = new Map()

  let reserved = []
  // Bot Hunt strip (game.js setHunt): stage, wave, enemies left, the par clock, the revive.
  const huntEl = el('div', 'huntboard hidden', `<span class="stg outlined"></span><span class="wv outlined"></span><span class="left outlined"></span><span class="clk outlined"></span><span class="rev" title="Revive">♥</span>`)
  root.appendChild(huntEl)
  // Free-for-All strip (ffa.js setFfa): tanks in the arena, your rank by kills, your kills and streak,
  // the leader; and the spawn-shield note.
  const ffaEl = el('div', 'huntboard ffaboard hidden', `<span class="stg outlined">FREE-FOR-ALL</span><span class="left outlined"></span><span class="wv outlined"></span><span class="kl outlined"></span><span class="lead outlined"></span>`)
  root.appendChild(ffaEl)
  const safeNote = el('div', 'safenote hidden outlined', 'SPAWN SHIELD')
  root.appendChild(safeNote)
  // Boss health bar (game.js bossBar): under the scoreboard.
  const bossEl = el('div', 'bossbar hidden', `<div class="bname outlined"></div><div class="track"><div class="fill"></div><div class="shield"></div></div>`)
  root.appendChild(bossEl)
  // The highest top a centred box (bw x bh) can have without covering Boxity's reserved areas.
  function topFor(bw, bh) {
    const left = (window.innerWidth - bw) / 2
    let top = 8
    for (const a of reserved) {
      const overlapX = a.left < left + bw && a.left + a.width > left
      const overlapY = a.top < top + bh && a.top + a.height > top
      if (overlapX && overlapY) top = Math.max(top, a.top + a.height + 6)
    }
    return top
  }
  function placeBoard() {
    const bw = board.offsetWidth || 420
    const bh = board.offsetHeight || 70
    const top = topFor(bw, bh)
    board.style.top = `${top}px`
    huntEl.style.top = `${top}px`
    // The Free-for-All strip is narrower: it often fits beside the reserved areas.
    ffaEl.style.top = `${topFor(ffaEl.offsetWidth || 360, ffaEl.offsetHeight || 44)}px`
    bossEl.style.top = `${top + (huntEl.classList.contains('hidden') ? bh : huntEl.offsetHeight) + 8}px`
    return board.classList.contains('hidden') ? 0 : top + bh + (bossEl.classList.contains('hidden') ? 0 : bossEl.offsetHeight + 8)
  }
  function placeTutor() {
    const W = window.innerWidth
    const H = window.innerHeight
    const touch = document.body.classList.contains('touch-ui')
    const want = Math.min(W * 0.94, 760)
    const portraitPad = W > 640 ? 50 : 0 // the commander hangs off the banner's left edge
    const boardBottom = placeBoard()
    let top = Math.max(touch ? 12 : Math.min(128, Math.max(56, H * 0.12)), boardBottom + 10)
    const h = tutor.offsetHeight || 100
    const band = reserved.filter((a) => a.top < top + h && a.top + a.height > top)
    let left = (W - want) / 2
    let width = want
    const right = band.reduce((m, a) => Math.max(m, a.left + a.width), 0)
    if (right > left - portraitPad) {
      const avail = W - right - portraitPad - 12
      if (avail >= 420) {
        width = Math.min(want, avail)
        left = right + portraitPad + (avail - width) / 2
      } else {
        top = reserved.reduce((m, a) => Math.max(m, a.top + a.height), top) + 8
      }
    }
    tutor.style.left = `${left}px`
    tutor.style.width = `${width}px`
    tutor.style.top = `${top}px`
    // The score pill (top-right) steps below the banner (and its Skip button) while it shows.
    const showing = !tutor.classList.contains('hidden')
    const sw = score.offsetWidth || 120
    score.style.top = showing && left + width > W - sw - 24 ? `${top + h + 56}px` : ''
  }
  window.addEventListener('resize', placeTutor)

  // Touch: the health bar moves from the bottom-left (where the joystick lives) to above the hotbar.
  let healthInBar = false
  function placeHealth() {
    const touch = document.body.classList.contains('touch-ui')
    if (touch === healthInBar) return
    healthInBar = touch
    if (touch) bc.insertBefore(health, hotbar)
    else bl.appendChild(health)
    health.parentNode.insertBefore(modules, health)
    placeTutor()
  }

  return {
    root,
    // Everything that follows the player's tank, each frame.
    update(dt, tank, opts = {}) {
      placeHealth()
      if (coinsTarget !== null && coinsShown !== coinsTarget) {
        const d = coinsTarget - coinsShown
        coinsShown = Math.abs(d) < 0.5 ? coinsTarget : coinsShown + d * Math.min(1, dt * 5)
        set('coins', formatCoins(coinsShown), (v) => (coinsPill.querySelector('span').textContent = v))
      }
      const hp = Math.ceil(tank.hp)
      const frac = Math.max(0, tank.hp / tank.maxHp)
      set('hp', hp, (v) => {
        health.querySelector('.num').textContent = String(v)
        health.querySelector('.fill').style.width = `calc(${frac * 100}% - ${6 * frac}px)`
        health.querySelector('.lag').style.width = `calc(${frac * 100}% - ${6 * frac}px)`
        health.classList.toggle('mid', frac <= 0.5 && frac > 0.25)
        health.classList.toggle('low', frac <= 0.25)
      })
      // Module states: hidden while healthy, amber when hurt, red when wrecked; a pulse on each hit.
      const st = tank.dmg?.status()
      if (st) {
        for (const [id] of MODULE_UI) {
          const w = st.wear[id]
          const level = w < 0.02 ? 0 : w < 0.5 ? 1 : 2
          const fire = id === 'engine' && st.fire
          set(`mod-${id}`, `${level}${fire ? 'f' : ''}${st.hitT[id] < 0.1 ? 'h' : ''}`, () => {
            const e = modEls[id]
            e.classList.toggle('show', level > 0)
            e.classList.toggle('crit', level === 2)
            e.classList.toggle('fire', fire)
            if (st.hitT[id] < 0.1) {
              e.classList.remove('hit')
              void e.offsetWidth
              e.classList.add('hit')
            }
          })
        }
      }
      if (hp < lastHp) vignetteLevel = Math.min(1, vignetteLevel + (lastHp - hp) / 30)
      lastHp = hp
      vignetteLevel = Math.max(0, vignetteLevel - dt * 1.5)
      vignette.style.opacity = String(Math.max(vignetteLevel, frac < 0.25 && tank.alive ? 0.35 + Math.sin(performance.now() * 0.006) * 0.12 : 0))
      boostVignette.style.opacity = tank.boostT > 0 ? '1' : '0'

      // Abilities.
      for (const [a, cd] of [
        [jumpA, tank.jumpCd],
        [dashA, tank.dashCd],
      ]) {
        const txt = cd > 0 ? cd.toFixed(1) : ''
        set(a === jumpA ? 'jcd' : 'dcd', txt, (v) => {
          a.cd.textContent = v
          const cooling = v !== ''
          if (!cooling && a.el.classList.contains('cooling')) {
            a.el.classList.remove('ready-pulse')
            void a.el.offsetWidth
            a.el.classList.add('ready-pulse')
          }
          a.el.classList.toggle('cooling', cooling)
        })
      }

      // Weapon slots.
      const W = opts.weapons
      for (let i = 0; i < SLOTS.length; i++) {
        const key = tank.loadout[SLOTS[i]]
        const s = slots[i]
        set(`ic${i}`, W[key].icon, (v) => (s.el.querySelector('svg').outerHTML = ICON[v] ?? ICON.cannon))
        s.name = W[key].name
        const loaded = tank.ammo[key]
        const reloading = loaded === 0
        const p = reloading ? tank.reloadT[key] / W[key].reload : 0
        set(`sel${i}`, tank.weapon === key, (v) => s.el.classList.toggle('selected', v))
        set(`am${i}`, `${loaded}:${W[key].magazine}`, (v) => {
          s.ammo.textContent = v
          s.ammo.classList.toggle('empty', reloading)
        })
        set(`rl${i}`, reloading ? Math.round((1 - p) * 100) : 0, (v) => (s.reload.style.height = `${v}%`))
        set(`lb${i}`, reloading ? 'Reloading' : s.name, (v) => {
          s.label.textContent = v
          s.label.classList.toggle('long', v.length > 7)
        })
      }
      const sp = slots[SLOTS.length]
      const boosting = tank.boostT > 0
      set('bst', boosting ? 'on' : tank.boostCd > 0 ? Math.ceil(tank.boostCd) : 'ready', (v) => {
        sp.el.classList.toggle('active-boost', v === 'on')
        sp.el.classList.toggle('cooling', typeof v === 'number')
        sp.ammo.textContent = typeof v === 'number' ? `${v}s` : ''
      })
      set('bstfill', boosting ? 0 : tank.boostCd > 0 ? Math.round((tank.boostCd / opts.boostCooldown) * 100) : 0, (v) => (sp.reload.style.height = `${v}%`))

      // Support slot (R): its item's icon, "Active" while its active part runs, then the cooldown.
      const sid = tank.loadout?.support
      set('supOn', !!sid, (v) => (supSlot.el.parentElement.style.display = v ? '' : 'none'))
      if (sid) {
        const ss = W[sid]
        set('supIc', ss.icon, (v) => (supSlot.el.querySelector('svg').outerHTML = ICON[v] ?? ICON.attackDrone))
        const state = tank.supportT > 0 ? 'on' : tank.supportCd > 0 ? Math.ceil(tank.supportCd) : 'ready'
        set('supSt', state, (v) => {
          supSlot.el.classList.toggle('active-boost', v === 'on')
          supSlot.el.classList.toggle('cooling', typeof v === 'number')
          supSlot.ammo.textContent = typeof v === 'number' ? `${v}s` : ''
          supSlot.label.textContent = v === 'on' ? 'Active' : ss.name
          supSlot.label.classList.toggle('long', supSlot.label.textContent.length > 7)
        })
        set('supFill', tank.supportT > 0 ? 0 : Math.round((tank.supportCd / ss.cooldown) * 100), (v) => (supSlot.reload.style.height = `${v}%`))
      }

      cross.classList.toggle('reloading', tank.ammo[tank.weapon] === 0)
      const lob = W[tank.weapon]?.kind === 'lob'
      set('lobName', W[tank.weapon]?.name, (v) => (hintsLob.innerHTML = `<span class="hint">${ICON.mouseL}Use ${v}</span>`))
      set('lob', lob, (v) => {
        cross.classList.toggle('lob', v)
        hints.style.display = v ? 'none' : ''
        hintsLob.style.display = v ? '' : 'none'
      })
      cross.classList.toggle('zoomed', !!opts.zoomed)

      // Gun reticle: where the barrel actually points, projected.
      if (opts.reticle) {
        reticle.classList.remove('off')
        reticle.style.left = `${opts.reticle.x}px`
        reticle.style.top = `${opts.reticle.y}px`
      } else reticle.classList.add('off')

      if (msgTimer > 0) {
        msgTimer -= dt
        if (msgTimer <= 0) msg.classList.remove('show')
      }
    },

    // The duel scoreboard: { you, foe, time (s), pfp (url|''), show }
    setBoard(b) {
      set('bShow', !!b.show, (v) => {
        board.classList.toggle('hidden', !v)
        placeTutor()
      })
      if (!b.show) return
      set('bYou', b.you, (v) => {
        const e = board.querySelector('.you .pts')
        e.textContent = String(v)
        e.classList.remove('bump')
        void e.offsetWidth
        e.classList.add('bump')
      })
      set('bFoe', b.foe, (v) => {
        const e = board.querySelector('.foe .pts')
        e.textContent = String(v)
        e.classList.remove('bump')
        void e.offsetWidth
        e.classList.add('bump')
      })
      const t = Math.max(0, Math.ceil(b.time))
      set('bTime', t, (v) => {
        const c = board.querySelector('.clock')
        c.textContent = `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`
        c.classList.toggle('low', v <= 30)
      })
      set('bPfp', b.pfp || '', (v) => {
        if (!v) return
        const img = new Image()
        img.alt = ''
        img.onload = () => {
          const holder = board.querySelector('.you .pfp')
          holder.innerHTML = ''
          holder.appendChild(img)
        }
        img.src = v
      })
    },

    // { wins, coins, power, label } (top right).
    setScore({ wins, coins, power, label }) {
      set('wins', wins, (v) => (score.querySelector('.wins span').textContent = String(v)))
      // The first value and spending show at once; gains count up in update().
      if (coinsTarget === null || coins < coinsTarget) {
        coinsShown = coins
        set('coins', formatCoins(coins), (v) => (coinsPill.querySelector('span').textContent = v))
      }
      coinsTarget = coins
      set('power', power, (v) => (score.querySelector('.power span').textContent = `Power ${v}`))
      set('round', label, (v) => {
        const r = score.querySelector('.round')
        r.textContent = v
        r.style.display = v ? '' : 'none'
      })
    },

    // 'hub': driving round the Hub (no hotbar, crosshair, health or scoreboard); 'battle'.
    setMode(mode) {
      root.classList.toggle('hub', mode === 'hub')
    },

    // "+N" coins popping at a screen point ({x, y} CSS px; null = under the counter) and
    // flying into the coins counter, which bumps when they land.
    coinGain(amount, screen) {
      if (!(amount > 0)) return
      const target = coinsPill.getBoundingClientRect()
      const tx = target.left + target.width * 0.3
      const ty = target.top + target.height / 2
      const x = screen?.x ?? tx - 40
      const y = screen?.y ?? ty + 56
      const c = el('div', 'coin-pop outlined', `${ICON.coin}+${formatCoins(amount)}`)
      c.style.left = `${x}px`
      c.style.top = `${y}px`
      floaters.appendChild(c)
      const dx = tx - x
      const dy = ty - y
      const anim = c.animate(
        [
          { transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0 },
          { transform: 'translate(-50%, -90%) scale(1.15)', opacity: 1, offset: 0.18 },
          { transform: 'translate(-50%, -90%) scale(1)', opacity: 1, offset: 0.5 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.55)`, opacity: 0.85 },
        ],
        { duration: 1150, easing: 'cubic-bezier(0.5, 0, 0.75, 0)' },
      )
      anim.onfinish = () => {
        c.remove()
        bumpCoins()
      }
    },

    // Show the duel's results, or hide them (null).
    // { won, level, rows: [{ label, count|null, coins }], total, winsGained, next }
    results(r) {
      cancelAnimationFrame(countRaf)
      if (!r) {
        results.classList.add('hidden')
        resultsArmed = false
        return
      }
      document.exitPointerLock?.() // the player needs the cursor for the button
      const card = results.querySelector('.card')
      card.classList.toggle('lost', !r.won)
      results.querySelector('.title').textContent = r.title ?? (r.won ? 'DUEL WON!' : 'DUEL LOST')
      results.querySelector('.sub').textContent = r.sub ?? `Duel ${r.level}`
      // Bot Hunt: three stars, each with what earned it.
      const st = results.querySelector('.stars')
      st.innerHTML = r.stars ? r.stars.got.map((g, i) => `<div class="star${g ? ' on' : ''}" style="--i:${i}"><b>★</b><span>${r.stars.labels[i]}</span></div>`).join('') : ''
      st.style.display = r.stars ? '' : 'none'
      results.querySelector('.rows').innerHTML = r.rows
        .map(
          (row, i) =>
            `<div class="row" style="--i:${i}"><span class="label">${row.label}</span><span class="count">${row.count === null ? '' : `×${row.count}`}</span><span class="amt">${ICON.coin}+${formatCoins(row.coins)}</span></div>`,
        )
        .join('')
      results.querySelector('.extra').innerHTML = r.winsGained ? `${ICON.trophy}+${r.winsGained} Win` : (r.extra ?? 'Upgrade your tank and try again!')
      adBtn.disabled = false
      adBtn.classList.toggle('hidden', !r.ad)
      adBtn.dataset.coins = r.ad ? String(r.ad.coins) : ''
      if (r.ad) adBtn.innerHTML = `▶ Watch an ad: ${ICON.coin}+${formatCoins(r.ad.coins)}`
      results.querySelector('.go').textContent = r.go ?? (r.won ? `Next: ${r.next}` : `Retry ${r.next}`)
      const totalEl = results.querySelector('.total b')
      totalEl.textContent = '0'
      results.classList.remove('hidden')
      card.classList.remove('in')
      void card.offsetWidth
      card.classList.add('in')
      // The total counts up once the rows are in.
      const start = performance.now() + 150 * r.rows.length + 250
      const tick = (now) => {
        const k = Math.min(1, Math.max(0, (now - start) / 900))
        totalEl.textContent = formatCoins(r.total * (1 - (1 - k) ** 3))
        if (k < 1) countRaf = requestAnimationFrame(tick)
        else bumpCoins()
      }
      countRaf = requestAnimationFrame(tick)
      resultsArmed = false
      setTimeout(() => (resultsArmed = !results.classList.contains('hidden')), 700) // no accidental instant skip
    },

    // { title, line (html), progress 0..1, done }
    tutorial(step) {
      if (!step) {
        if (!tutor.classList.contains('hidden')) {
          tutor.classList.add('hidden')
          placeTutor()
        }
        cache.tTitle = cache.tLine = null
        return
      }
      let place = false
      if (tutor.classList.contains('hidden')) {
        tutor.classList.remove('hidden')
        place = true
      }
      set('tTitle', step.title, (v) => (tutor.querySelector('.title').textContent = v))
      set('tLine', step.line, (v) => {
        tutor.querySelector('.line').innerHTML = v
        place = true
      })
      if (place) placeTutor() // after the text is in, so its height is measured right
      set('tProg', Math.round(step.progress * 100), (v) => (tutor.querySelector('.bar i').style.width = `${v}%`))
      set('tDone', !!step.done, (v) => tutor.querySelector('.check').classList.toggle('on', v))
      set('tSkip', !!step.skippable, (v) => (tutor.querySelector('.skip').style.display = v ? '' : 'none'))
      set('tNoBar', !!step.noBar, (v) => tutor.classList.toggle('nobar', v))
      set('tSalute', !!step.salute, (v) => tutor.classList.toggle('salute', v))
    },

    // Move the centre banner (e.g. beside an open shop panel); null puts it back.
    messageAt(pos) {
      msg.style.left = pos ? pos[0] : ''
      msg.style.top = pos ? pos[1] : ''
    },

    message(big, small = '', seconds = 2, color = '#fff') {
      const b = msg.querySelector('.big')
      b.textContent = big
      b.style.color = color
      msg.querySelector('.small').textContent = small
      msg.classList.remove('pop')
      void msg.offsetWidth
      msg.classList.add('show', 'pop')
      msgTimer = seconds
    },

    hitMarker(kill) {
      hitmarker.classList.remove('show', 'kill')
      void hitmarker.offsetWidth
      hitmarker.classList.add('show')
      if (kill) hitmarker.classList.add('kill')
    },

    // screen: {x, y} in CSS px; tag: where it hit (HIT_TAG key), shown above the number.
    damageNumber(screen, amount, big, tag = null) {
      if (!screen) return
      const label = HIT_TAG[tag]
      const d = el('div', `dmg outlined${big ? ' big' : ''}${tag ? ` tag-${tag}` : ''}`, `${label ? `<small>${label}</small>` : ''}${Math.round(amount)}`)
      d.style.left = `${screen.x + (Math.random() - 0.5) * 30}px`
      d.style.top = `${screen.y}px`
      floaters.appendChild(d)
      setTimeout(() => d.remove(), 950)
    },

    // items: [{ id, name, power?, hp, max, screen: {x, y} | null, lock?: 'locking' | 'locked' }]
    labels(items) {
      const seen = new Set()
      for (const it of items) {
        seen.add(it.id)
        let e = labelEls.get(it.id)
        if (e) {
          e.classList.toggle('locking', it.lock === 'locking')
          e.classList.toggle('locked', it.lock === 'locked')
        }
        if (!e) {
          e = el('div', 'enemy-tag outlined', `<span class="nm"></span><span class="pw">${ICON.bolt}<b></b></span><div class="hp"><i></i></div>`)
          labels.appendChild(e)
          labelEls.set(it.id, e)
        }
        if (!it.screen) {
          e.style.display = 'none'
          continue
        }
        e.style.display = ''
        e.style.left = `${it.screen.x}px`
        e.style.top = `${it.screen.y}px`
        if (e.dataset.name !== it.name) {
          e.firstChild.textContent = e.dataset.name = it.name
          e.classList.toggle('boss', !!it.boss)
        }
        const pw = it.power ? formatCoins(it.power) : ''
        if (e.dataset.pw !== pw) {
          e.dataset.pw = pw
          e.querySelector('.pw b').textContent = pw
          e.querySelector('.pw').style.display = pw ? '' : 'none'
        }
        e.querySelector('i').style.width = `${Math.max(0, (it.hp / it.max) * 100)}%`
      }
      for (const [id, e] of labelEls) {
        if (!seen.has(id)) {
          e.remove()
          labelEls.delete(id)
        }
      }
    },

    // Bot Hunt: { stage, wave, waves, left, time, par, revive, boss, breakT } | null
    setHunt(h) {
      set('hOn', !!h, (v) => {
        huntEl.classList.toggle('hidden', !v)
        placeTutor()
      })
      if (!h) return
      set('hStg', h.stage, (v) => (huntEl.querySelector('.stg').textContent = `STAGE ${v}`))
      set('hWv', h.breakT > 0 ? `NEXT WAVE ${Math.ceil(h.breakT)}` : `WAVE ${h.wave}/${h.waves}`, (v) => (huntEl.querySelector('.wv').textContent = v))
      set('hLeft', h.left, (v) => (huntEl.querySelector('.left').textContent = `☠ ${v}`))
      const t = Math.floor(h.time)
      set('hClk', `${t}|${t > h.par}`, () => {
        const c = huntEl.querySelector('.clk')
        c.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
        c.classList.toggle('over', t > h.par)
      })
      set('hRev', h.revive, (v) => huntEl.querySelector('.rev').classList.toggle('used', !v))
    },

    // Free-for-All: { players, rank, kills, streak, leader: { name, kills } | null, safe } | null
    setFfa(f) {
      set('fOn', !!f, (v) => {
        ffaEl.classList.toggle('hidden', !v)
        placeTutor()
      })
      set('fSafe', !!f?.safe, (v) => safeNote.classList.toggle('hidden', !v))
      if (!f) return
      const text = (cls, s) => {
        ffaEl.querySelector(cls).textContent = s
        placeBoard() // its width follows the text
      }
      set('fPlayers', f.players, (v) => text('.left', `${v} tank${v === 1 ? '' : 's'}`))
      set('fRank', f.rank, (v) => text('.wv', `#${v}`))
      set('fKills', `${f.kills}|${f.streak}`, () => text('.kl', f.streak >= 2 ? `☠ ${f.kills} · 🔥${f.streak}` : `☠ ${f.kills}`))
      set('fLead', f.leader ? `${f.leader.name}|${f.leader.kills}` : '', (v) => {
        const lead = ffaEl.querySelector('.lead')
        lead.classList.toggle('hidden', !v)
        text('.lead', v ? `👑 ${f.leader.name} ${f.leader.kills}` : '')
      })
    },

    // { name, hp, max, shield, phases: [fractions], raging } | null
    bossBar(b) {
      set('bossOn', b ? b.name : null, (v) => {
        bossEl.classList.toggle('hidden', !v)
        if (!v) return
        bossEl.querySelector('.bname').innerHTML = `<span class="crown">♛</span> ${v.toUpperCase()}`
        const track = bossEl.querySelector('.track')
        track.querySelectorAll('.tick').forEach((t) => t.remove())
        for (const f of b.phases) track.appendChild(el('i', 'tick', '')).style.left = `${f * 100}%`
        placeTutor()
      })
      if (!b) return
      set('bossHp', Math.round((b.hp / b.max) * 1000), (v) => (bossEl.querySelector('.fill').style.width = `${v / 10}%`))
      set('bossSh', Math.round((Math.min(b.shield, b.max) / b.max) * 1000), (v) => (bossEl.querySelector('.shield').style.width = `${v / 10}%`))
      set('bossRage', !!b.raging, (v) => bossEl.classList.toggle('raging', v))
    },

    setFps(text) {
      set('fps', text, (v) => (fps.textContent = v))
    },

    // The platform draws its toolbar + chat feed top-left ([{ left, top, width, height }] in CSS px):
    // the tutorial banner shifts right of them, or drops below them when there is no room.
    setReserved(areas) {
      reserved = areas || []
      placeTutor()
    },
  }
}
