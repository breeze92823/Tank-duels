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
  { id: 'duel', name: 'Duel', icon: '⚔️', live: true, unit: 'Duel' },
  { id: 'botHunt', name: 'Bot Hunt', icon: '🤖', live: true, unit: 'Stage' },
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

    // info: { yourPower, modes: { duel | botHunt: { top, levelInfo(L) -> { enemies (text), boss, enemyPower (team), reward, stars? } } } };
    // handlers: { onPick(id, viaPointer, level), onClose() }. The Duel card has a level
    // stepper (1..top, starts at top; arrow keys too) for replaying easier duels.
    openModes(info, handlers) {
      pickerHandlers = handlers
      const modes = picker.querySelector('.modes')
      modes.innerHTML = ''
      for (const m of MODES) {
        const card = el('div', `mode${m.live ? '' : ' locked'}`)
        const mi = info.modes?.[m.id]
        if (m.live && mi) {
          // A level / stage stepper (1..top, starts at top; the arrow keys step the Duel card).
          card.innerHTML = `<div class="icon">${m.icon}</div><div class="stepper"><button class="step tap" type="button" aria-label="Easier">◀</button><div class="name outlined"></div><button class="step tap" type="button" aria-label="Harder">▶</button></div><div class="blurb"></div><div class="power"><span class="you"></span><span class="foe"></span></div><div class="reward"></div><button class="play tap" type="button">Play</button>`
          let lvl = 1
          const show = (L) => {
            lvl = Math.max(1, Math.min(mi.top, L))
            if (m.id === 'duel') pickLevel = lvl
            const d = mi.levelInfo(lvl)
            const odds = info.yourPower >= d.enemyPower * 1.1 ? 'good' : info.yourPower >= d.enemyPower * 0.9 ? 'even' : 'hard'
            const stars = d.stars !== undefined ? ` ${'★'.repeat(d.stars)}${'☆'.repeat(3 - d.stars)}` : ''
            card.querySelector('.name').textContent = `${m.id === 'duel' ? m.name : m.unit} ${lvl}${d.boss ? ' · BOSS' : ''}${lvl === mi.top || stars ? '' : ' (replay)'}${stars}`
            card.querySelector('.blurb').textContent = m.id === 'duel' ? `${d.enemies} · first to 3 rounds` : `${m.name} · ${d.enemies}`
            card.classList.toggle('boss', !!d.boss)
            const pw = card.querySelector('.power')
            pw.className = `power ${odds}`
            pw.querySelector('.you').textContent = `You ⚡${formatCoins(info.yourPower)}`
            pw.querySelector('.foe').textContent = `Enemy ⚡${formatCoins(d.enemyPower)}`
            card.querySelector('.reward').innerHTML = m.id === 'duel' ? `Win pays <b>${formatCoins(d.reward)}</b> coins${d.boss ? ' (boss loot)' : ''} + kills` : `Clear pays <b>${formatCoins(d.reward)}</b> + kills${d.stars ? '' : ' · <b>+1 Win</b>'}`
            const [down, up] = card.querySelectorAll('.step')
            down.disabled = lvl <= 1
            up.disabled = lvl >= mi.top
          }
          if (m.id === 'duel') stepLevel = (d) => show(pickLevel + d)
          const [down, up] = card.querySelectorAll('.step')
          onTap(down, () => show(lvl - 1))
          onTap(up, () => show(lvl + 1))
          show(mi.top)
          onTap(card.querySelector('.play'), (ev) => handlers.onPick(m.id, ev.pointerType === 'mouse', lvl))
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
