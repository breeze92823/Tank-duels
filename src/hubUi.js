// Hub screens (DOM, above the HUD): the zone prompt ("GARAGE · E Open"), the Launch
// Pad's mode picker, the Test Range panel (DPS meter, Try, Exit) and the full-screen
// fade used between areas. Built once; the
// prompt only touches the DOM when its zone changes.
import './hubUi.css'
import { formatCoins, keycap } from './hud.js'

function el(tag, cls, html = '') {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html) e.innerHTML = html
  return e
}
// pointerdown (not click): reacts at once on touch, and never reaches the game below.
function onTap(e, fn) {
  e.addEventListener('pointerdown', (ev) => {
    ev.preventDefault()
    ev.stopPropagation()
    fn(ev)
  })
}

const MODES = [
  { id: 'duel', name: 'Duel', icon: '⚔️', live: true },
  { id: 'botHunt', name: 'Bot Hunt', icon: '🤖', live: false, blurb: 'Waves of bots and a boss every 5th stage.' },
  { id: 'ffa', name: 'Free-for-All', icon: '💥', live: false, blurb: 'Everyone vs everyone on a big shrinking map.' },
]

export function createHubUi({ onInteract } = {}) {
  const root = el('div', 'hubui')
  document.body.appendChild(root)

  // --- Zone prompt ---------------------------------------------------------------------------
  const prompt = el('div', 'hub-prompt hidden', `<div class="name outlined"></div><button class="act tap" type="button"></button>`)
  root.appendChild(prompt)
  onTap(prompt.querySelector('.act'), (ev) => onInteract?.(ev.pointerType === 'mouse'))
  let promptKey = null

  // --- Mode picker -----------------------------------------------------------------------------
  const picker = el('div', 'hub-modal hidden', `<div class="card"><div class="title outlined">Choose your battle</div><div class="modes"></div><button class="back tap" type="button">Back</button></div>`)
  root.appendChild(picker)
  picker.addEventListener('pointerdown', (e) => e.stopPropagation())
  let pickerHandlers = null
  let pickLevel = 1 // the duel level chosen on the Duel card
  let stepLevel = null
  onTap(picker.querySelector('.back'), () => pickerHandlers?.onClose())
  window.addEventListener('keydown', (e) => {
    if (e.repeat || picker.classList.contains('hidden')) return
    if (e.code === 'Enter' || e.code === 'NumpadEnter') pickerHandlers?.onPick('duel', false, pickLevel)
    else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') stepLevel?.(e.code === 'ArrowLeft' ? -1 : 1)
    else if (e.code === 'Backspace') pickerHandlers?.onClose()
  })

  // --- Test Range panel (top right, under the score) -------------------------------------------
  const rangeEl = el(
    'div',
    'range-panel hidden',
    `<div class="title outlined">Test Range</div><div class="meter"><div><b class="v">0</b><span>DPS</span></div><div><b class="t">0</b><span>Total</span></div><div><b class="h">0</b><span>Targets</span></div></div><button class="trytog tap" type="button">Try upgrades</button><div class="tries"></div><button class="exit tap" type="button"></button>`,
  )
  root.appendChild(rangeEl)
  rangeEl.addEventListener('pointerdown', (e) => e.stopPropagation())
  let rangeHandlers = null
  const rangeCache = {}
  onTap(rangeEl.querySelector('.exit'), (ev) => rangeHandlers?.onExit(ev.pointerType === 'mouse'))
  onTap(rangeEl.querySelector('.trytog'), () => rangeEl.classList.toggle('open'))

  // --- Fade --------------------------------------------------------------------------------------
  const fade = el('div', 'hub-fade')
  root.appendChild(fade)

  return {
    // zone: { name, kind, open, color } | null. touch: show the big tap button wording.
    prompt(zone, touch) {
      const key = zone ? `${zone.id}|${touch}` : null
      if (key === promptKey) return
      promptKey = key
      prompt.classList.toggle('hidden', !zone)
      if (!zone) return
      prompt.style.setProperty('--accent', zone.color)
      prompt.querySelector('.name').textContent = zone.name
      const act = prompt.querySelector('.act')
      const verb = !zone.open ? 'Coming soon' : zone.kind === 'launch' ? 'Choose battle' : zone.id === 'testRange' ? 'Enter range' : 'Open'
      act.innerHTML = zone.open && !touch ? `${keycap('E')}${verb}` : verb
      act.classList.toggle('locked', !zone.open)
    },

    // info: { top, yourPower, levelInfo(L) -> { enemies, enemyPower (team), reward } };
    // handlers: { onPick(id, viaPointer, level), onClose() }. The Duel card has a level
    // stepper (1..top, starts at top; arrow keys too) for replaying easier duels.
    openModes(info, handlers) {
      pickerHandlers = handlers
      const modes = picker.querySelector('.modes')
      modes.innerHTML = ''
      for (const m of MODES) {
        const card = el('div', `mode${m.live ? '' : ' locked'}`)
        if (m.id === 'duel') {
          card.innerHTML = `<div class="icon">${m.icon}</div><div class="stepper"><button class="step tap" type="button" aria-label="Easier">◀</button><div class="name outlined"></div><button class="step tap" type="button" aria-label="Harder">▶</button></div><div class="blurb"></div><div class="power"><span class="you"></span><span class="foe"></span></div><div class="reward"></div><button class="play tap" type="button">Play</button>`
          const show = (L) => {
            pickLevel = Math.max(1, Math.min(info.top, L))
            const d = info.levelInfo(pickLevel)
            const odds = info.yourPower >= d.enemyPower * 1.1 ? 'good' : info.yourPower >= d.enemyPower * 0.9 ? 'even' : 'hard'
            card.querySelector('.name').textContent = `${m.name} ${pickLevel}${pickLevel === info.top ? '' : ' (replay)'}`
            card.querySelector('.blurb').textContent = `${d.enemies === 1 ? '1 enemy tank' : `${d.enemies} enemy tanks`} · first to 3 rounds`
            const pw = card.querySelector('.power')
            pw.className = `power ${odds}`
            pw.querySelector('.you').textContent = `You ⚡${formatCoins(info.yourPower)}`
            pw.querySelector('.foe').textContent = `Enemy ⚡${formatCoins(d.enemyPower)}`
            card.querySelector('.reward').innerHTML = `Win pays <b>${formatCoins(d.reward)}</b> coins + kills`
            const [down, up] = card.querySelectorAll('.step')
            down.disabled = pickLevel <= 1
            up.disabled = pickLevel >= info.top
          }
          stepLevel = (d) => show(pickLevel + d)
          const [down, up] = card.querySelectorAll('.step')
          onTap(down, () => stepLevel(-1))
          onTap(up, () => stepLevel(1))
          show(info.top)
          onTap(card.querySelector('.play'), (ev) => handlers.onPick('duel', ev.pointerType === 'mouse', pickLevel))
        } else {
          card.innerHTML = `<div class="icon">${m.icon}</div><div class="name outlined">${m.name}</div><div class="blurb">${m.blurb}</div><div class="soon">Coming soon</div>`
        }
        modes.appendChild(card)
      }
      picker.classList.remove('hidden')
      picker.querySelector('.card').classList.remove('in')
      void picker.offsetWidth
      picker.querySelector('.card').classList.add('in')
      document.exitPointerLock?.() // the player needs the cursor here
    },
    closeModes() {
      picker.classList.add('hidden')
      pickerHandlers = null
    },
    // The Test Range panel. handlers: { onTry(line), onExit(viaPointer) }; null hides it.
    showRange(handlers, touch) {
      rangeHandlers = handlers
      rangeEl.classList.toggle('hidden', !handlers)
      if (!handlers) return
      rangeEl.classList.toggle('open', !touch) // phones start with the Try list folded
      rangeEl.querySelector('.exit').innerHTML = touch ? 'Exit range' : `Exit range ${keycap('X')}`
      for (const k of Object.keys(rangeCache)) delete rangeCache[k]
    },
    // rows: [{ line, name, label, trying }]
    setTries(rows) {
      const box = rangeEl.querySelector('.tries')
      box.innerHTML = ''
      for (const r of rows) {
        const row = el('div', 'try', `<span>${r.name}</span><button class="chip tap${r.trying ? ' on' : ''}" type="button">${r.label}</button>`)
        onTap(row.querySelector('.chip'), () => rangeHandlers?.onTry(r.line))
        box.appendChild(row)
      }
      rangeEl.querySelector('.trytog').classList.toggle('on', rows.some((r) => r.trying))
    },
    // { dps, total, hits } (per frame; the DOM changes only when a shown number does)
    rangeStats(s) {
      const put = (cls, v) => {
        if (rangeCache[cls] === v) return
        rangeCache[cls] = v
        rangeEl.querySelector(`.${cls}`).textContent = v
      }
      put('v', s.dps.toFixed(1))
      put('t', formatCoins(s.total))
      put('h', String(s.hits))
    },

    get modalOpen() {
      return !picker.classList.contains('hidden')
    },

    // Fade to black, run fn while black, fade back. Resolves when clear again.
    async fadeThrough(fn, { hold = 120 } = {}) {
      fade.classList.add('on')
      await new Promise((r) => setTimeout(r, 320))
      await fn()
      await new Promise((r) => setTimeout(r, hold))
      fade.classList.remove('on')
      await new Promise((r) => setTimeout(r, 320))
    },
  }
}
