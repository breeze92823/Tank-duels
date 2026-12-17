// Where the player is: the Hub or the arena (boot camp and duels), and the moves
// between them (a fade to black hides the teleport). In the Hub it also watches the
// player's tank for stall / Launch Pad zones, shows their prompt and acts on E / tap.
//
//   boot camp --done--> Hub --Launch Pad: Duel--> duel ... results --Hub--> Hub
//                                                         \--Next/Retry--> next duel
//                       Hub --Test Range booth--> Test Range --Exit--> Hub (on that booth's pad)
//                       Hub --Launch Pad: Free-for-All--> the arena (fight, respawn ...) --Leave--> summary --Hub / Play again
import { duelLineup, fmtLineup, huntStage, isBossLevel, teamPower } from './loadout.js'
import { BOSS, HUNT } from './config.js'
import { duelReward, huntReward } from './economy.js'
import { isTouchUi } from './touch.js'
import { ffaKillReward } from './ffa.js'
import { ffaCount } from './net.js'

// shop: the stall shop (shop.js); onStallOpen(zone, viaPointer) opens it.
// range: the Test Range (range.js); onRangeEnter / onRangeExit set up and undo its panel and Try.
export function createFlow({ game, hub, arena, range, yard, hud, ui, clouds, shop, onStallOpen, onRangeEnter, onRangeExit }) {
  const player = game.player
  let area = 'arena'
  let busy = false // mid-fade: input held, no prompts
  let zone = null

  // 'hub' | 'arena' (boot camp, duels) | 'range' | 'yard' (Bot Hunt's Scrapyard)
  function setArea(next) {
    if (area === 'range' && next !== 'range') onRangeExit?.()
    area = next
    const inHub = next === 'hub'
    hub.setVisible(inHub)
    range?.setVisible(next === 'range')
    yard?.setVisible(next === 'yard')
    arena.visible = next === 'arena'
    const c = inHub ? hub.center : next === 'range' ? range.center : next === 'yard' ? yard.center : { x: 0, z: 0 }
    clouds.setCenter(c.x, c.z)
    hud.setMode(inHub ? 'hub' : 'battle')
    document.body.classList.toggle('in-hub', inHub)
    if (!inHub) {
      zone = null
      ui.prompt(null)
    }
  }

  async function move(fn, instant) {
    if (busy) return
    if (instant) return fn()
    busy = true
    try {
      await ui.fadeThrough(fn)
    } finally {
      busy = false
    }
  }

  const flow = {
    get area() {
      return area
    },
    // The tank is held still (a fade, a menu or a shop is up).
    get holding() {
      return busy || ui.modalOpen || !!shop?.isOpen
    },

    // spawn: where to put the tank (default: the Hub's entrance).
    enterHub({ instant = false, spawn = hub.spawn } = {}) {
      return move(() => {
        ui.closeModes()
        shop?.close()
        game.enterHub(spawn)
        setArea('hub')
      }, instant)
    },

    enterRange() {
      return move(() => {
        ui.closeModes()
        shop?.close()
        game.enterRange(range.spawn, range.dummySpawn)
        setArea('range')
        onRangeEnter?.()
      })
    },
    // Back to the Hub, parked on the Test Range booth's pad.
    exitRange() {
      if (area !== 'range') return
      return flow.enterHub({ spawn: hub.padSpawn('testRange') })
    },

    startDuel(level) {
      return move(() => {
        ui.closeModes()
        shop?.close()
        setArea('arena')
        game.startDuel(level)
      })
    },

    // Free-for-All: straight into this Hub room's arena (pending: a room an invite already joined).
    startFfa(pending = null) {
      return move(() => {
        ui.closeModes()
        shop?.close()
        setArea('arena')
        game.startFfa(pending)
      })
    },

    startHunt(stage) {
      return move(() => {
        ui.closeModes()
        shop?.close()
        setArea('yard')
        game.startHunt(stage)
      })
    },

    // Boot camp runs in the arena.
    enterTutorial() {
      setArea('arena')
    },

    // E / the prompt's button. Returns true when it did something (so E doesn't also boost).
    interact(viaPointer = false) {
      if (shop?.isOpen) {
        shop.close() // E again closes the shop
        return true
      }
      if (area !== 'hub' || busy || ui.modalOpen || !zone) return false
      if (zone.kind === 'launch') {
        ui.openModes(
          {
            yourPower: player.power,
            modes: {
              // top: the highest unlocked; anything below can be replayed.
              duel: { top: game.nextLevel, levelInfo: (L) => ({ enemies: fmtLineup(duelLineup(L)), boss: isBossLevel(L), enemyPower: teamPower(L), reward: duelReward(L) * (isBossLevel(L) ? BOSS.reward : 1) }) },
              botHunt: {
                top: game.profile?.data.hunt.top ?? 1,
                levelInfo: (S) => {
                  const h = huntStage(S)
                  return { enemies: `${h.count} tanks in ${h.waves.length} waves`, boss: h.boss, enemyPower: h.power, reward: huntReward(S), stars: game.profile?.data.hunt.stars[S] ?? 0 }
                },
              },
              ffa: { online: game.ffa.online(), players: ffaCount(), killReward: ffaKillReward(game.nextLevel) },
            },
          },
          {
            onPick: (id, viaPointer, level) => {
              if (id === 'duel') flow.startDuel(level)
              else if (id === 'botHunt') flow.startHunt(level)
              else if (id === 'ffa') flow.startFfa()
            },
            onClose: () => ui.closeModes(),
          },
        )
      } else if (!zone.open) hud.message(zone.name, 'Coming soon!', 1.6, zone.color)
      else if (zone.id === 'testRange') flow.enterRange()
      else onStallOpen?.(zone, viaPointer)
      return true
    },

    update() {
      if (area !== 'hub') return
      const p = player.renderPosition
      zone = busy || !player.alive ? null : hub.zoneAt(p.x, p.z)
      ui.prompt(ui.modalOpen || shop?.isOpen ? null : zone, isTouchUi())
    },
  }
  return flow
}
