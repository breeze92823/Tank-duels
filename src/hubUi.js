// Hub screens (DOM, above the HUD): the zone prompt ("GARAGE · E Open"), the Launch
// Pad's mode picker, the Test Range panel (DPS meter, Try, Exit) and the full-screen
// fade used between areas. Built once; the
// prompt only touches the DOM when its zone changes.
import './hubUi.css'
import { formatCoins, keycap } from './hud.js'
import { FFA } from './config.js'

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

// Free-for-All is the main mode: first, drawn as the big hero card, and Enter's pick while it is online.
const MODES = [
  { id: 'ffa', name: 'Free-for-All', icon: '💥', live: true, blurb: 'Real players · drop in any time · respawn when destroyed' },
  { id: 'duel', name: 'Duel', icon: '⚔️', live: true, unit: 'Duel' },
  { id: 'botHunt', name: 'Bot Hunt', icon: '🤖', live: true, unit: 'Stage' },
]
const LIVE_EVERY_MS = 1000 // the hero card's live line refreshes this often while the picker is open

export function createHubUi({ onInteract, onLeaderboard } = {}) {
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
  let enterPick = 'duel' // Enter's mode: Free-for-All while it is online, else Duel
  let liveTimer = 0
  const stopLive = () => (clearInterval(liveTimer), (liveTimer = 0))
  onTap(picker.querySelector('.back'), () => pickerHandlers?.onClose())
  window.addEventListener('keydown', (e) => {
    if (e.repeat || picker.classList.contains('hidden')) return
    if (e.code === 'Enter' || e.code === 'NumpadEnter') pickerHandlers?.onPick(enterPick, false, enterPick === 'duel' ? pickLevel : 0)
    else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') stepLevel?.(e.code === 'ArrowLeft' ? -1 : 1)
    else if (e.code === 'Backspace') pickerHandlers?.onClose()
  })

  // --- Free-for-All panel (the arena: tanks in it + Leave; ffaPanel) ----------------------------
  const ffaEl = el('div', 'hub-ffa hidden', `<div class="title outlined"></div><div class="line outlined"></div><div class="btns"></div>`)
  root.appendChild(ffaEl)
  ffaEl.addEventListener('pointerdown', (e) => e.stopPropagation())
  let ffaKey = ''
  let ffaButtons = []

  // --- Leaderboard stand-in (Hub only, offline; Boxity draws the real button + panel; data from net.js) -----------------------------------------------
  const BOARDS = [
    { id: 'wins', name: 'Wins', unit: 'Wins' },
    { id: 'best', name: 'Best Duel', unit: 'Duel' },
  ]
  const board = el('div', 'hub-modal board hidden', `<div class="card"><div class="title outlined">Leaderboard</div><div class="tabs"></div><div class="rows"></div><div class="mine"></div><button class="back tap" type="button">Back</button></div>`)
  root.appendChild(board)
  board.addEventListener('pointerdown', (e) => e.stopPropagation())
  let boardData = { boards: {}, ranks: {} }
  let boardTab = 'wins'
  let boardOnline = false
  const tabs = board.querySelector('.tabs')
  for (const b of BOARDS) {
    const t = el('button', 'tab tap', b.name)
    t.type = 'button'
    t.dataset.id = b.id
    onTap(t, () => ((boardTab = b.id), renderBoard()))
    tabs.appendChild(t)
  }
  function renderBoard() {
    for (const t of tabs.children) t.classList.toggle('on', t.dataset.id === boardTab)
    const def = BOARDS.find((b) => b.id === boardTab)
    const rows = boardData.boards?.[boardTab] ?? []
    const box = board.querySelector('.rows')
    box.innerHTML = ''
    if (!rows.length) box.appendChild(el('div', 'empty', boardOnline ? 'No scores yet. Win a duel to get on the board!' : 'Offline: the leaderboard needs the game server.'))
    rows.forEach((r, i) => {
      const row = el('div', `row${i < 3 ? ` top${i + 1}` : ''}`)
      row.appendChild(el('span', 'pos', i < 3 ? ['🥇', '🥈', '🥉'][i] : `#${i + 1}`))
      const name = el('span', 'who')
      name.textContent = r.name // player-chosen: text only
      row.appendChild(name)
      row.appendChild(el('b', 'val', formatCoins(r.value)))
      box.appendChild(row)
    })
    const rank = boardData.ranks?.[boardTab]
    board.querySelector('.mine').textContent = rank ? `Your rank: #${rank} in ${def.name}` : boardOnline ? 'Sign in and win a duel to get ranked.' : ''
  }
  const closeBoard = () => board.classList.add('hidden')
  const openBoard = () => {
    renderBoard()
    board.classList.remove('hidden')
    board.querySelector('.card').classList.remove('in')
    void board.offsetWidth
    board.querySelector('.card').classList.add('in')
    document.exitPointerLock?.()
  }
  onTap(board.querySelector('.back'), closeBoard)
  onTap(board, (ev) => ev.target === board && closeBoard())
  window.addEventListener('keydown', (e) => {
    if (e.repeat || !document.body.classList.contains('in-hub') || document.body.classList.contains('shopping')) return
    // L: Boxity's own leaderboard panel (its trophy button does the same); this list is only the offline stand-in.
    if (e.code === 'KeyL' && picker.classList.contains('hidden')) board.classList.contains('hidden') ? onLeaderboard?.() || openBoard() : closeBoard()
    else if ((e.code === 'Backspace' || e.code === 'Escape') && !board.classList.contains('hidden')) closeBoard()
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
      stopLive()
      enterPick = info.modes?.ffa?.online ? 'ffa' : 'duel'
      const modes = picker.querySelector('.modes')
      modes.innerHTML = ''
      for (const m of MODES) {
        const card = el('div', `mode${m.live ? '' : ' locked'}`)
        const mi = info.modes?.[m.id]
        if (m.id === 'ffa' && mi) {
          // Free-for-All, the hero card: no levels; this Hub room's arena, whoever is in it. Needs the game server.
          card.className = 'mode hero'
          card.innerHTML = `<div class="tags"><span class="live">LIVE</span><span class="main">⭐ Main mode</span></div><div class="icon">${m.icon}</div><div class="name outlined">${m.name}</div><div class="blurb">${m.blurb}</div><div class="arena"><span class="count"></span><span class="leader"></span></div><div class="power even"><span class="you"></span><span class="foe">Fight real tanks</span></div><div class="reward"></div><button class="play tap" type="button"></button>`
          card.querySelector('.you').textContent = `You ⚡${formatCoins(info.yourPower)}`
          card.querySelector('.reward').innerHTML = `<b>${formatCoins(mi.killReward)}</b> coins per kill · streak bonuses · <b>+1 Win</b> every ${FFA.pay.winEvery} kills`
          const play = card.querySelector('.play')
          play.textContent = mi.online ? 'Play now' : 'Offline'
          play.disabled = !mi.online
          card.classList.toggle('offline', !mi.online)
          if (!mi.online) {
            card.querySelector('.blurb').textContent = 'Needs the game server: try again in a moment'
            card.querySelector('.live').textContent = 'OFFLINE'
          }
          const count = card.querySelector('.count')
          const leader = card.querySelector('.leader')
          const showLive = (tick) => {
            if (tick && picker.classList.contains('hidden')) return stopLive() // closed some other way
            const l = mi.live?.() ?? { players: 0, leader: null }
            count.textContent = !mi.online ? '' : l.players ? `🟢 ${l.players} ${l.players === 1 ? 'tank' : 'tanks'} fighting now` : 'Arena empty: claim the crown!'
            leader.textContent = mi.online && l.leader ? `👑 ${l.leader.name} · ${l.leader.kills} ${l.leader.kills === 1 ? 'kill' : 'kills'}` : '' // player-chosen name: text only
          }
          showLive()
          if (mi.online && mi.live) liveTimer = setInterval(() => showLive(true), LIVE_EVERY_MS)
          onTap(play, (ev) => mi.online && handlers.onPick(m.id, ev.pointerType === 'mouse', 0))
        } else if (m.live && mi) {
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
      stopLive()
      picker.classList.add('hidden')
      pickerHandlers = null
    },
    // Free-for-All panel (the arena): { title, line, buttons: [{ label, onTap(viaPointer), primary }] }
    // or null. Not modal: the tank can still drive round the arena while it waits.
    ffaPanel(p) {
      ffaEl.classList.toggle('hidden', !p)
      if (!p) {
        ffaKey = ''
        return
      }
      ffaEl.querySelector('.title').textContent = p.title
      ffaEl.querySelector('.line').textContent = p.line
      const key = p.buttons.map((b) => b.label).join('|')
      if (key === ffaKey) {
        ffaButtons = p.buttons
        return
      }
      ffaKey = key
      ffaButtons = p.buttons
      const box = ffaEl.querySelector('.btns')
      box.innerHTML = ''
      p.buttons.forEach((b, i) => {
        const btn = el('button', `tap${b.primary ? ' primary' : ''}`)
        btn.type = 'button'
        btn.textContent = b.label
        onTap(btn, (ev) => ffaButtons[i]?.onTap(ev.pointerType === 'mouse'))
        box.appendChild(btn)
      })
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

    // { boards: { wins, best: [{ name, value }] }, ranks: { wins, best }, online } from net.js.
    setLeaderboard(data, online) {
      boardData = data
      boardOnline = online
      if (!board.classList.contains('hidden')) renderBoard()
    },
    closeLeaderboard: closeBoard,

    get modalOpen() {
      return !picker.classList.contains('hidden') || !board.classList.contains('hidden')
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
