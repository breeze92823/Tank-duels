import { ACESFilmicToneMapping, Color, Clock, PCFShadowMap, PCFSoftShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three'
import { CAMERA, FFA, HUB_PRESENCE, LIGHT, PAINTS, SLOTS, UPGRADES, WEAPONS, graphicsPreset, RENDER } from './config.js'
import { createGovernor, detectDevice } from './perf.js'
import { setLiteMaterials, updateLiteMaterials } from './liteMaterials.js'
import * as bloxity from './bloxity.js'
import { install as installInput, inputState, onKey, requestLock } from './input.js'
import { installTouch, isTouchUi } from './touch.js'
import { addShake, dragShowcase, getAimZoom, getYaw, setCameraSensitivity, setCameraTarget, setShowcase, syncYawTo, update as updateCamera } from './camera.js'
import * as physics from './physics.js'
import { SHOT_QUERY, initPhysics, onTick, raycast, stepPhysics } from './physics.js'
import { createLighting } from './lighting.js'
import { buildArena, buildClouds } from './world.js'
import { buildHub } from './hub.js'
import { createHubUi } from './hubUi.js'
import { createFlow } from './flow.js'
import { createShop } from './shop.js'
import { buildScrapyard } from './scrapyard.js'
import { createSupport } from './support.js'
import { buildRange } from './range.js'
import { powerRating, statsFor, tierOf, tiersFor } from './loadout.js'
import { createPostFx } from './postfx.js'
import { setNeonBloom } from './propkit.js'
import { buildDefaultCharacter, loadBaseCharacter } from './avatar/character.js'
import { applyProportions, attachEquippedAccessories } from './avatar/loader.js'
import { createFx } from './fx.js'
import { createWeapons } from './weapons.js'
import { tanks } from './tank.js'
import { updateDamageDecals } from './damage.js'
import { createHud } from './hud.js'
import { createDeathUi } from './deathUi.js'
import { createEmotes } from './emotes.js'
import { createChatBubble } from './chatBubble.js'
import { knobs, onKnobs } from './events.js'
import { createGame } from './game.js'
import { createProfile } from './profile.js'
import { earnVideoItem, initNet, net, onChat, onLeaderboard, saveNow, sendAvatar, sendChat, sendEmote, sendLook, sendPose } from './net.js'
import { createRemotePlayers } from './remotePlayers.js'
import { myCountry, refreshMyCountry } from './country.js'
import { createVideoItems } from './videoItems.js'
import { createTutorial } from './tutorial.js'
import { createLobAim } from './lobAim.js'
import * as audio from './audio.js'

// Boot order: Bloxity SDK -> renderer -> Rapier (async wasm) -> arena + sky +
// lighting -> fx, weapons, tanks, HUD -> crew avatar (async) -> loop.
let lighting = null
let renderer = null
let postfx = null
// --- Performance (perf.js) ----------------------------------------------------------------
// The device profile picks the Auto preset (before the renderer: MSAA is decided once); the
// governor then keeps the frame rate by stepping settings down and back up (see perf.js).
const device = detectDevice()
let autoPreset = device.preset
let graphicsAuto = bloxity.settings.graphics_quality === 'Auto'
const presetFor = (value) => graphicsPreset(value === 'Auto' ? autoPreset : value)
// The FPS readout (settings: show_fps; ?perf in the URL forces it on, for phone tests): FPS, the
// worst frame in the last half second, draw calls, then the governor's view (CPU / GPU time, the
// limit, the preset and the steps it has taken).
const PERF_URL = new URLSearchParams(location.search).has('perf')
let showFps = PERF_URL
let fpsWorst = 0
const CAMERA_FAR = 900
let gov = null
let scene = null
let camera = null

function applyPixelRatio() {
  const k = gov.knobs
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, k.dpr) * k.scale)
  postfx?.setSize(window.innerWidth, window.innerHeight)
}
// The governor's renderer-side knobs, applied where they changed (force: all of them).
let applied = {}
function applyKnobs(k, force) {
  const a = force ? {} : applied
  if (postfx && (k.bloom !== a.bloom || k.aa !== a.aa)) {
    postfx.configure({ bloom: k.bloom, antialias: k.aa })
    setNeonBloom(k.bloom)
  }
  if (k.shadows !== a.shadows || k.shadowMap !== a.shadowMap) {
    renderer.shadowMap.enabled = k.shadows
    lighting?.setShadows(k)
  }
  if (lighting && (force || k.shadowRange !== a.shadowRange)) lighting.setShadowRange(LIGHT.shadowRange * k.shadowRange)
  if (k.softShadows !== a.softShadows) {
    const type = k.softShadows ? PCFSoftShadowMap : PCFShadowMap // soft filtering is 4x the taps
    if (renderer.shadowMap.type !== type) {
      renderer.shadowMap.type = type
      scene?.traverse((o) => {
        if (!o.material) return
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.needsUpdate = true
      })
    }
  }
  if (scene && (force || k.lite !== a.lite)) setLiteMaterials(scene, k.lite)
  if (camera && lighting && (force || k.view !== a.view)) {
    camera.far = CAMERA_FAR * k.view
    camera.updateProjectionMatrix()
    lighting.setViewDistance(k.view, camera.far)
  }
  if (k.scale !== a.scale || k.dpr !== a.dpr) applyPixelRatio()
  applied = { ...k }
  if (!lighting || !scene) applied.lite = applied.view = applied.shadowRange = undefined // again once they exist
}

function applySetting(key, value) {
  if (key === 'camera_sensitivity') setCameraSensitivity(value)
  else if (key === 'fullscreen') bloxity.requestFullscreen(value)
  else if (key === 'show_fps') showFps = !!value || PERF_URL
  else if (key === 'graphics_quality' && gov) {
    graphicsAuto = value === 'Auto'
    gov.setPreset(presetFor(value), graphicsAuto)
  }
}
bloxity.onSetting(applySetting)
bloxity.init()
// Boxity features: emotes (its picker, our crew plays the clip), its trophy-button leaderboards (the
// server submits the scores, the game only declares the boards), and which screen is showing (banner ads).
bloxity.registerFeature('emotes')
bloxity.defineBoards([
  { id: 'wins', label: 'Wins', format: 'compact', reset: 'none' },
  { id: 'best-duel', label: 'Best Duel', format: 'number', reset: 'none' },
  { id: 'weekly-wins', label: 'Wins this week', mode: 'sum', format: 'compact', reset: 'weekly' },
])
bloxity.declareScreens({ panel: {}, results: {}, gameplay: {} })
// Ad breaks (a midroll at a natural break, a rewarded video): pause the game and mute until it ends.
let adPaused = false
bloxity.onAdBreak(
  () => {
    adPaused = true
    audio.setMuted(true)
  },
  () => {
    adPaused = false
    audio.setMuted(false)
    clock.getDelta() // the ad's time is not game time
  },
)

// --- Renderer ---------------------------------------------------------------------------
const startPreset = presetFor(bloxity.settings.graphics_quality)
renderer = new WebGLRenderer({ antialias: startPreset.antialias, powerPreference: 'high-performance', stencil: false })
renderer.outputColorSpace = SRGBColorSpace
renderer.toneMapping = ACESFilmicToneMapping
renderer.toneMappingExposure = RENDER.exposure
renderer.shadowMap.type = PCFSoftShadowMap // the governor picks PCF on touch devices / when stepping down
document.body.appendChild(renderer.domElement)
installInput(() => bloxity.showMenu(), renderer.domElement)
audio.installAudioUnlock()

scene = new Scene()
camera = new PerspectiveCamera(CAMERA.fov, 1, CAMERA.near, CAMERA_FAR)
postfx = createPostFx(renderer, scene, camera)
gov = createGovernor({ renderer, apply: applyKnobs })
gov.setPreset(startPreset, graphicsAuto, true)

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight)
  postfx.setSize(window.innerWidth, window.innerHeight)
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
}
window.addEventListener('resize', resize)
window.visualViewport?.addEventListener('resize', resize)
resize()
for (const key of Object.keys(bloxity.settings)) applySetting(key, bloxity.settings[key])

// --- World -------------------------------------------------------------------------------
bloxity.loadingStep('Starting physics')
await initPhysics()
lighting = createLighting(scene, renderer, gov.knobs)
gov.reapply()
const arena = buildArena(scene)
const hub = buildHub(scene)
const clouds = buildClouds(scene)

const fx = createFx(scene, gov.preset) // its pools are sized by the preset; perf.js thins spawns below that
fx.init()
fx.setShake(addShake)
const weaponHooks = {}
const weapons = createWeapons(scene, fx, weaponHooks)
const lobAim = createLobAim(scene)
// Support items: drones, repairs, shield bubbles (support.js).
const support = createSupport(scene, { fx, weapons })
// The Test Range (shown by flow.js). A knocked-down target counts on its meter.
const range = buildRange(scene, {
  weapons,
  onTargetHit: () => {
    game.targetHit()
    audio.hitConfirm(false)
    hud.hitMarker(true)
  },
})

// Screen position (CSS px) of a world point, or null when behind the camera.
const _proj = new Vector3()
function project(v) {
  _proj.copy(v).project(camera)
  if (_proj.z > 1) return null
  return { x: (_proj.x * 0.5 + 0.5) * window.innerWidth, y: (-_proj.y * 0.5 + 0.5) * window.innerHeight }
}

const hud = createHud({
  // Results: a rewarded video pays the duel's Coins once more (Boxity plays and checks it).
  onAd: async (coins) => {
    const r = await bloxity.showRewarded('double-reward')
    if (r.status !== 'completed') return false
    profile.addCoins(coins / knobs.coinsMultiplier) // the event multiplier is already in `coins`
    return true
  },
  onSlot: (n) => {
    audio.click()
    if (n === 'R') inputState.support = true
    else if (n <= SLOTS.length) inputState.slot = SLOTS[n - 1]
    else inputState.boost = true
  },
  onJump: () => (inputState.jump = true),
  onDash: () => (inputState.dash = true),
  onSkip: () => tutorial.finish(),
  // Results screen: on to the next duel, or back to the Hub; a mouse click there also
  // takes the cursor back.
  onContinue: (action, viaPointer) => {
    if (viaPointer && !isTouchUi()) requestLock()
    if (action === 'hub') flow.enterHub()
    else game.next()
  },
})
const profile = createProfile()
// The shared Hub: the other players in the room, drawn as their tanks (remotePlayers.js).
const remotes = createRemotePlayers({ scene, project, graphics: () => gov.preset.name })
net.onRoom = (room) => remotes.attach(room)
onChat((m) => remotes.chat(m))
const netReady = initNet(profile) // loads the signed-in player's save from the game server
// Bot Hunt's Scrapyard (its own area, like the Hub and the Test Range).
const yard = buildScrapyard(scene)
const deathUi = createDeathUi()
let videoItems = null // created once the HUD exists (below)
// What the others see of this tank in the Hub: paint, upgrade levels (-> Mk kits), weapons and the
// country whose flag flies on the antenna (country.js).
const pushLook = () => sendLook({ paint: profile.data.paint, tiers: { ...profile.data.levels }, loadout: { ...profile.data.loadout }, country: myCountry() })
profile.onChange(pushLook)
pushLook()
const game = createGame({ scene, fx, weapons, hud, project, profile, yard, death: deathUi })
Object.assign(weaponHooks, game.hooks)
const player = game.player
player.setLook({ country: myCountry() })
// A sign-in may carry a country (should Boxity ever send one): fly that flag instead.
bloxity.subscribeAuth(() => {
  if (!refreshMyCountry()) return
  player.setLook({ country: myCountry() })
  pushLook()
})
const hubUi = createHubUi({ onInteract: (viaPointer) => flow.interact(viaPointer), onLeaderboard: () => bloxity.openLeaderboard('wins') })
onLeaderboard((lb) => hubUi.setLeaderboard(lb, net.connected))

// --- Stall shops: the panel, the showcase camera, and the show when something is bought ---
const _tp = new Vector3()
const _td = new Vector3()
// A new cannon tier fires one tracer up into the sky so you see its new colour.
function testShot() {
  const key = player.loadout.main
  if (!shop.isOpen || !player.alive || player.weaponSpec(key).kind !== 'shell') return
  player.weapon = key
  player.muzzle(_tp, _td) // along the barrel, which updateAim swung out over the plaza
  _td.y += 0.15
  _td.normalize()
  weapons.fire(player, key, _tp, _td)
  player.recoil = 1
  player.flashT = player.weaponSpec(key).flash ?? 0.07
  addShake(0.2)
}
const _burst = new Color()
function celebrate({ kind, id, result }) {
  if (!result.ok) {
    audio.denied()
    return
  }
  const p = player.renderPosition
  _burst.set(shop.stall?.color ?? '#ffd23f')
  const hot = [_burst.r * 3, _burst.g * 3, _burst.b * 3] // HDR sparks in the stall's colour
  if (kind === 'weapon' && result.equip) {
    // Equipping an owned weapon: a click and a small burst as the gun swaps.
    audio.click()
    fx.upgradeBurst(p.x, p.y + 0.6, p.z, hot, false)
    return
  }
  audio.purchase()
  if (kind === 'weapon') {
    // A new weapon unlocked (and equipped): the big show.
    fx.upgradeBurst(p.x, p.y + 0.6, p.z, hot, true)
    addShake(0.45)
    setTimeout(() => audio.tierUp(), 160)
    hud.message(`${WEAPONS[id].name.toUpperCase()}`, 'Unlocked and equipped!', 2.4, shop.stall?.color ?? '#ffd23f')
    return
  }
  if (kind === 'paint') {
    _burst.set(PAINTS[id].light)
    fx.upgradeBurst(p.x, p.y + 0.5, p.z, [_burst.r * 3, _burst.g * 3, _burst.b * 3], false)
    addShake(0.12)
    return
  }
  fx.upgradeBurst(p.x, p.y + 0.6, p.z, hot, result.tierUp)
  addShake(result.tierUp ? 0.45 : 0.15)
  if (result.tierUp) {
    setTimeout(() => audio.tierUp(), 160)
    const mk = UPGRADES.tierNames[tierOf(result.level)].toUpperCase()
    // A slot line is named after the weapon it upgrades ("CANNON MK III").
    const slot = UPGRADES.lines[id].slot
    const name = slot ? WEAPONS[player.loadout[slot]].name : UPGRADES.lines[id].name
    hud.message(`${name.toUpperCase()} ${mk}`, 'New look unlocked!', 2.4, shop.stall?.color ?? '#ffd23f')
    if (slot === 'main') setTimeout(testShot, 650)
  }
}
const shop = createShop({
  profile,
  onBuy: celebrate,
  onDrag: (dx) => dragShowcase(dx),
  // Peek / paint preview on the tank; null = back to what is owned and worn.
  onPreview: (look) => player.setLook(look ?? { tiers: tiersFor(profile.data.levels), paint: PAINTS[profile.data.paint] }),
  onClose: () => {
    setShowcase(null)
    hud.messageAt(null)
    audio.panel(false)
  },
  // Arsenal Try: drive that weapon in the Test Range.
  onTryWeapon: (id) => {
    shop.close()
    flow.enterRange()?.then(() => {
      if (flow.area !== 'range') return
      if (profile.data.loadout[WEAPONS[id].slot] !== id) tryingWeapon[WEAPONS[id].slot] = id
      applyTry()
    })
  },
})
function frameShop() {
  if (shop.isOpen) setShowcase({ facing: shop.stall.yaw, ...shop.framing() })
}
window.addEventListener('resize', frameShop)

// --- Test Range "Try": drive a tier you don't own (Yours -> next Mk -> Mk V), for free ---
// Nothing is bought; leaving the range puts your own tank back.
const trying = {} // line -> 'next' | 'max'
const tryingWeapon = {} // slot -> a weapon id to drive instead of the equipped one
function triedLevels() {
  const levels = { ...profile.data.levels }
  const per = UPGRADES.levelsPerTier
  for (const [line, mode] of Object.entries(trying)) {
    levels[line] = mode === 'max' ? UPGRADES.maxLevel : (tierOf(levels[line]) + 1) * per + 1
  }
  return levels
}
function tryRows() {
  const names = UPGRADES.tierNames
  // One row per weapon slot (which gun / launcher), then one per upgrade line (which Mk).
  const NAMES = { main: 'Main gun', secondary: 'Secondary', support: 'Support' }
  const weaponRows = [...SLOTS, 'support'].map((slot) => {
    const trying = slot in tryingWeapon
    const id = trying ? tryingWeapon[slot] : profile.data.loadout[slot]
    return { line: `weapon:${slot}`, name: NAMES[slot], label: `${trying ? 'Try' : 'Yours'} · ${WEAPONS[id]?.name ?? 'None'}`, trying }
  })
  return [
    ...weaponRows,
    ...Object.keys(UPGRADES.lines).map((line) => {
      const own = tierOf(profile.level(line))
      const mode = trying[line]
      const label = !mode ? `Yours · ${names[own]}` : `Try · ${names[mode === 'max' ? names.length - 1 : own + 1]}`
      return { line, name: UPGRADES.lines[line].name, label, trying: !!mode }
    }),
  ]
}
function applyTry() {
  const levels = triedLevels()
  const tried = { ...profile.data.loadout, ...tryingWeapon }
  if (tried.support === '') tried.support = null
  player.setLoadout(tried)
  player.setStats(statsFor(levels))
  player.setLook({ tiers: tiersFor(levels) })
  player.power = powerRating(player.stats, player.loadout)
  player.hp = player.maxHp
  hubUi.setTries(tryRows())
}
// Weapon rows: step through every weapon of the slot (owned or not), back to yours.
// Support also steps through '' (none).
function cycleTryWeapon(slot) {
  const ids = Object.keys(WEAPONS).filter((k) => WEAPONS[k].slot === slot)
  if (slot === 'support') ids.unshift('')
  const own = profile.data.loadout[slot] ?? ''
  const cur = slot in tryingWeapon ? tryingWeapon[slot] : own
  const next = ids[(ids.indexOf(cur) + 1) % ids.length]
  if (next === own) delete tryingWeapon[slot]
  else tryingWeapon[slot] = next
}
function cycleTry(line) {
  if (line.startsWith('weapon:')) {
    cycleTryWeapon(line.slice(7))
    applyTry()
    audio.click()
    return
  }
  const own = tierOf(profile.level(line))
  const top = UPGRADES.tierNames.length - 1
  const mode = trying[line]
  // Yours -> next Mk -> Mk V -> Yours (skipping steps that would be the same tier).
  if (!mode) trying[line] = own >= top ? undefined : own + 1 >= top ? 'max' : 'next'
  else if (mode === 'next') trying[line] = 'max'
  else delete trying[line]
  if (!trying[line]) delete trying[line]
  applyTry()
  const p = player.renderPosition
  fx.upgradeBurst(p.x, p.y + 0.6, p.z, [0.8, 2.6, 3.4], false)
  audio.click()
}

const flow = createFlow({
  game,
  hub,
  arena,
  range,
  yard,
  hud,
  ui: hubUi,
  clouds,
  shop,
  onRangeEnter: () => {
    hubUi.showRange({ onTry: cycleTry, onExit: () => flow.exitRange() }, isTouchUi())
    hubUi.setTries(tryRows())
  },
  onRangeExit: () => {
    for (const k of Object.keys(trying)) delete trying[k]
    for (const k of Object.keys(tryingWeapon)) delete tryingWeapon[k]
    applyTry()
    hubUi.showRange(null)
  },
  onStallOpen: (zone) => {
    shop.open(zone)
    frameShop()
    hud.messageAt(shop.bannerAt())
    audio.panel(true)
  },
})
const tutorial = createTutorial({
  scene,
  weapons,
  hud,
  isTouch: isTouchUi,
  stats: game.stats,
  onDone: () => {
    game.onTutorialDone()
    setTimeout(() => flow.enterHub(), 1600)
  },
})
setCameraTarget(player)
syncYawTo(player.facing)

installTouch()
onKey('KeyN', () => lighting.toggleDayNight())
onKey('KeyX', () => flow.area === 'range' && flow.exitRange())
bloxity.onReservedAreas((areas) => hud.setReserved(areas))

// The server's save decides whether this account already did the boot camp (a fresh browser with a
// returning account must not see it), so wait for it briefly; offline it resolves at once.
await netReady
// Free-for-All: the arena panel and the way out (ffa.js).
game.ffa.bind({ ui: hubUi, exitToHub: () => flow.enterHub() })
if (profile.data.tutorialDone) {
  flow.enterHub({ instant: true })
} else {
  flow.enterTutorial()
  tutorial.start()
}

// Compile every shader now (hidden pools, muzzle flashes, parked bots included),
// so the first explosion, napalm splash or kill never stalls a frame.
bloxity.loadingStep('Preparing shaders')
{
  const hidden = []
  scene.traverse((o) => {
    if (!o.visible) {
      hidden.push(o)
      o.visible = true
    }
  })
  try {
    await renderer.compileAsync(scene, camera)
  } catch {
    renderer.compile(scene, camera)
  }
  for (const o of hidden) o.visible = false
}

// Fit the game to this device: time real frames of the real scene (perf.js benchmark). Auto may
// move up a preset; anything too slow is stepped down now, while the loading screen is up.
bloxity.loadingStep('Tuning graphics')
{
  updateCamera(camera, 1 / 60)
  lighting.update(0, player.renderPosition)
  fx.update(0, camera, renderer.domElement.height)
  const report = await gov.benchmark(
    () => postfx.render(),
    (name) => {
      autoPreset = name
      gov.setPreset(presetFor('Auto'), true)
    },
  )
  if (PERF_URL) console.info('[perf] device', device, 'benchmark', report)
}

// --- Crew avatar ---------------------------------------------------------------------------
// The signed-in player's Bloxity avatar (or the default rig) stands in the hatch.
let generation = 0
let avatarReady = false
player.setCrew(buildDefaultCharacter())
// The Bloxity look the others' clients put on this tank's crew: { equipped, proportions, skin } as JSON,
// at most 3000 characters (the skin URL is dropped first when it does not fit); '' = the default crew.
function pushAvatar() {
  let avatar = ''
  const equipped = bloxity.authState.user ? bloxity.getEquippedAvatar() : null
  if (equipped) {
    for (const skin of [bloxity.getSkinTextureUrl(), null]) {
      try {
        const json = JSON.stringify({ equipped, proportions: bloxity.getProportions(), skin })
        if (json.length <= 3000) {
          avatar = json
          break
        }
      } catch {
        break
      }
    }
  }
  sendAvatar(avatar)
}
async function loadAvatar() {
  const mine = ++generation
  try {
    const group = await loadBaseCharacter()
    if (mine !== generation) return
    const equipped = bloxity.authState.user ? bloxity.getEquippedAvatar() : null
    await attachEquippedAccessories(group, equipped, { skinTextureUrl: bloxity.getSkinTextureUrl() })
    if (mine !== generation) return
    applyProportions(group, bloxity.authState.user ? bloxity.getProportions() : null)
    player.setCrew(group)
    pushAvatar()
  } catch (err) {
    console.warn('[avatar] keeping the default crew', err)
  } finally {
    if (mine === generation) avatarReady = true
  }
}
let signedIn = null
bloxity.subscribeAuth((s) => {
  const now = !!s.user
  if (now !== signedIn) {
    signedIn = now
    loadAvatar()
  }
})
bloxity.onAvatarChanged(loadAvatar)
bloxity.onProportionsChanged(() => {
  if (player.crew) applyProportions(player.crew, bloxity.getProportions())
  pushAvatar()
})
// Video items: a Hub button + list + offer popup (Boxity plays the videos, the server counts them).
videoItems = createVideoItems({
  profile,
  net,
  earn: earnVideoItem,
  message: (big, small, s, color) => hud.message(big, small, s, color),
  isCalm: () => flow.area === 'hub' && !shop.isOpen && !hubUi.modalOpen && game.state.phase === 'hub' && profile.data.tutorialDone,
  onGrant: () => {
    audio.chime(true)
    setTimeout(saveNow, 0) // the reward is in the save at once, not after the debounce
  },
})
// Emotes (picked in Boxity's wheel) and chat bubbles (typed in Boxity's chat box).
const emotes = createEmotes(player)
player.emoteFx = emotes
const chatBubble = createChatBubble()
bloxity.onPlayerEvent((event, data) => {
  if (event === 'play_emote' && typeof data === 'string') {
    emotes.play(data)
    sendEmote(data) // the others play it on this tank's crew too
  } else if (event === 'stop_emote') {
    emotes.stop()
    sendEmote('')
  } else if (event === 'chat_message_sent' && typeof data === 'string') {
    chatBubble.say(data)
    if (flow.area === 'hub') sendChat(data)
  }
})
// Boxity events: the server sends the knob values; Coins are multiplied in profile.addCoins, the sky here.
let nightFromEvent = false
onKnobs((k) => {
  if (k.timeOfDay === 'night') {
    lighting.setNight(true)
    nightFromEvent = true
  } else if (nightFromEvent) {
    lighting.setNight(false)
    nightFromEvent = false
  }
})
bloxity.onRespawnRequest(() => {
  if (player.alive) player.damage(9999, null, null, null)
})

// --- Player controls (per tick) -----------------------------------------------------------
const _aim = new Vector3()
const _dir = new Vector3()
function playerControls() {
  // Standard tank controls: W/S (stick up/down) = throttle along the hull, A/D (stick
  // left/right) = turn the hull on its tracks. The turret is aimed separately by the
  // camera (mouse / right-side drag), so you can drive one way and shoot another.
  const c = player.controls
  const mv = inputState.move
  // The results screen, a hub menu or a fade holds the tank still; the hub has no shooting.
  const results = game.state.phase === 'results' || flow.holding
  const inHub = flow.area === 'hub'
  c.direct = true
  c.throttle = results ? 0 : mv.z
  c.steer = results ? 0 : -mv.x // D turns right (clockwise seen from above)
  c.mag = results ? 0 : Math.min(1, Math.hypot(mv.x, mv.z))
  const canFire = game.state.phase !== 'intro' && !(game.state.mode === 'ffa' && game.ffa.phase !== 'playing') && !results && !inHub
  // E in a hub zone uses it (and doesn't also boost); elsewhere E is Speed as usual.
  // Support (R / its slot): asks support.js to fire the item's active part (not in the Hub).
  if (inputState.support) {
    inputState.support = false
    // Free-for-All: the server owns armour, so a repair or a shield would only fool this screen.
    const blocked = game.state.mode === 'ffa' && (game.ffa.phase !== 'playing' || FFA.blockedSupport.includes(player.weaponSpec(player.loadout.support ?? '')?.role))
    if (!inHub && !results && player.loadout.support && !blocked) player.supportReq = true
    else if (blocked && player.loadout.support) hud.message('NOT HERE', 'Repairs and shields are off in Free-for-All', 1.2, '#ffb36b')
  }
  if (inputState.interact) {
    inputState.interact = false
    if (inHub && (shop.isOpen || !results) && flow.interact(false)) inputState.boost = false // E also closes an open shop
  }
  c.fire = canFire && (inputState.fire || inputState.fireTap)
  inputState.fireTap = false
  if (inputState.jump && !results) c.jump = true
  if (inputState.dash && !results) c.dash = true
  if (inputState.boost && !results) c.boost = true
  inputState.jump = inputState.dash = inputState.boost = false
  if (inputState.slot) {
    player.weapon = player.loadout[inputState.slot] ?? player.weapon
    inputState.slot = null
  }
}

onTick((dt) => {
  playerControls()
  for (const t of tanks) if (t.active) t.step(dt)
  weapons.tick(dt)
  support.tick(dt, flow.area !== 'hub') // drones fly in the Hub too, but only act in battle
})

// Homing missiles: the enemy being locked (trigger held) or under the player's live missiles.
function lockState(t) {
  if (player.chargeT > 0 && player.lockCandidate === t && player.weaponSpec(player.weapon).lockOn) return 'locking'
  for (const q of weapons.projectiles) if (q.live && q.owner === player && q.target === t) return 'locked'
  return null
}

// Where the crosshair points: a ray from the camera through the screen centre.
function updateAim() {
  // In a shop the turret swings out over the plaza (a nice pose, and the cannon's test
  // shot flies away from the booth).
  if (shop.isOpen) {
    const p = player.renderPosition
    const a = shop.stall.yaw + 0.8
    player.aim.set(p.x + Math.sin(a) * 40, p.y + 12, p.z + Math.cos(a) * 40)
    return
  }
  camera.getWorldDirection(_dir)
  const hit = raycast(camera.position.x, camera.position.y, camera.position.z, _dir.x, _dir.y, _dir.z, 400, SHOT_QUERY, player.body)
  const d = hit ? hit.toi : 400
  player.aim.copy(camera.position).addScaledVector(_dir, Math.max(d, 8))
}

// Gun reticle: trace the actual ballistic path out of the barrel to its impact.
const _mp = new Vector3()
const _md = new Vector3()
const _vel = new Vector3()
function gunImpact() {
  if (!player.alive) return null
  player.muzzle(_mp, _md)
  const spec = player.weaponSpec(player.weapon)
  _vel.copy(_md).multiplyScalar(spec.speed)
  const step = 0.06
  for (let i = 0; i < 45; i++) {
    const vx = _vel.x
    const vy = _vel.y - spec.gravity * step * 0.5
    const vz = _vel.z
    const len = Math.hypot(vx, vy, vz)
    const hit = raycast(_mp.x, _mp.y, _mp.z, vx / len, vy / len, vz / len, len * step, SHOT_QUERY, player.body)
    if (hit) return _mp.set(_mp.x + (vx / len) * hit.toi, _mp.y + (vy / len) * hit.toi, _mp.z + (vz / len) * hit.toi)
    _mp.x += vx * step
    _mp.y += vy * step
    _mp.z += vz * step
    _vel.y -= spec.gravity * step
  }
  return _mp
}

// --- Loop ----------------------------------------------------------------------------------
const clock = new Clock()
let shownLoading = true
let readySince = 0
let elapsed = 0
let fpsAcc = 0
let fpsFrames = 0
let prevTurret = 0
const camPos = new Vector3()

let frameNo = 0
let reticle = null
renderer.setAnimationLoop((time) => {
  if (adPaused) return clock.getDelta() // an ad is playing over the game
  if (gov.skipFrame(time)) return // the governor's 30 fps cap (the clock keeps the skipped time)
  gov.beginFrame()
  const rawDt = Math.min(clock.getDelta(), 0.1)
  frameNo++
  game.update(rawDt * game.state.timeScale, rawDt)
  const dt = rawDt * game.state.timeScale
  elapsed += dt

  stepPhysics(dt) // tanks, projectiles and debris at a fixed 60 Hz; meshes interpolated

  camPos.copy(camera.position)
  for (const t of tanks) if (t.active) t.updateVisual(dt, elapsed, fx, camPos)
  updateDamageDecals(tanks) // bullet holes, gouges and soot, placed on each tank as drawn this frame

  updateCamera(camera, rawDt)
  if (import.meta.env.DEV && window.__cam) {
    // Dev inspection: __cam = { x, y, z } offset from the player's tank (looks at it).
    const p = player.renderPosition
    camera.position.set(p.x + window.__cam.x, p.y + window.__cam.y, p.z + window.__cam.z)
    camera.lookAt(p.x, p.y + (window.__cam.ly ?? 1), p.z)
  }
  updateAim()
  fx.setCamera(camera.position)
  fx.update(dt, camera, renderer.domElement.height)
  weapons.update(dt, camera.position)
  lobAim.update(rawDt, player, player.alive && player.weaponSpec(player.weapon).kind === 'lob' && flow.area !== 'hub' && game.state.phase !== 'won' && game.state.phase !== 'lost')
  clouds.update(dt)
  hub.update(dt, elapsed)
  support.update(dt)
  range.update(dt)
  if (flow.area === 'range') hubUi.rangeStats(game.rangeStats())
  flow.update()
  lighting.update(dt, player.renderPosition)
  audio.setListener(camera.position.x, camera.position.y, camera.position.z, getYaw())

  // Tutorial progress: distance driven and turret turned.
  const s = game.stats
  if (tutorial.active) {
    s.dist += Math.abs(player.speed) * dt
    s.turn += Math.abs(Math.atan2(Math.sin(player.turretYaw - prevTurret), Math.cos(player.turretYaw - prevTurret)))
  }
  prevTurret = player.turretYaw
  tutorial.update(rawDt)

  // Boxity banners follow the screen that is showing: only a panel (shop / picker) or the results screen
  // may carry them; whenever the tank is being driven (Hub, lobby, battle, range) it is 'gameplay' = no
  // banners. An emote ends when the tank moves.
  bloxity.adScreen(game.state.phase === 'results' ? 'results' : flow.area === 'hub' && shop.isOpen && !hubUi.modalOpen ? 'panel' : 'gameplay')
  if (emotes.playing) {
    const v = player.body.linvel()
    if (Math.hypot(v.x, v.z) > 3 || !player.alive) {
      emotes.stop()
      sendEmote('')
    }
  }
  videoItems.tick()

  // Shared Hub: send this tank's pose (the others draw it) and draw theirs. In the Free-for-All arena the
  // area is 'ffa' (no position: the Launch Pad only counts who is in there).
  const inHub = flow.area === 'hub'
  const R = player.model.root
  sendPose(inHub ? { x: R.position.x, y: R.position.y, z: R.position.z, qx: R.quaternion.x, qy: R.quaternion.y, qz: R.quaternion.z, qw: R.quaternion.w, turret: player.turretYaw, gun: player.gunElev, speed: player.speed, area: 'hub' } : { area: game.ffa.active ? 'ffa' : '' }, HUB_PRESENCE.poseHz)
  remotes.update(rawDt, elapsed, inHub, camera.position)
  chatBubble.update(player.alive && !shop.isOpen ? project(_aim.copy(player.renderPosition).setY(player.renderPosition.y + 4.2)) : null)

  // HUD. The gun reticle trace (up to 45 raycasts) and the enemy tags (DOM writes) run every
  // `hudEvery` frames when the governor is saving CPU.
  const hudFrame = frameNo % gov.knobs.hudEvery === 0
  if (hudFrame) {
    const impact = isTouchUi() || player.weaponSpec(player.weapon).kind === 'lob' || flow.area === 'hub' ? null : gunImpact()
    reticle = impact ? project(impact) : null
  }
  hud.update(rawDt, player, {
    weapons: player.stats.weapons,
    boostCooldown: player.stats.boost.cooldown,
    zoomed: getAimZoom() > 0.5,
    reticle,
  })
  if (hudFrame)
    hud.labels(
      [...game.botTanks, game.dummy, ...game.ffa.labelTanks()]
        .filter((t) => t.active)
        .map((t) => ({ id: t.name, name: t.title ?? t.name, boss: !!t.boss, power: t.power, hp: t.hp, max: t.maxHp, lock: lockState(t), screen: t.alive ? project(_aim.copy(t.renderPosition).setY(t.renderPosition.y + 3.4)) : null })),
    )
  if (showFps) {
    fpsAcc += rawDt
    fpsFrames++
    fpsWorst = Math.max(fpsWorst, rawDt)
    if (fpsAcc > 0.5) {
      hud.setFps(`${Math.round(fpsFrames / fpsAcc)} FPS · worst ${Math.round(fpsWorst * 1000)} ms · ${renderer.info.render.calls} draws · ${gov.status()}`)
      fpsAcc = 0
      fpsFrames = 0
      fpsWorst = 0
    }
  } else hud.setFps('')

  updateLiteMaterials(scene, rawDt)
  gov.beginRender()
  postfx.render()
  gov.endRender()
  gov.endFrame(rawDt, shownLoading)

  if (shownLoading) {
    readySince += rawDt
    if (avatarReady || readySince > 5) {
      shownLoading = false
      bloxity.notifyFirstFrame()
    }
  }
})

window.addEventListener('beforeunload', bloxity.teardown)

if (import.meta.env.DEV) {
  // profile.addCoins(n) / profile.setLevel(line, n) are the test cheats.
  window.__game = { hud, scene, renderer, camera, player, tanks, game, profile, hub, range, flow, hubUi, shop, fx, weapons, tutorial, gov, device, postfx, stepPhysics, lighting, physics }
}
