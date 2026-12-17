// The death UI (DOM, centre of the screen): Boxity's death screen runs its ads and countdown, this card
// is the game's own: a Respawn button that only works once the countdown reaches 0, and a Revive button
// that plays Boxity's revive video. Outside Boxity (`real` false) there is no countdown or ad, so the
// game keeps its old automatic respawn and never shows this card.
import './deathUi.css'
import { adsAvailable, hideDeathScreen, reviveConfig, showDeathScreen, watchRevive } from './bloxity.js'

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

export function createDeathUi() {
  const root = el('div', 'deathui hidden', `<div class="card"><div class="title outlined"></div><div class="sub outlined"></div><div class="btns"><button class="revive tap" type="button">▶ Revive<span>watch a video</span></button><button class="respawn tap" type="button"></button></div><div class="note outlined"></div></div>`)
  document.body.appendChild(root)
  root.addEventListener('pointerdown', (e) => e.stopPropagation())
  const title = root.querySelector('.title')
  const sub = root.querySelector('.sub')
  const respawnBtn = root.querySelector('.respawn')
  const reviveBtn = root.querySelector('.revive')
  const note = root.querySelector('.note')

  let death = null
  let off = null
  let opts = null
  let seconds = 0
  let busy = false
  let revivesUsed = 0 // this run's video revives (a run = a duel / a stage)

  const close = () => {
    root.classList.add('hidden')
    off?.()
    off = null
    death = null
    opts = null
    busy = false
  }
  const label = () => {
    respawnBtn.textContent = seconds > 0 ? String(seconds) : opts?.label ?? 'Respawn'
    respawnBtn.disabled = seconds > 0
  }

  // Death screen up for one death. opts: { title, sub, label, onRespawn(), onRevive(), canRevive }.
  // Returns false (and does nothing) when this is not on Boxity: the caller keeps its own timer.
  function show(o) {
    const d = showDeathScreen()
    if (!d.real) return false
    death = d
    opts = o
    seconds = 4
    busy = false
    title.textContent = o.title ?? 'DESTROYED'
    sub.textContent = o.sub ?? ''
    note.textContent = ''
    reviveBtn.classList.add('hidden')
    label()
    root.classList.remove('hidden')
    document.exitPointerLock?.()
    off = d.onCountdown((n) => {
      seconds = n
      label()
    })
    // The revive button follows the admins' config (on / off, how many per run).
    if (o.canRevive !== false && adsAvailable()) {
      reviveConfig().then((cfg) => {
        const perRun = cfg?.revive?.perRun ?? 1
        if (death !== d || cfg?.revive?.enabled === false || revivesUsed >= perRun) return
        reviveBtn.classList.remove('hidden')
      })
    }
    return true
  }

  onTap(respawnBtn, () => {
    if (!death || busy) return
    if (!death.respawn()) return // the countdown is still running
    const o = opts
    revivesUsed = 0 // a normal respawn ends the run
    close()
    o?.onRespawn?.()
  })

  onTap(reviveBtn, async () => {
    if (!death || busy) return
    busy = true
    const o = opts
    root.classList.add('hidden') // the player sees the game, not the death UI, while the video plays
    const r = await watchRevive()
    if (r.status === 'completed') {
      revivesUsed++
      hideDeathScreen()
      close()
      o?.onRevive?.()
      return
    }
    // The video did not count: the death UI comes back, Respawn still works.
    busy = false
    if (!death) return
    root.classList.remove('hidden')
    note.textContent = r.status === 'denied' && r.reason === 'cooldown' ? 'Next video in a moment…' : 'No video right now, try again later.'
  })

  return {
    show,
    // The round / stage moved on without a respawn (results, Hub): close it without respawning.
    hide() {
      if (!death && root.classList.contains('hidden')) return
      hideDeathScreen()
      close()
    },
    resetRun() {
      revivesUsed = 0
    },
    get open() {
      return !!death
    },
  }
}
