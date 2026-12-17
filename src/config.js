// Every tunable constant lives here; the rest of src/ holds no theme values.

// --- Identity -------------------------------------------------------------
export const GAME_SLUG = 'tank-duels' // slug registered on bloxity.io
export const GAME_TITLE = 'Tank Duels'

// Forces the Bloxity SDK and avatar CDN to be treated as unavailable (see .env.example).
export const DEV_MODE = import.meta.env?.VITE_DEV_MODE === 'true' // ?.: config.js also loads in Node (tools/economy-sim.mjs)

// --- World (metres: +X east, +Z south, +Y up) -------------------------------
export const GROUND_Y = 0
// --- Player modes (modes.js) -------------------------------------------------
// 'character' = third-person chase cam with the avatar on screen.
// 'player' = first-person, the camera is the player's eyes and the avatar is hidden.
export const MODES = ['character'] // a tank has no first-person mode: the wheel only zooms
export const START_MODE = 'character'

// --- Physics (physics.js) ---------------------------------------------------------
export const PHYSICS = {
  gravity: -18, // m/s^2: a touch heavier than real so jumps land with weight, not float
  fixedStep: 1 / 60, // s per physics tick; rendering interpolates between ticks
  maxSubSteps: 5, // a long frame never runs more ticks than this
}

export const PLAYER_DIMS = { radius: 0.75, height: 1.8 } // the crew avatar's height in metres (avatar/)

// --- Look ------------------------------------------------------------------
export const RENDER = { exposure: 1.0 }
export const FOG = { near: 170, far: 650 }
// The two lighting moods lighting.js blends between (key N toggles).
export const TIME_OF_DAY = {
  transition: 2.5, // s to blend day <-> night
  day: {
    zenith: '#1576f0',
    horizon: '#a9e2ff',
    sunColor: '#fff4de',
    // Sun + hemi + env together keep the pale sand (#eed39c) near its own tan;
    // much more and ACES washes it (and the props) out to grey-white.
    sunIntensity: 2.4,
    sunElevation: 55, // degrees above the horizon
    sunAzimuth: 35, // degrees, 0 = from +Z
    hemiSky: '#e4f2ff',
    hemiGround: '#d8c39a',
    hemiIntensity: 0.8,
    envIntensity: 0.45,
    lampIntensity: 0,
    stars: 0,
    exposure: 0.95,
  },
  night: {
    zenith: '#050b22',
    horizon: '#24345e',
    sunColor: '#9fb4ff', // the moon
    sunIntensity: 0.55,
    sunElevation: 38,
    sunAzimuth: -60,
    hemiSky: '#3a4c80',
    hemiGround: '#1a1a22',
    hemiIntensity: 0.35,
    envIntensity: 0.25,
    lampIntensity: 30,
    stars: 1,
    exposure: 1.15,
  },
}
export const LIGHT = {
  shadowRange: 40, // half-width of the sun's shadow box around the player
  lampColor: '#ffb35c',
  lampDistance: 22,
}

// Default (fallback) character look, used only when player.glb cannot load.
export const CHARACTER_COLORS = { skin: '#f2c79a', suit: '#2f6fd0', hair: '#4a2f1c' }

export const MATERIAL_PBR = {
  PLAYER: { roughness: 0.7, metalness: 0 },
  GROUND: { roughness: 0.95, metalness: 0 },
}

// --- Graphics presets, picked by the Bloxity graphics_quality setting ----------
export const GRAPHICS_PRESETS = {
  Low: { shadows: false, shadowMap: 512, antialias: false, dpr: 1, bloom: false, particles: 0.35 },
  Medium: { shadows: true, shadowMap: 1024, antialias: false, dpr: 1.25, bloom: false, particles: 0.6 },
  High: { shadows: true, shadowMap: 2048, antialias: true, dpr: 1.5, bloom: false, particles: 1 }, // bloom costs ~5-10 ms on integrated GPUs: Ultra only
  Ultra: { shadows: true, shadowMap: 4096, antialias: true, dpr: 2, bloom: true, particles: 1 },
}

// Bloom (postfx.js): only HDR-bright pixels (above threshold, linear, before
// tone mapping) glow: neon rails, waterfall, VIP gate, particles. Sunlit sand
// stays under the threshold.
export const BLOOM = { strength: 0.6, radius: 0.35, threshold: 2.0 }
// Neon materials (propkit.js): k = HDR colour multiplier with bloom on; with
// bloom off they are capped at plainMax so they stay coloured, not white.
export const NEON = { k: 3.5, plainMax: 1.2 }

// Phones and tablets default to a lighter preset when the portal sends no value,
// and any preset is capped there (a phone at DPR 3 renders 9x the pixels; bloom
// is a full-screen multi-pass blur, so it stays off on phones).
export const COARSE_POINTER = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
// 'Auto' (the default) = the preset perf.js picks for this device (GPU name, cores, memory, then a
// short benchmark while loading); any other value is the player's own choice. Either way it is
// only the ceiling: the performance governor (perf.js) steps down from it when frames run long.
export const DEFAULT_GRAPHICS = 'Auto'
export const FALLBACK_GRAPHICS = COARSE_POINTER ? 'Medium' : 'High' // Auto before the device is known
export const MOBILE_GRAPHICS_CAP = { dpr: 1.5, shadowMap: 1024, particles: 0.6 }
export const PRESET_ORDER = ['Low', 'Medium', 'High', 'Ultra']

// The preset to render with on this device. name: a PRESET_ORDER entry (resolve 'Auto' first).
export function graphicsPreset(name) {
  const key = GRAPHICS_PRESETS[name] ? name : FALLBACK_GRAPHICS
  const p = { ...GRAPHICS_PRESETS[key], name: key }
  if (!COARSE_POINTER) return p
  const cap = MOBILE_GRAPHICS_CAP
  return { ...p, dpr: Math.min(p.dpr, cap.dpr), shadowMap: Math.min(p.shadowMap, cap.shadowMap), bloom: false, particles: Math.min(p.particles, cap.particles) }
}

// --- Performance governor (perf.js) --------------------------------------------------
// Frame budget: the governor aims at TARGET fps (or 30 once it has capped the frame rate).
// A window of `window` s is judged by its average and its 95th-percentile frame: either one
// over budget x `downAvg` / `downP95` steps one setting down (the one that relieves the side
// that is slow: GPU or CPU). Stepping back up needs `upWait` s of headroom in a row; a step
// that had to be undone again within `failWindow` s waits twice as long next time (up to `maxWait`).
export const PERF = {
  target: 60,
  window: 1, // s per judgement
  downAvg: 1.15,
  downP95: 1.4,
  upAvg: 1.06,
  upP95: 1.25,
  upWork: 0.6, // a known GPU/CPU time under this share of the budget = headroom
  upWorkCpuOnly: 0.45, // the same, when only the CPU time is known (no GPU timer)
  cooldown: 1.5, // s after a change before the next judgement
  heavyCooldown: 4, // after a change that recompiles shaders
  upWait: 6,
  maxWait: 90,
  failWindow: 5,
  // Thermal drift: a phone that heats up slows down over minutes. When the 10 s average grows
  // this much over the average measured right after the last change, step down before it shows.
  thermalDrift: 1.25,
  thermalWindow: 10,
  // Start-up benchmark (loading screen): frames are timed with a GPU sync; a preset whose frame
  // takes more than `benchBudget` x the frame budget is stepped down before the game starts.
  benchBudget: 0.7,
  benchFrames: 5,
  benchMaxMs: 3000,
  minScale: 0.75, // render scale: the very last resort, after every other step
}

// --- Touch controls (touch.js) --------------------------------------------------
export const TOUCH = {
  deadZone: 0.12, // fraction of the joystick radius that does nothing
  lookScale: 1.5, // touch drag pixels -> look, relative to a mouse pixel
  pinchPixelsPerNotch: 30, // finger spread change that equals one wheel notch
}

// --- Camera (camera.js) -------------------------------------------------------
export const CAMERA = {
  fov: 70,
  near: 0.1,
  far: 1200,
  startPitch: 0.1, // radians above the horizon (low chase cam)
  minPitch: -0.3,
  maxPitch: 1.1,
  firstPersonPitch: 1.45,
  eyeHeight: 0.92,
  distance: 8.6, // resting boom length, m
  minDistance: 5.5,
  maxDistance: 22,
  followLerp: 16, // 1/s: the one smoothing stage, on the point the camera follows
  targetHeight: 1.7, // look-at point as a fraction of the target's height (above the hull centre)
  lookSensitivity: 0.0026, // rad per pixel of mouse movement
  zoomStep: 0.9, // m per wheel notch
  zoomEase: 12,
  speedFov: 8, // degrees the FOV widens at full speed
  speedEase: 3,
  clearEase: 6,
  aimFov: 34, // right mouse: gunner's zoom
  aimEase: 10,
  aimSensitivity: 0.5, // look speed while zoomed
  shake: { maxAngle: 0.05, maxOffset: 0.45, frequency: 22 },
}

// --- Bloxity (bloxity.js, avatar/) -------------------------------------------------
// SDK setting keys this game listens for; registering a listener makes the control
// appear in the portal's settings menu.
export const SETTINGS = {
  graphics_quality: { def: DEFAULT_GRAPHICS, type: 'enum', values: ['Auto', 'Low', 'Medium', 'High', 'Ultra'] },
  camera_sensitivity: { def: '1', type: 'number', min: 0.1, max: 5 },
  show_fps: { def: 'false', type: 'bool' },
  fullscreen: { def: 'false', type: 'bool' },
}

// The base rig, measured from player.glb: origin at the feet, 6.4 units tall at bind pose.
export const RIG_HEIGHT = 6.4
// Bind-pose values of the rig nodes the SDK proportions drive.
export const RIG = { armOffsetX: 2, legOffsetX: 0.6, neckOffsetY: 0.6 }
// getProportions() ranges, straight from the SDK spec; clamped before they reach the scene graph.
export const PROPORTIONS = {
  height: { def: 1, min: 0.5, max: 1.6 },
  shoulderWidth: { def: 1, min: 0.5, max: 1.5 },
  armLength: { def: 1, min: 0.05, max: 3 },
  legOffsetX: { def: 1, min: -0.7, max: 5 },
  torsoScaleX: { def: 1, min: 0.3, max: 2 },
  neckHeight: { def: 1, min: 0.94, max: 1.2 },
  headScale: { def: 1, min: 0.3, max: 2.6 },
}

// Procedural animation (avatar/animator.js), ported from Clean Leaves for Loot.
// Rotations are radians in CHARACTER space: +X swings a limb backward, +Y yaws, +Z rolls.
const deg = (d) => (d * Math.PI) / 180
export const ANIM = {
  airborneDelay: 0.07, // s off the ground before the air pose (ignores a step down a ledge)
  // Walk -> run is one cycle at two depths; phase advances with distance travelled.
  locomotion: {
    minFrequency: 0.7,
    maxFrequency: 3.6,
    strideDistance: 3.8, // m per cycle
    idleSpeed: 0.6,
    walkSpeed: 2.5,
    runSpeed: 8,
    sprintSpeed: 13,
    hipSwing: { walk: deg(22), run: deg(42), sprint: deg(56) },
    kneeBend: { walk: deg(30), run: deg(58), sprint: deg(72) },
    armSwing: { walk: deg(18), run: deg(36), sprint: deg(52) },
    elbowBend: { walk: deg(14), run: deg(44), sprint: deg(70) },
    torsoTwist: { walk: deg(4), run: deg(7), sprint: deg(9) },
    torsoLean: { walk: deg(3), run: deg(10), sprint: deg(18) },
    headCounterTwist: { walk: deg(2), run: deg(4), sprint: deg(5) },
    torsoRoll: { walk: deg(2), run: deg(3), sprint: deg(3) },
    bob: { walk: 0.03, run: 0.07, sprint: 0.09 }, // m, on the avatar root
    bankAngle: deg(9),
    bankRate: 8,
  },
  idle: {
    breathFrequency: 0.35,
    breathAmount: deg(1.8),
    breathBob: 0.007,
    basePose: {
      ArmL1: { x: deg(-4), z: deg(8) },
      ArmL2: { x: deg(12) },
      ArmR1: { x: deg(-4), z: deg(-8) },
      ArmR2: { x: deg(12) },
      LegL1: { x: deg(-4) },
      LegR1: { x: deg(4) },
    },
  },
  airborne: {
    rise: {
      LegL1: { x: deg(-38) }, LegR1: { x: deg(8) }, LegL2: { x: deg(62) }, LegR2: { x: deg(40) },
      ArmL1: { x: deg(-40), z: deg(34) }, ArmR1: { x: deg(-30), z: deg(-34) },
      ArmL2: { x: deg(30) }, ArmR2: { x: deg(30) }, Spine1: { x: deg(6) },
    },
    fall: {
      LegL1: { x: deg(-14) }, LegR1: { x: deg(10) }, LegL2: { x: deg(22) }, LegR2: { x: deg(18) },
      ArmL1: { x: deg(-70), z: deg(40) }, ArmR1: { x: deg(-60), z: deg(-40) },
      ArmL2: { x: deg(20) }, ArmR2: { x: deg(20) }, Spine1: { x: deg(-4) },
    },
    velocityReference: 8, // m/s vertical speed that reads as fully rising / falling
  },
  landing: {
    duration: 0.16,
    pose: {
      LegL1: { x: deg(-34) }, LegR1: { x: deg(-34) }, LegL2: { x: deg(58) }, LegR2: { x: deg(58) },
      ArmL1: { x: deg(-18), z: deg(20) }, ArmR1: { x: deg(-18), z: deg(-20) }, Spine1: { x: deg(14) },
    },
    bobY: -0.2,
  },
  transitions: { toLocomotion: 0.14, toAirborne: 0.12, toLanding: 0.06 }, // s to blend a pose change
}

export const FONT_FAMILY = 'Fredoka'

export function clamp(n, min, max) {
  return n < min ? min : n > max ? max : n
}

// Coerce one raw SDK string against its SETTINGS entry.
export function coerceSetting(key, raw) {
  const spec = SETTINGS[key]
  if (!spec) return raw
  const value = raw === '' || raw == null ? spec.def : raw
  if (spec.type === 'bool') return value === 'true' || value === true
  if (spec.type === 'enum') return spec.values.includes(value) ? value : spec.def
  const n = Number(value)
  return clamp(Number.isFinite(n) ? n : Number(spec.def), spec.min, spec.max)
}

// =============================================================================
// Tank Duels
// =============================================================================
const rad = (d) => (d * Math.PI) / 180

// --- Arena (world.js) --------------------------------------------------------
// A walled square yard of pale tiles. Platforms are raised boxes; ramps are
// wedges that rise toward `dir` (radians, 0 = +Z, PI/2 = +X). Covers are low walls.
export const ARENA = {
  half: 70, // half the floor's side, m
  wallHeight: 16,
  wallThickness: 2,
  tile: 4, // m per floor/wall tile (texture)
  floorColor: '#d2c2a5',
  wallColor: '#a9a6ab',
  platformColor: '#dacbb0',
  platforms: [
    { x: 0, z: 0, w: 22, d: 18, h: 3.2 }, // the centre mesa
    { x: -61, z: 0, w: 18, d: 70, h: 3.6 }, // west terrace along the wall
    { x: 61, z: 0, w: 18, d: 70, h: 3.6 }, // east terrace
    { x: -41, z: -52, w: 22, d: 10, h: 2.2 }, // corner shelves
    { x: 41, z: 52, w: 22, d: 10, h: 2.2 },
  ],
  ramps: [
    { x: 0, z: -15.5, w: 9, len: 13, h: 3.2, dir: 0 }, // centre mesa, north ramp (rises toward +Z, onto the mesa)
    { x: 0, z: 15.5, w: 9, len: 13, h: 3.2, dir: Math.PI }, // south ramp
    { x: -45.5, z: -25, w: 9, len: 13, h: 3.6, dir: -Math.PI / 2 }, // west terrace ramps (rise toward -X)
    { x: -45.5, z: 25, w: 9, len: 13, h: 3.6, dir: -Math.PI / 2 },
    { x: 45.5, z: -25, w: 9, len: 13, h: 3.6, dir: Math.PI / 2 },
    { x: 45.5, z: 25, w: 9, len: 13, h: 3.6, dir: Math.PI / 2 },
    { x: -25, z: -52, w: 8, len: 10, h: 2.2, dir: -Math.PI / 2 },
    { x: 25, z: 52, w: 8, len: 10, h: 2.2, dir: Math.PI / 2 },
    { x: 22, z: -30, w: 10, len: 9, h: 1.6, dir: 0, free: true }, // jump ramps in the open
    { x: -22, z: 30, w: 10, len: 9, h: 1.6, dir: Math.PI, free: true },
  ],
  covers: [
    { x: -20, z: -8, w: 8, d: 1.6, h: 2.6 },
    { x: 20, z: 8, w: 8, d: 1.6, h: 2.6 },
    { x: -30, z: 40, w: 1.6, d: 9, h: 2.6 },
    { x: 30, z: -40, w: 1.6, d: 9, h: 2.6 },
  ],
}

// --- Hub (hub.js, flow.js) ------------------------------------------------------------
// The plaza between duels: stall booths round a paved circle and the Launch Pad at
// its north end. Built at boot far from the arena (origin), in the same physics
// world; flow.js shows one area at a time. Coordinates below are hub-local (metres
// from the hub's centre, +Z south); yaw 0 faces +Z.
export const HUB = {
  origin: { x: 1000, z: 0 },
  radius: 46, // plaza (inside of the ring wall)
  wallHeight: 1.8, // visible sandbag ring; its colliders reach wallBlock so a jump can't clear it
  wallBlock: 9,
  spawn: { x: 0, z: 30, facing: Math.PI }, // facing north, toward the Launch Pad
  zoneRadius: 6.5, // drive within this of a stall's pad (or the Launch Pad) to use it
  groundColor: '#cbbf9f',
  outerColor: '#9fb27a', // grass beyond the wall
  // Booths face the plaza centre. open: false = built but shuttered ("coming soon").
  stalls: [
    { id: 'garage', name: 'GARAGE', x: -31, z: -13, color: '#ff8a1f', open: true },
    { id: 'armory', name: 'ARMORY', x: -31, z: 13, color: '#e8443a', open: true },
    { id: 'rocketBay', name: 'ROCKET BAY', x: 31, z: -13, color: '#9b5bff', open: true },
    { id: 'paint', name: 'PAINT SHOP', x: 31, z: 13, color: '#20c997', open: true },
    { id: 'drones', name: 'DRONE HANGAR', x: -21, z: 33, color: '#3aa0ff', open: true },
    { id: 'testRange', name: 'TEST RANGE', x: 21, z: 33, color: '#ffd23f', open: true }, // drives you to the Test Range (RANGE)
  ],
  stallPad: 7.2, // m in front of a booth's counter: the turntable pad (its zone centre)
  launchPad: { x: 0, z: -31, r: 7, color: '#ffd23f' },
}

// --- Test Range (range.js, flow.js, game.js) -------------------------------------------------
// A walled firing lane reached from the Hub's Test Range booth: pop-up targets, a target
// dummy tank that heals and respawns, a damage-per-second meter, and "Try" to drive any
// upgrade tier you don't own yet (nothing is bought, nothing is paid out here).
// Range-local coordinates (metres from its centre, +Z toward the firing line).
export const RANGE = {
  origin: { x: 1000, z: 190 },
  halfWidth: 17,
  halfLength: 48,
  wallBlock: 9, // collider height of the side walls (a jump can't clear them)
  spawn: { x: 0, z: 40, facing: Math.PI }, // on the firing line, facing downrange
  targets: [
    [-9, 24],
    [7, 19],
    [-3, 8],
    [11, 0],
    [-12, -10],
    [4, -32],
  ],
  targetReset: 4, // s a knocked-down target lies before it pops back up
  dummy: { x: 0, z: -18, facing: 0, hp: 400 },
  dummyRegen: 4, // s without a hit before the dummy heals (it heals fully in 1 s)
  dummyRespawn: 3, // s after it is destroyed
  dpsWindow: 5, // s the DPS meter averages over
}

// Where tanks start. facing: yaw of the hull's front (+Z model axis), PI = toward -Z.
export const SPAWNS = {
  player: { x: 0, z: 48, facing: Math.PI },
  bots: [
    { x: 0, z: -48, facing: 0 },
    { x: -32, z: -40, facing: 0.4 },
    { x: 32, z: -40, facing: -0.4 },
  ],
}

// --- Collision groups (physics.js) --------------------------------------------
// Rapier InteractionGroups = (membership << 16) | filter.
export const GROUPS = {
  STATIC: 0x0001,
  TANK: 0x0002,
  DEBRIS: 0x0004,
  QUERY: 0x0008,
  HITBOX: 0x0010, // shell-only hit volumes (the tracks): seen by shot rays, never by physics contacts
}

// --- Tank (tank.js) ---------------------------------------------------------------
// A dynamic Rapier body held up by raycast spring-damper suspension (one ray per
// road wheel). Drive and grip are applied at each wheel's contact patch, so the
// hull squats when it pulls away, dives when it brakes and rolls in turns.
export const TANK = {
  mass: 30,
  hull: { hx: 1.6, hy: 0.42, hz: 2.6 }, // collider half extents round the body origin
  turret: { hx: 1.05, hy: 0.36, hz: 1.15, y: 0.78, z: -0.3 }, // second collider (so shells hit it)
  comY: -0.55, // centre of mass below the hull centre: low and wide, like a real tank
  inertia: { x: 125, y: 160, z: 80 }, // principal angular inertia (pitch, yaw, roll)
  wheelsPerSide: 5,
  wheelX: 1.42, // m from the centreline to each track
  wheelZ: [1.75, 0.88, 0, -0.88, -1.75], // road wheel stations, front to back
  rayY: -0.1, // suspension ray origin (hull local)
  restLength: 0.58, // spring length at rest (ray origin to wheel centre)
  wheelRadius: 0.36,
  springHz: 1.8, // natural frequency of the sprung hull
  dampingRatio: 0.42, // < 1 so it settles with one soft overshoot
  antiRoll: 0.6, // torsion-bar coupling of each left/right wheel pair (x spring rate)
  bumpStop: 0.06, // m of travel left before the hard stop kicks in
  maxSpeed: 14, // m/s forward
  reverseSpeed: 8,
  accel: 15, // m/s^2 at the tracks
  brake: 30,
  coast: 5, // rolling resistance with no throttle
  turnRate: 1.9, // rad/s of pivot steering
  turnAccel: 9, // rad/s^2
  lateralGrip: 1.05, // friction coefficient sideways (tracks resist sliding hard)
  driveLever: 0.65, // fraction of the ground-to-centre-of-mass lever the drive force acts on (squat / dive)
  gripLever: 0.5, // same for side grip (lean in turns)
  driveGrip: 1.2,
  airYaw: 0.15, // fraction of steering that still works off the ground
  linearDamping: 0.04,
  angularDamping: 0.6,
  jumpSpeed: 9.5, // m/s added straight up the hull's up axis
  jumpCooldown: 3,
  jumpPitch: 0.22, // rad/s nose-up kick on take-off
  airAttitude: 2.2, // 1/s decay of pitch/roll spin while airborne
  dashSpeed: 15, // m/s added along the stick (or sideways)
  dashCooldown: 2.5,
  dashSlip: 0.35, // s of reduced grip after a dash so it slides
  boost: { speed: 1.7, accel: 1.9, duration: 4, cooldown: 11 },
  hp: 100,
  turretTraverse: rad(150), // rad/s
  elevMin: rad(-9),
  elevMax: rad(22),
  elevRate: rad(60),
  selfRight: { delay: 1.1, torque: 70 }, // flipped for this long -> it rights itself
  maxTumble: 2.4, // rad/s cap on pitch/roll spin while alive
  assistTilt: 0.7, // rad (~40 deg): past this a gentle torque eases the hull back down
  assistRate: 9,
  killY: -10,
}

// --- Weapons (weapons.js) --------------------------------------------------------
// Every weapon is data: what it does is chosen by these fields, never by its id.
//   slot: 'main' | 'secondary' (which hotbar slot / loadout entry it goes in)
//   kind: how a round flies: 'shell' (ballistic, aimed straight) | 'lob' (mortar arc to
//         the aimed spot, lobAim.js preview)
//   damageType: how armour takes it (damage.js): 'kinetic' (ricochets, penetrates, knocks
//         parts off) | 'fire' (no ricochet, scorch + flames on the hull)
//   mount: which gun on the turret shows while it is selected: 'barrel' | 'launcher'
//   (its slot's upgrade line, UPGRADES.lines main / secondary, scales it and sets its Mk tier)
//   icon: hotbar icon (hud.js ICON); sound: audio.js function fired with it
//   impact: 'blast' (explosion fx) | 'pools' (napalm burst + burning pools)
//   kind also: 'rocket' (flies straight under thrust, rocket look + exhaust trail; `spreadDeg`
//         jitter) | 'missile' (a rocket that steers onto `tank.lockTarget` at `turnRate`
//         rad/s) | 'mine' (dropped behind the hull; arms after `armTime`, blows up when an
//         enemy comes within `triggerRadius`; at most `maxMines` each, `mineLife` s)
//   lockOn: holding the trigger (`charge` s) locks onto the enemy nearest the aim inside
//         `lockCone` rad / `lockRange` m; chargeFirst: only the magazine's first round charges
//   mount also 'none' (the barrel stays up: mines drop from the hull); blastScale: explosion size
//   botRange: [min, max] m at which bots switch to this secondary (default BOTS.napalmRange)
//   kind also: 'pellets' (`pellets` shells in a `spreadDeg` cone) | 'beam' (hold to charge for
//         `charge` s, then an instant ray to `range` that passes through up to `pierce`
//         tanks, each one after the first taking `pierceFalloff` x)
//   damageType also: 'energy' (never ricochets, ignores slope, penetrates) | 'explosive'
//         (rockets, mines: never ricochets, ignores slope, hits the deck harder)
//   interval: s between shots inside a magazine (rapid fire); twin: alternate two barrels
//   caliber: 'small' (smaller holes, no parts knocked off per round); shellScale: round size
//   muzzle: barrel length to the muzzle (m); impact also 'spark' (small hit, no explosion)
//   trail: 'smoke' | 'fire' | 'none' (fx.shellTrail); flash: muzzle flash s; shake: firer's camera kick
//   Arsenal (shop.js): price (Coins) + wins (Wins needed) to unlock, 0 = everyone's from the
//   start; blurb. Looks (tankKits.js): glow (kit glow colour per Mk tier), baseLook (Mk I is
//   the model's own barrel / launcher), blueFrom (fire burns blue from this Mk tier).
export const WEAPONS = {
  cannon: {
    name: 'Cannon',
    blurb: 'Heavy shell with a splash. Hits hard, reloads slowly.',
    price: 0,
    wins: 0,
    glow: ['#ffffff', '#ffd23f', '#ff8a1f', '#43e6ff', '#c45bff'], // barrel rings / heat
    baseLook: true,
    slot: 'main',
    kind: 'shell',
    damageType: 'kinetic',
    mount: 'barrel',
    icon: 'cannon',
    sound: 'cannonFire',
    impact: 'blast',
    trail: 'smoke',
    flash: 0.07,
    shake: 0.28,
    speed: 115, // m/s muzzle velocity
    gravity: 9.8, // shell drop (the barrel elevates to compensate)
    magazine: 1,
    reload: 1.6,
    damage: 32, // direct hit
    splashRadius: 4.2,
    splashDamage: 16,
    impulse: 85, // into what it hits, at the hit point (direct): a jolt that rocks and twists the hull
    splashImpulse: 75,
    recoil: 70, // impulse back along the barrel at the trunnions: a hard rock back on the springs
    life: 3,
  },
  // --- Main-gun sidegrades (Phase 2 milestone 3): about the cannon's output, played differently.
  autocannon: {
    name: 'Twin Autocannon',
    blurb: 'A fast stream of small shells from two barrels. Hold to fire.',
    price: 4000,
    wins: 3,
    glow: ['#ffd23f', '#ffd23f', '#ff8a1f', '#43e6ff', '#7dff8a'],
    slot: 'main',
    kind: 'shell',
    damageType: 'kinetic',
    caliber: 'small',
    mount: 'barrel',
    icon: 'autocannon',
    sound: 'autocannonFire',
    impact: 'spark',
    trail: 'none',
    flash: 0.04,
    shake: 0.05,
    shellScale: 0.5,
    twin: true,
    muzzle: 3.2,
    speed: 160,
    gravity: 9.8,
    magazine: 12,
    interval: 0.1, // ~10 rounds a second
    reload: 2.0, // after the last shot
    damage: 6.5,
    splashRadius: 0,
    splashDamage: 0,
    impulse: 9,
    splashImpulse: 0,
    recoil: 9,
    life: 2,
  },
  railgun: {
    name: 'Railgun',
    blurb: 'Hold to charge, then an instant beam that pierces tanks and never glances off.',
    price: 15000,
    wins: 16,
    glow: ['#7fe3ff', '#7fe3ff', '#43e6ff', '#c45bff', '#ffffff'],
    slot: 'main',
    kind: 'beam',
    damageType: 'energy',
    mount: 'barrel',
    icon: 'railgun',
    sound: 'railFire',
    impact: 'spark',
    trail: 'none',
    flash: 0.09,
    shake: 0.42,
    muzzle: 3.5,
    speed: 1e4, // instant: bots lead by nothing
    gravity: 0,
    charge: 0.8, // s of holding fire
    range: 320,
    pierce: 3,
    pierceFalloff: 0.7,
    magazine: 1,
    reload: 2.0,
    damage: 56,
    splashRadius: 0,
    splashDamage: 0,
    impulse: 130,
    splashImpulse: 0,
    recoil: 95,
    life: 0,
  },
  flak: {
    name: 'Flak Shotgun',
    blurb: 'A cone of pellets: brutal up close, weak at range.',
    price: 7000,
    wins: 8,
    glow: ['#ff8a1f', '#ff8a1f', '#ff5a3a', '#ff5a3a', '#ffd23f'],
    slot: 'main',
    kind: 'pellets',
    damageType: 'kinetic',
    caliber: 'small',
    mount: 'barrel',
    icon: 'flak',
    sound: 'flakFire',
    impact: 'spark',
    trail: 'none',
    flash: 0.09,
    shake: 0.32,
    shellScale: 0.4,
    muzzle: 2.4,
    pellets: 9,
    spreadDeg: 6,
    speed: 95,
    gravity: 6,
    magazine: 1,
    reload: 2.2,
    damage: 5.5, // per pellet
    splashRadius: 0,
    splashDamage: 0,
    impulse: 11,
    splashImpulse: 0,
    recoil: 75,
    life: 0.5, // ~45 m: it is a short-range gun
  },
  napalm: {
    name: 'Napalm',
    blurb: 'Lobbed canister that leaves burning pools. Area denial.',
    price: 0,
    wins: 0,
    glow: ['#ff8a1f', '#ff8a1f', '#ff8a1f', '#ff8a1f', '#4aa8ff'],
    baseLook: true,
    blueFrom: 4,
    slot: 'secondary',
    kind: 'lob',
    damageType: 'fire',
    mount: 'launcher',
    icon: 'napalm',
    sound: 'napalmLaunch',
    impact: 'pools',
    trail: 'fire',
    flash: 0.04,
    shake: 0.12,
    // A lobbed mortar round: it flies a high arc to the aimed spot (shown as a dotted arc
    // and a red landing circle), clamped to [minRange, maxRange].
    speed: 52, // only used by the bots' lead estimate
    gravity: 20,
    minRange: 6,
    maxRange: 48,
    minApex: 3, // m above the launcher at the top of the arc...
    apexPerMeter: 0.15, // ...plus this much per metre of range
    elevMin: rad(8), // the launcher's own elevation limits
    elevMax: rad(72),
    muzzle: 1.35, // launcher length from the gun pivot
    magazine: 1,
    reload: 7,
    damage: 10,
    splashRadius: 3,
    splashDamage: 6,
    impulse: 25,
    splashImpulse: 22,
    recoil: 26,
    life: 8,
    puddles: 6, // burning pools splashed round the impact
    spread: 3.6,
    puddleRadius: 2.6,
    burnTime: 6,
    dps: 15,
  },
  // --- Secondary sidegrades (Phase 2 milestone 4) ---
  rocketPod: {
    name: 'Rocket Pod',
    blurb: 'A salvo of six unguided rockets. Hold to fire them all.',
    price: 5000,
    wins: 5,
    glow: ['#ff8a1f', '#ff8a1f', '#ffd23f', '#ffd23f', '#ff4a3a'],
    slot: 'secondary',
    kind: 'rocket',
    damageType: 'explosive',
    mount: 'launcher',
    icon: 'rocketPod',
    sound: 'rocketLaunch',
    impact: 'blast',
    blastScale: 0.5,
    trail: 'rocket',
    flash: 0.05,
    shake: 0.1,
    muzzle: 1.4,
    speed: 75,
    gravity: 2,
    spreadDeg: 1.8,
    magazine: 6,
    interval: 0.09,
    reload: 6,
    damage: 13,
    splashRadius: 2.6,
    splashDamage: 7,
    impulse: 28,
    splashImpulse: 26,
    recoil: 10,
    life: 2.2,
    botRange: [14, 55],
  },
  homing: {
    name: 'Homing Missiles',
    blurb: 'Hold to lock onto a tank, then two missiles curve onto it.',
    price: 9000,
    wins: 10,
    glow: ['#ff4a3a', '#ff4a3a', '#ff4a3a', '#ff6ad5', '#ffffff'],
    slot: 'secondary',
    kind: 'missile',
    damageType: 'explosive',
    mount: 'launcher',
    icon: 'homing',
    sound: 'missileLaunch',
    chargeSound: 'lockOn',
    impact: 'blast',
    blastScale: 0.7,
    trail: 'rocket',
    flash: 0.05,
    shake: 0.14,
    muzzle: 1.4,
    lockOn: true,
    chargeFirst: true,
    charge: 0.8,
    lockCone: 0.35, // rad either side of the aim
    lockRange: 140,
    turnRate: 2.6,
    speed: 52,
    gravity: 0,
    magazine: 2,
    interval: 0.28,
    reload: 7,
    damage: 26,
    splashRadius: 3,
    splashDamage: 10,
    impulse: 45,
    splashImpulse: 40,
    recoil: 14,
    life: 5,
    botRange: [18, 110],
  },
  mines: {
    name: 'Mine Layer',
    blurb: 'Drops mines behind you. They arm in a second and blow up under chasers.',
    price: 6500,
    wins: 7,
    glow: ['#ffd23f', '#ffd23f', '#ff8a1f', '#ff4a3a', '#ff4a3a'],
    slot: 'secondary',
    kind: 'mine',
    damageType: 'explosive',
    mount: 'none',
    icon: 'mines',
    sound: 'mineDrop',
    impact: 'blast',
    blastScale: 0.85,
    trail: 'none',
    flash: 0,
    shake: 0.04,
    muzzle: 0,
    speed: 0,
    gravity: 0,
    magazine: 3,
    interval: 0.4,
    reload: 8,
    damage: 0,
    splashRadius: 3.6,
    splashDamage: 42,
    impulse: 0,
    splashImpulse: 150, // throws the tank up
    recoil: 0,
    life: 0,
    armTime: 1,
    triggerRadius: 2.8,
    maxMines: 6,
    mineLife: 30,
    botRange: [0, 22],
  },
  // --- Support (Phase 2 milestone 5): slot 'support', the Drone Hangar. Not fired with the
  // trigger: support.js runs them, and the Support button (R / its hotbar slot) triggers
  // the active part: role 'attack' (a drone that orbits and zaps the nearest enemy every
  // `interval` s within `range`; active: `rateBoost` x fire rate for `duration` s),
  // 'repair' (active: heals `heal` x max armour over `duration` s), 'shield' (active: a
  // bubble that soaks `absorb` damage for `duration` s). `cooldown` s between uses.
  attackDrone: {
    name: 'Attack Drone',
    blurb: 'Orbits your tank and zaps the nearest enemy. Press Support for a burst of rapid fire.',
    price: 6000,
    wins: 4,
    glow: ['#ff4a3a', '#ff4a3a', '#ff8a1f', '#ff8a1f', '#ffd23f'],
    slot: 'support',
    kind: 'support',
    role: 'attack',
    damageType: 'energy',
    caliber: 'small',
    mount: 'none',
    icon: 'attackDrone',
    sound: null,
    impact: 'spark',
    trail: 'none',
    damage: 4,
    interval: 0.6,
    range: 45,
    rateBoost: 2.5,
    duration: 5,
    cooldown: 18,
    magazine: 1,
    reload: 1,
    speed: 0,
    gravity: 0,
    life: 0,
    muzzle: 0,
    splashRadius: 0,
    splashDamage: 0,
    impulse: 4,
    splashImpulse: 0,
    recoil: 0,
  },
  repairDrone: {
    name: 'Repair Drone',
    blurb: 'Press Support: it patches your armour back up over a few seconds.',
    price: 5000,
    wins: 6,
    glow: ['#5be37b', '#5be37b', '#7dff8a', '#7dff8a', '#c8ff5a'],
    slot: 'support',
    kind: 'support',
    role: 'repair',
    damageType: 'energy',
    mount: 'none',
    icon: 'repairDrone',
    sound: null,
    impact: 'spark',
    trail: 'none',
    damage: 0,
    heal: 0.3, // of max armour
    duration: 4,
    cooldown: 22,
    magazine: 1,
    reload: 1,
    speed: 0,
    gravity: 0,
    life: 0,
    muzzle: 0,
    splashRadius: 0,
    splashDamage: 0,
    impulse: 0,
    splashImpulse: 0,
    recoil: 0,
  },
  shield: {
    name: 'Shield Bubble',
    blurb: 'Press Support: a bubble soaks up incoming damage for a few seconds.',
    price: 8000,
    wins: 12,
    glow: ['#43e6ff', '#43e6ff', '#7fe3ff', '#7fe3ff', '#c45bff'],
    slot: 'support',
    kind: 'support',
    role: 'shield',
    damageType: 'energy',
    mount: 'none',
    icon: 'shield',
    sound: null,
    impact: 'spark',
    trail: 'none',
    damage: 0,
    absorb: 60,
    duration: 4,
    cooldown: 20,
    magazine: 1,
    reload: 1,
    speed: 0,
    gravity: 0,
    life: 0,
    muzzle: 0,
    splashRadius: 0,
    splashDamage: 0,
    impulse: 0,
    splashImpulse: 0,
    recoil: 0,
  },
}

// Weapon slots, in hotbar order (keys 1, 2; the Speed boost is slot 3), and what every
// tank carries unless told otherwise (tank.loadout).
export const SLOTS = ['main', 'secondary']
// support: a Drone Hangar item (WEAPONS slot 'support'), null = none (nobody starts with one).
export const DEFAULT_LOADOUT = { main: 'cannon', secondary: 'napalm', support: null }
// Arsenal teasers: weapons still to come, shown greyed out ("Coming soon") per slot.
// Remove an entry when its weapon lands in WEAPONS.
export const COMING_WEAPONS = {
  main: [],
  secondary: [],
}

// --- Bots (bots.js) ------------------------------------------------------------------
// Difficulty grows each round: aim error shrinks, reactions quicken.
export const BOTS = {
  roundsPerExtraBot: 3, // round 1-2: one bot, 3-5: two, 6+: three
  maxBots: 3,
  preferredRange: [22, 38],
  aimError: { start: 3.6, end: 0.8, rounds: 8 }, // m of random miss at the target
  reaction: { start: 0.55, end: 0.18, rounds: 8 }, // s before a dodge
  dodgeChance: { start: 0.25, end: 0.65, rounds: 8 },
  napalmRange: [12, 34],
  hp: 100,
  colors: { hull: '#9a6b4a', dark: '#6e4a33', light: '#b98a63' },
  flag: ['#8a2a22', '#1d1d1d', '#ffd23f'],
}

// --- Bot types (Phase 2 milestone 6: loadout.js duelLineup, bots.js, game.js) ----------
// Each duel bot is one of these. A type is a loadout, multipliers on its armour (`hp`) and
// driving (`drive`: any loadout.js DRIVE_KEYS), how it fights (`range` = the distance it
// keeps [near, far], `dodge` = extra dodge chance, `rush` = boosts in when far) and a paint.
// Its weapon damage is then scaled so its Power matches a standard (soldier) bot of the same
// duel level: types change how a duel plays, not how hard it is (the economy sim's tuning
// holds). `from` = first duel level it can appear at (that duel introduces it: it is bot 1
// and the intro banner says so), `weight` = how often it is picked after that.
export const BOT_TYPES = {
  soldier: {
    name: 'Soldier',
    blurb: 'Cannon and napalm',
    from: 1,
    huntFrom: 1,
    weight: 2,
    loadout: { main: 'cannon', secondary: 'napalm', support: null },
    hp: 1,
    drive: {},
    range: [22, 38],
    paint: { hull: '#9a6b4a', dark: '#6e4a33', light: '#b98a63', flag: ['#8a2a22', '#1d1d1d', '#ffd23f'] },
  },
  scout: {
    name: 'Scout',
    blurb: 'Fast and fragile. Drops mines',
    from: 3,
    huntFrom: 1,
    weight: 2,
    loadout: { main: 'autocannon', secondary: 'mines', support: null },
    hp: 0.7,
    drive: { maxSpeed: 1.3, accel: 1.3, turnRate: 1.25, turnAccel: 1.25, dashCooldown: 0.7 },
    range: [10, 24],
    dodge: 0.15,
    paint: { hull: '#d9b23a', dark: '#9c7c1c', light: '#ecd070', flag: ['#1d1d1d', '#d9b23a', '#ff4a3a'] },
  },
  brawler: {
    name: 'Brawler',
    blurb: 'Tough. Charges in with a flak shotgun',
    from: 5,
    huntFrom: 2,
    weight: 2,
    loadout: { main: 'flak', secondary: 'napalm', support: null },
    hp: 1.4,
    drive: { maxSpeed: 0.95, turnRate: 0.95 },
    range: [5, 14],
    rush: true,
    paint: { hull: '#b8552c', dark: '#7c3417', light: '#d4784a', flag: ['#1d1d1d', '#ff9f1c', '#ffffff'] },
  },
  artillery: {
    name: 'Artillery',
    blurb: 'Hangs back. Railgun and homing missiles',
    from: 8,
    huntFrom: 3,
    weight: 1,
    loadout: { main: 'railgun', secondary: 'homing', support: null },
    hp: 0.85,
    drive: { maxSpeed: 0.9 },
    range: [42, 62],
    paint: { hull: '#c9b48a', dark: '#8f7c58', light: '#e0d2b0', flag: ['#4a3a22', '#c9b48a', '#ffffff'] },
  },
  carrier: {
    name: 'Drone Carrier',
    blurb: 'Rocket salvos and an attack drone',
    from: 11,
    huntFrom: 4,
    weight: 1,
    loadout: { main: 'cannon', secondary: 'rocketPod', support: 'attackDrone' },
    hp: 1,
    drive: {},
    range: [26, 42],
    paint: { hull: '#3a5578', dark: '#24364f', light: '#5a7aa0', flag: ['#24364f', '#ff4a3a', '#ffffff'] },
  },
  shield: {
    name: 'Shield Tank',
    blurb: 'Raises a shield bubble under fire',
    from: 14,
    huntFrom: 6,
    weight: 1,
    loadout: { main: 'autocannon', secondary: 'napalm', support: 'shield' },
    hp: 1.15,
    drive: { maxSpeed: 0.9 },
    range: [16, 30],
    paint: { hull: '#2f8a8a', dark: '#1d5c5c', light: '#4fb0ae', flag: ['#1d5c5c', '#43e6ff', '#ffffff'] },
  },
}

// --- The boss (Phase 2 milestone 6) ----------------------------------------------------
// Every `every`th duel level is a boss duel: the Warlord alone, in Mk V kits + boss armour.
// It has `hp` x the armour of that level's whole team added up and `damage` x one of its bots',
// tuned with tools/economy-sim.mjs to be about as hard as the levels round it. Phases by armour left (`phases`,
// fractions): each new phase raises its shield bubble (soaks `shieldShare` x max armour) with
// a banner; the last one enrages it (`rage`: reload / speed multipliers, red glow). Winning
// the duel pays `reward` x the level's duel reward.
export const BOSS = {
  every: 5,
  name: 'Warlord',
  hp: 0.7,
  damage: 1.2,
  loadout: { main: 'cannon', secondary: 'rocketPod', support: 'shield' },
  drive: { maxSpeed: 0.85, turnRate: 0.85, turretTraverse: 0.8 },
  range: [18, 34],
  phases: [0.66, 0.33],
  shieldShare: 0.15,
  rage: { reload: 0.65, interval: 0.75, maxSpeed: 1.2 },
  reward: 2,
  paint: { hull: '#2c2c33', dark: '#17171c', light: '#4a4a55', flag: ['#17171c', '#e2b33c', '#ff3a2a'] },
}

// --- Bot Hunt (Phase 2 milestone 7: scrapyard.js, hunt.js, loadout.js huntWave) --------
// Stages of 3 waves in the Scrapyard (its own area, 1000 m west of the arena). Bots drive
// in through the gates, at most `maxAlive` at a time (the rest wait their turn). Between
// waves a repair crate drops (`crateHeal` x max armour); one revive per stage. Every
// `bossEvery`th stage's last wave is the Warlord (+ `bossEscorts`), who calls in
// `bossSummon` Scouts when his first shield goes up. Stages unlock in order; any unlocked
// one can be replayed. A stage's bots: a base bot x `start` x `growth`^(stage-1) armour and
// damage, shaped per type like duels (same Power as a soldier); types appear from their
// BOT_TYPES `huntFrom` stage. Pay: `reward.stage` x `reward.growth`^(stage-1) for a clear,
// `reward.kill` x that x the type's `bounty` per kill, `reward.wave` x it per wave, a lost
// stage pays its kills + waves only; the boss drops `reward.boss` x it. Stars: cleared /
// no revive / under par (`par` s per bot). The first clear of a stage = +1 Win.
export const HUNT = {
  origin: { x: -1000, z: 0 },
  half: 52, // half the yard's side, m
  wallBlock: 9, // m: the perimeter colliders' height (a jump can't clear them)
  waves: [2, 3, 4], // bots per wave; waves 2 and 3 get +1 every `growWaves` stages (max 6)
  growWaves: 6,
  maxAlive: 3, // bot tanks in play at once (the pool: game.js botTanks)
  spawnGap: 2.2, // s between two bots coming through the gates
  breakTime: 7, // s between waves
  start: 0.45,
  growth: 1.07,
  bossEvery: 5,
  bossHp: 2.0, // x a soldier of that stage
  bossDamage: 1.2,
  bossEscorts: 1,
  bossSummon: 2,
  crateHeal: 0.3,
  revive: { hp: 0.6, delay: 2.4 },
  par: 14, // s per bot in the stage
  reward: { stage: 70, growth: 1.075, kill: 0.07, wave: 0.08, boss: 0.4 },
  bounty: { soldier: 1, scout: 0.8, brawler: 1.2, artillery: 1.1, carrier: 1.3, shield: 1.4, boss: 3 },
  firstClearWins: 1,
  // Launch Pad: a stage's enemy Power = one of its soldiers' x (base + perStage x S, at most max):
  // fitted to the sim's 50% clear points (tools/economy-sim.mjs --huntTable).
  powerK: { base: 1.25, perStage: 0.19, max: 3 },
  // Local layout (m, round the origin; +Z = south, where the player starts).
  playerSpawn: { x: 0, z: 40, facing: Math.PI },
  gates: [
    { x: 0, z: -52, dir: 0 }, // north (dir: the way in, radians as tank facing)
    { x: -52, z: -12, dir: Math.PI / 2 },
    { x: 52, z: -12, dir: -Math.PI / 2 },
  ],
  crate: { x: 0, z: 8 },
}

// --- Bot scaling per duel level (loadout.js botStats / botTiers / game.js) -------------
// A level-L bot has growth^(L-1) x the base armour, cannon damage and napalm damage
// (its driving and aim come from BOTS above), and wears every upgrade line at
// Mk floor((L-1)/levelsPerTier) + 1, so tougher enemies look tougher.
// Tuned with tools/economy-sim.mjs (Phase 1 step 7): with replays a typical player
// pushes the top level at ~45-60% and farms a few levels lower at ~85-95%.
export const BOT_SCALING = {
  growth: 1.065,
  // Each extra bot in a duel (BOTS.roundsPerExtraBot) multiplies every bot's armour and
  // damage by this, so going from 1 to 2 to 3 bots is a step up, not a wall.
  perExtraBot: 0.6,
  // A duel's team threat for the Launch Pad odds: one bot's Power x this, by bot count
  // (from tools/economy-sim.mjs --table: the Power ratio at a 50% win chance).
  teamPower: [1, 1.4, 2.3],
  levelsPerTier: 4, // duels 1-4 Mk I, 5-8 Mk II ... 17+ Mk V
}

// --- Paint schemes (tankKits.js setPaint, profile.js) -------------------------------------
// Cosmetic only: hull colours and the antenna flag ([main, band, star]). Bought with
// Coins in the Paint Shop (never premium currency); olive is everyone's from the start.
export const PAINTS = {
  olive: { name: 'Olive Drab', cost: 0, hull: '#6f8f63', dark: '#4f6a46', light: '#86a678', flag: ['#2f6b3a', '#f2c230', '#ffffff'] },
  desert: { name: 'Desert Storm', cost: 800, hull: '#c9a46a', dark: '#9a7a48', light: '#dcc08c', flag: ['#c0392b', '#f5deb3', '#ffffff'] },
  arctic: { name: 'Arctic', cost: 1500, hull: '#dfe6ec', dark: '#9aa7b4', light: '#f4f8fb', flag: ['#2a6fb5', '#ffffff', '#bfe3ff'] },
  nightops: { name: 'Night Ops', cost: 2500, hull: '#3a4252', dark: '#232833', light: '#566078', flag: ['#111418', '#43e6ff', '#43e6ff'] },
  crimson: { name: 'Crimson', cost: 4000, hull: '#b33a32', dark: '#7d2420', light: '#d4574c', flag: ['#1d1d1d', '#e8b923', '#ff4a3a'] },
  jungle: { name: 'Jungle', cost: 6000, hull: '#3f7a3a', dark: '#2a5526', light: '#7fb04a', flag: ['#1f4a1c', '#ff9f1c', '#ffe066'] },
  royal: { name: 'Royal Gold', cost: 12000, hull: '#e2b33c', dark: '#a87a16', light: '#f6d77a', flag: ['#5b2a86', '#e2b33c', '#ffffff'] },
  // Video-only paints: earned with Boxity video items (backend videoRewards.ts), never bought.
  videogold: { name: 'Golden Tank', cost: 0, video: true, hull: '#f0c030', dark: '#b8860b', light: '#ffe680', flag: ['#7a4a00', '#fff2a8', '#ffffff'] },
  platinum: { name: 'Platinum', cost: 0, video: true, hull: '#cfd8e3', dark: '#8896a8', light: '#f4f8ff', flag: ['#3a4a66', '#9fe8ff', '#ffffff'] },
}
export const DEFAULT_PAINT = 'olive'

// --- Upgrade tier looks (tankKits.js, weapons.js) -----------------------------------------
// Per Mk tier (I..V): the cannon's tracer + muzzle flash + barrel glow (HDR, toneMapped off
// for the tracer), the napalm flame (Mk V burns blue), the armour/tracks glow, the engine's
// afterburner. Index = tier (0 = Mk I).
export const TIER_LOOK = {
  tracer: [
    { shell: [3, 2.7, 2.2], glow: [1.2, 1.05, 0.8], flash: [4, 3.4, 2.6] }, // white
    { shell: [3.2, 2.7, 0.5], glow: [1.6, 1.3, 0.15], flash: [4, 3.2, 0.8] }, // yellow
    { shell: [3.2, 1.6, 0.4], glow: [1.7, 0.7, 0.15], flash: [4, 2.2, 0.8] }, // orange
    { shell: [0.7, 2.6, 3.4], glow: [0.25, 1.2, 1.9], flash: [1.6, 3.2, 4.2] }, // cyan
    { shell: [2.4, 0.8, 3.6], glow: [1.3, 0.35, 2], flash: [3.2, 1.4, 4.4] }, // purple
  ],
  armourGlow: '#43e6ff', // (weapon glows: WEAPONS[id].glow, blue fire: WEAPONS[id].blueFrom)
  engineGlow: ['#ff8a1f', '#ff8a1f', '#ff8a1f', '#ff8a1f', '#4aa8ff'],
}

// --- Effects (fx.js) ---------------------------------------------------------------
// --- Hit-location damage (damage.js) ---------------------------------------------------
// Where a round lands decides what it does. Every direct hit is traced onto the tank's real
// (visual) armour; the zone sets a damage multiplier, the surface slope can bounce it off,
// and each zone wears down a component with its own gameplay effect and look.
export const DAMAGE = {
  // Damage multiplier per zone (x the round's damage, then x the slope factor below).
  zones: {
    front: 1.0, // sloped glacis: often glancing or ricochets
    side: 1.1,
    rear: 1.3, // engine compartment: weak spot
    deck: 1.15,
    tracks: 0.9, // wheels/track take it, but the side's drive suffers
    mantlet: 0.85, // thick gun shield
    turret: 1.05, // turret cheeks / sides
    turretTop: 1.2,
    ammo: 1.35, // turret bustle: ammo rack
    gun: 0.8, // the barrel itself
  },
  // Slope: cos(impact angle) below `ricochetCos` bounces off (zones listed in `canRicochet`).
  ricochetCos: 0.2,
  ricochetMult: 0.3,
  // Between ricochet and square-on, a glancing hit does angleMin..1 of the damage.
  angleMin: 0.78,
  angleFullCos: 0.65,
  canRicochet: ['front', 'side', 'mantlet', 'turret', 'deck'],
  // Component wear per point of damage dealt to it (0..1 = healthy..wrecked).
  wearPerDamage: { engine: 1 / 70, tracks: 1 / 55, turretRing: 1 / 65, gun: 1 / 50, ammo: 1 / 60 },
  // What a wrecked component (wear 1) costs; scales linearly with wear.
  engineSpeed: 0.32, // top speed and acceleration lost
  trackDrive: 0.45, // drive on that side lost (the tank pulls toward it)
  turretTraverse: 0.5, // traverse speed lost
  gunSpread: 0.045, // rad of dispersion added to every shot
  // Burning engine: starts once engine wear passes this, deals dps for `burnTime` s.
  engineFireAt: 0.8,
  engineFireDps: 2.5,
  engineFireTime: 6,
  // Ammo rack cook-off: once ammo wear passes this, one blow-out (bonus damage, fire jets).
  cookOffAt: 0.85, // about two solid hits on the bustle
  cookOffDamage: 8,
  // A road wheel hit twice is knocked off.
  wheelHitsToLose: 2,
  // Decals (bullet holes, gouges, soot) per tank, in one shared instanced draw.
  decalsPerTank: 16,
  holeHeat: 3.5, // s a fresh hole glows
  holeSmoke: 7, // s a fresh hole smoulders
  maxTanks: 6,
}

export const FX = {
  maxSmoke: 900, // particles (scaled by the preset's particles)
  maxFire: 700,
  maxDebris: 28,
  maxScorch: 40,
  maxTrackMarks: 700,
  trackMarkSpacing: 0.55,
  shakeDecay: 1.6, // trauma per second
}

// --- Duel rules (game.js) ----------------------------------------------------------------
// A duel is a match: first to `pointsToWin` round wins. Each round has a timer; when it
// runs out, the side with more health (as a fraction) takes the round.
export const MATCH = {
  pointsToWin: 3,
  roundTime: 180, // s
}

// --- Game server (net.js) ------------------------------------------------------------
// Colyseus room "world" of Tank-duels-backend: the player's save lives ONLY there (the browser keeps
// nothing). On Bloxity the SDK resolves the endpoint; locally set
// VITE_SERVER_URL (e.g. ws://localhost:2567), otherwise the game plays with progress that lasts the page.
export const NET = {
  serverUrl: import.meta.env?.VITE_SERVER_URL || '',
  saveDebounce: 2, // s after the last change before a save is sent
  saveMaxWait: 10, // s: a steady stream of changes is still saved this often
  loadWait: 6, // s the first screen waits for the server's save before playing on the local one
  ffaSpawnWait: 8, // s after `ffaJoin` for the server's first spawn before giving up (back to the Hub)
}

// --- Shared Hub (remotePlayers.js, net.js) ---------------------------------------------
// The other players in the room are drawn in the Hub as tanks (their paint, Mk kits, guns, Bloxity crew,
// emotes and chat). Visual only: no physics, no damage. `maxShown` per graphics preset = the nearest N.
export const HUB_PRESENCE = {
  poseHz: 10, // own pose updates sent per second while in the Hub
  delayMs: 140, // remote tanks are drawn this far in the past, between two received poses
  maxShown: { Low: 3, Medium: 4, High: 8, Ultra: 12 }, // each remote tank costs ~46 draw calls up close (measured)
  crewRange: 32, // m: a remote crew (7 draw calls) hides beyond this
  wheelLodRange: 35, // m: beyond this a remote tank's wheels are one merged mesh
  labelRange: 60, // m: name tags hide beyond this
}

// --- Free-for-All (ffa.js; the server's constants.ts FFA owns the rules) ---------------------------
// A drop-in respawn deathmatch in the arena: one arena per Hub room, join and leave whenever. The server
// owns armour, deaths, kills, spawn points and spawn protection; this client simulates only its own tank,
// reports its hits and draws the others as solid kinematic tanks from their poses.
export const FFA = {
  spawnRing: 46, // = server FFA.spawnRing (where you wait until the server spawns you)
  respawnDelay: 3, // s = server FFA.respawnMs / 1000 (outside Boxity the respawn is asked for after this)
  safeTime: 2, // s = server FFA.safeMs / 1000: spawn protection (ends early when you land a hit)
  maxShown: 10, // nearest other tanks drawn (and solid) at once; each costs ~47 draw calls
  poseHz: 15, // own pose sent per second in the arena (the Hub sends 10)
  delayMs: 120, // other tanks are drawn this far in the past, eased between received poses
  hitFlushMs: 100, // hits on one tank are summed and sent at most this often
  // Pay (Coins and Wins only), as shares of duelReward(your top duel level), paid on the spot: `kill` per
  // tank destroyed; `streaks[n]` extra at the n-th kill without dying; `upsetBonus` extra for a tank with
  // over `upset` x your Power; +winWins Win every `winEvery` kills in one visit.
  pay: { kill: 0.3, streaks: { 3: 0.5, 5: 1, 10: 2 }, upset: 1.25, upsetBonus: 0.3, winEvery: 10, winWins: 1 },
  // Support items whose active part would change armour on this client only (the server owns it):
  // not usable in a match.
  blockedSupport: ['repair', 'shield'],
}

// --- Game flow (game.js) -------------------------------------------------------------
export const GAME = {
  respawnDelay: 3.2, // s from being destroyed to the next round attempt
  roundIntro: 2.2,
  roundOutro: 3.5,
}

// --- Economy (profile.js, game.js) ---------------------------------------------------
// Coins are the only spendable currency, earned by playing and never sold for premium
// currency (see the parent CLAUDE.md). Wins are rank: they gate the Mk tiers.
// Every duel payout scales with the duel level L: duelReward(L) = duelWin * growth^(L-1).
export const ECONOMY = {
  duelWin: 40, // coins for winning a level-1 duel
  growth: 1.06, // per duel level (tuned with tools/economy-sim.mjs: ~10-13 h to max every line)
  kill: 0.15, // per enemy tank you destroy, as a share of duelReward(L)
  roundWin: 0.1, // per round you take, same
  lossShare: 0.3, // a lost duel still pays this share of duelReward(L) (plus its kills/rounds)
  tutorialReward: 300, // finishing (or skipping) boot camp, once: enough for a first upgrade
  maxCoins: 1e12, // save bound
}

// --- Upgrades (loadout.js, profile.js) -------------------------------------------------
// Each line has levels 1..maxLevel (level 1 = the base tank, owned from the start),
// grouped in Mk tiers of levelsPerTier. Buying level n+1 costs
// baseCost * costGrowth^(n-1); entering a new tier also needs tierWins[tier] Wins.
// stats: path in tank.stats -> multiplier per level above 1 (value * k^(level-1)).
// perTier: path -> amount added per Mk tier above Mk I (whole numbers, e.g. pools).
// Slot lines (slot: 'main' | 'secondary') use weaponStats / weaponPerTier instead: field
// names applied to every weapon of that slot that has the field.
export const UPGRADES = {
  maxLevel: 25,
  levelsPerTier: 5, // Mk I = 1-5, Mk II = 6-10 ... Mk V = 21-25
  tierNames: ['Mk I', 'Mk II', 'Mk III', 'Mk IV', 'Mk V'],
  tierWins: [0, 3, 8, 16, 25], // Wins (every duel won, replays too) needed to buy into Mk I..V
  costGrowth: 1.1,
  lines: {
    armour: {
      name: 'Armour',
      stall: 'garage',
      baseCost: 260,
      stats: { hp: 1.045 },
    },
    engine: {
      name: 'Engine',
      stall: 'garage',
      baseCost: 220,
      stats: { maxSpeed: 1.01, reverseSpeed: 1.01, accel: 1.02, 'boost.cooldown': 0.985 },
    },
    tracks: {
      name: 'Tracks',
      stall: 'garage',
      baseCost: 200,
      stats: { turnRate: 1.012, turnAccel: 1.012, lateralGrip: 1.005, dashCooldown: 0.985, jumpCooldown: 0.985 },
    },
    // Slot lines: they scale every weapon of their `slot` (whichever is equipped benefits),
    // each field only where the weapon has it. Saves from before Phase 2 called these
    // 'cannon' / 'napalm' (profile.js migrates).
    main: {
      name: 'Main Gun',
      stall: 'armory',
      baseCost: 310,
      slot: 'main',
      weaponStats: { damage: 1.04, splashDamage: 1.04, reload: 0.985, speed: 1.01 },
    },
    secondary: {
      name: 'Secondary',
      stall: 'rocketBay',
      baseCost: 240,
      slot: 'secondary',
      weaponStats: { dps: 1.04, damage: 1.04, splashDamage: 1.04, reload: 0.98, burnTime: 1.01 },
      weaponPerTier: { puddles: 1 },
    },
    support: {
      name: 'Support',
      stall: 'drones',
      baseCost: 230,
      slot: 'support',
      weaponStats: { damage: 1.04, heal: 1.02, absorb: 1.045, cooldown: 0.985, duration: 1.01 },
    },
  },
}
