// Colyseus link to Tank-duels-backend (room "world"): loads the signed-in player's save from the
// server, pushes every change back (debounced), keeps the leaderboards. Never throws and never
// blocks play: with no server (or an unreachable one) the game runs on an unsaved profile that
// lasts the page (profile.js keeps nothing in the browser). Contract: the backend's CLAUDE.md / src/sanitize.ts.
import { GAME_SLUG, NET } from './config.js'
import { Client, getStateCallbacks } from '@colyseus/sdk'
import { authState, canResolveServer, getPfp, getToken, launchRoomId, locateRoom, playerInRoom, playerJoined, resolveServerEndpoint, subscribeAuth, updateRoom } from './bloxity.js'
import { setKnobs } from './events.js'

export const net = {
  room: null,
  onRoom: null, // fn(room) when a room is joined (remotePlayers.js)
  connected: false,
  hydrated: false, // the server answered with progress / noProgress: saving is allowed
  videoProgress: {}, // item id -> videos watched (server-owned)
  leaderboard: { boards: { wins: [], best: [] }, ranks: { wins: null, best: null } },
  pendingFfa: null, // { room, relayRoomId }: a Free-for-All arena the page was opened into (invite)
}

const boardListeners = new Set()
export function onLeaderboard(fn) {
  boardListeners.add(fn)
  fn(net.leaderboard)
  return () => boardListeners.delete(fn)
}

// --- Identity ----------------------------------------------------------------
// Signed-in players use their Bloxity id; everyone else a per-page guest id (never saved).
// A per-page random id: guests are never saved, so nothing about them is kept in the browser either.
const GUEST = `guest-${Math.random().toString(36).slice(2, 10)}`

function identity() {
  const u = authState.user
  const id = u && (u._id || u.id || u.userId || u.uid)
  const pfp = getPfp()
  const token = getToken() // the server verifies it with Boxity: an id sent by the client is never trusted
  if (!id) return { userId: GUEST, username: authState.guest?.displayName || authState.guest?.username || 'Guest', pfp, token }
  return { userId: String(id), username: String(u.displayName || u.username || u.name || 'Player'), pfp, token }
}

// --- Saving ------------------------------------------------------------------
let profile = null
let settle = () => {}
let lastSaved = ''
let saveTimer = 0
let firstDirty = 0
let sentId = '' // identity the server currently attributes saves to
let canSave = false // false after a serverError: the stored save exists but was not read

const snapshot = () => JSON.stringify(profile.snapshot())
const isGuest = () => sentId.startsWith('guest-')

function send(type, payload) {
  try {
    net.room?.send(type, payload)
  } catch (err) {
    console.warn('[net] send failed', type, err)
  }
}

export function saveNow() {
  clearTimeout(saveTimer)
  saveTimer = 0
  firstDirty = 0
  if (!profile || !net.connected || !net.hydrated || !canSave) return
  const snap = snapshot()
  if (snap === lastSaved) return
  lastSaved = snap
  send('saveProgress', JSON.parse(snap))
}

function scheduleSave() {
  if (!net.connected || !net.hydrated || !canSave) return
  const now = performance.now()
  if (!firstDirty) firstDirty = now
  clearTimeout(saveTimer)
  const wait = Math.min(NET.saveDebounce * 1000, Math.max(0, firstDirty + NET.saveMaxWait * 1000 - now))
  saveTimer = setTimeout(saveNow, wait)
}

// --- Connection --------------------------------------------------------------
let worldInviteId = '' // what Boxity's invites point at while no Free-for-All room overrides it
let ffaInviteId = ''
function attach(room, relayRoomId = '') {
  net.room = room
  net.connected = true
  // Friends' invites and the game page's Join button land in this room (or the Free-for-All being played).
  worldInviteId = relayRoomId ? `${relayRoomId}~${room.roomId}` : room.roomId
  updateRoom(ffaInviteId || worldInviteId)
  room.onMessage('videoProgress', (p) => (net.videoProgress = p && typeof p === 'object' ? p : {}))
  room.onMessage('videoItemResult', (r) => {
    if (r?.ok && r.id) net.videoProgress = { ...net.videoProgress, [r.id]: r.progress ?? 0 }
    const wait = videoWaits.get(r?.id)
    videoWaits.delete(r?.id)
    wait?.(r)
  })
  room.onMessage('knobs', setKnobs) // Boxity events: the server follows them, we apply the values
  watchRoster(room)
  room.onMessage('chat', (m) => chatListeners.forEach((fn) => fn(m)))
  lastPoseKey = ''
  if (presence.look) send('look', presence.look)
  if (presence.avatar !== null) send('setAvatar', { avatar: presence.avatar })
  net.onRoom?.(room)
  room.onMessage('progress', (doc) => {
    net.hydrated = canSave = true
    profile.load(doc) // the server's save wins over the local copy
    lastSaved = snapshot() // what the server holds: don't echo it straight back
    settle()
  })
  room.onMessage('noProgress', () => {
    // New account, guest or no database: the fresh profile (plus anything earned since) is the first save.
    net.hydrated = canSave = true
    lastSaved = ''
    settle()
    if (!isGuest()) saveNow()
  })
  room.onMessage('serverError', () => {
    // The save exists but could not be read: never overwrite it.
    net.hydrated = canSave = false
    settle()
    console.warn('[net] server could not read the saved progress; saving is off for this session')
  })
  room.onMessage('leaderboard', (msg) => {
    net.leaderboard = { boards: { wins: [], best: [], ...msg?.boards }, ranks: { wins: null, best: null, ...msg?.ranks } }
    for (const fn of boardListeners) fn(net.leaderboard)
  })
  room.onLeave(() => {
    if (net.room !== room) return
    net.room = null
    net.connected = net.hydrated = false
    worldInviteId = ''
    updateRoom(ffaInviteId)
    setTimeout(connect, 3000) // keep trying; local play is unaffected meanwhile
  })
}

// Friend "joined you" toasts: Boxity only shows one when the player really is the local user's friend.
function watchRoster(room) {
  try {
    const $ = getStateCallbacks(room)
    const since = performance.now()
    $(room.state).players.onAdd((p, sessionId) => {
      if (sessionId === room.sessionId) return
      const name = p.username
      if (name) (performance.now() - since < 1500 ? playerInRoom : playerJoined)(name)
    })
  } catch (err) {
    console.info('[net] roster callbacks unavailable', err?.message ?? err)
  }
}

// --- Shared Hub presence (the others draw this player's tank) -----------------------------------
const presence = { look: null, avatar: null }
const chatListeners = new Set()
let lastPoseKey = ''
let lastPoseAt = 0
const r2 = (n) => Math.round(n * 100) / 100
const r3 = (n) => Math.round(n * 1000) / 1000
// pose: { x, y, z, qx, qy, qz, qw, turret, gun, speed, area: 'hub' | 'ffa' | '' } ('ffa' = in this Hub
// room's Free-for-All arena: no position, the Launch Pad only counts them); throttled, repeats skipped.
export function sendPose(pose, hz) {
  if (!net.connected) return
  const now = performance.now()
  if (now - lastPoseAt < 1000 / hz) return
  const msg = pose.area === 'hub' ? { x: r2(pose.x), y: r2(pose.y), z: r2(pose.z), qx: r3(pose.qx), qy: r3(pose.qy), qz: r3(pose.qz), qw: r3(pose.qw), turret: r3(pose.turret), gun: r3(pose.gun), speed: r2(pose.speed), area: 'hub' } : { area: pose.area === 'ffa' ? 'ffa' : '' }
  const key = JSON.stringify(msg)
  if (key === lastPoseKey) return
  lastPoseAt = now
  lastPoseKey = key
  send('pose', msg)
}
// look: { paint, tiers: { line: level }, loadout: { main, secondary, support } }; kept for reconnects.
export function sendLook(look) {
  const key = JSON.stringify(look)
  if (key === JSON.stringify(presence.look)) return
  presence.look = look
  send('look', look)
}
export function sendAvatar(avatar) {
  if (avatar === presence.avatar) return
  presence.avatar = avatar
  send('setAvatar', { avatar })
}
export const sendEmote = (id) => send('emote', { id: id || '' })
export const sendChat = (text) => send('chat', { text })
// fn({ sessionId, text }) for each line another player typed in the Hub.
export function onChat(fn) {
  chatListeners.add(fn)
  return () => chatListeners.delete(fn)
}
export const joinPresence = () => ({ look: presence.look ?? undefined, avatar: presence.avatar ?? undefined })

// A watched video toward a video item: the server verifies the token and answers with the new progress
// (and the grant when the count is reached). Resolves { ok, ... }; never rejects.
const videoWaits = new Map()
export function earnVideoItem(id, rewardToken) {
  return new Promise((resolve) => {
    if (!net.connected) return resolve({ ok: false, reason: 'offline', id })
    videoWaits.set(id, resolve)
    send('videoItem', { id, rewardToken })
    setTimeout(() => videoWaits.get(id) === resolve && (videoWaits.delete(id), resolve({ ok: false, reason: 'timeout', id })), 12000)
  })
}

// A configured server URL (VITE_SERVER_URL) wins; on Bloxity the SDK resolves this game's server
// (dev channel -> dev backend, prod -> prod) on every connect, each resolve with its own Client.
const canConnect = () => !!(NET.serverUrl || canResolveServer())

let connecting = false
let joinedOnce = false
async function connect() {
  if (!canConnect() || connecting || net.connected) return
  connecting = true
  try {
    const id = identity()
    sentId = id.userId
    // Opened with ?roomId= (a friend's invite or the game page's Join): that room first, else matchmaking.
    const wanted = !joinedOnce && !NET.serverUrl ? launchRoomId() : ''
    joinedOnce = true
    const where = wanted ? await locateRoom(wanted).catch(() => null) : null
    if (where) {
      try {
        const room = await new Client(where.endpoint).joinById(where.roomId, { ...id, ...joinPresence() })
        // An invite into a Free-for-All arena: ffa.js takes that room over (main.js); the world room
        // (the save) is still joined by matchmaking below.
        if (room.name !== 'ffa') return void attach(room, where.relayRoomId)
        net.pendingFfa = { room, relayRoomId: where.relayRoomId }
      } catch (err) {
        console.info('[net] that room is gone; matchmaking instead', err?.message ?? err)
      }
    }
    const { endpoint, relayRoomId } = NET.serverUrl ? { endpoint: NET.serverUrl, relayRoomId: '' } : await resolveServerEndpoint(id.userId)
    attach(await new Client(endpoint).joinOrCreate('world', { ...id, ...joinPresence() }), relayRoomId)
  } catch (err) {
    console.warn(`[net] could not reach the ${GAME_SLUG} server; playing offline`, err?.message ?? err)
    settle()
    setTimeout(connect, 10000)
  } finally {
    connecting = false
  }
}

// --- Free-for-All (ffa.js) ---------------------------------------------------------------------
export const canPlayOnline = () => canConnect()

// Joins this Hub room's Free-for-All arena (created by the first one in), beside the world room (which
// keeps the save). Resolves { room, relayRoomId } or null when the server can't be reached; never rejects.
export async function joinFfa(options) {
  if (!canConnect()) return null
  try {
    const id = identity()
    const { endpoint, relayRoomId } = NET.serverUrl ? { endpoint: NET.serverUrl, relayRoomId: '' } : await resolveServerEndpoint(id.userId)
    const room = await new Client(endpoint).joinOrCreate('ffa', { ...id, ...joinPresence(), hub: net.room?.roomId ?? '', ...options })
    return { room, relayRoomId }
  } catch (err) {
    console.warn('[net] could not join a Free-for-All', err?.message ?? err)
    return null
  }
}
// How many others in this Hub room are in its Free-for-All arena now (their world-room pose area is 'ffa').
export function ffaCount() {
  let n = 0
  try {
    net.room?.state?.players?.forEach((p, sid) => sid !== net.room.sessionId && p.area === 'ffa' && n++)
  } catch {
    // No roster yet.
  }
  return n
}
// Boxity invites point at the Free-for-All room while one is being played (id '' = back to the world room).
export function setFfaInvite(room, relayRoomId = '') {
  ffaInviteId = room ? (relayRoomId ? `${relayRoomId}~${room.roomId}` : room.roomId) : ''
  updateRoom(ffaInviteId || worldInviteId)
}
// An invite opened the page in a Free-for-All arena (see connect): the room, once, for ffa.js.
export function takePendingFfa() {
  const p = net.pendingFfa
  net.pendingFfa = null
  return p
}

// Starts the link. Resolves once the server's save has been applied, or after NET.loadWait seconds
// (no server, slow server, error): the caller then plays on the local save, and a late save still
// loads when it arrives.
export function initNet(p) {
  profile = p
  const ready = new Promise((resolve) => {
    settle = resolve
    setTimeout(resolve, NET.loadWait * 1000)
    if (!canConnect()) return resolve(console.info('[net] no server configured; playing offline'))
  })
  if (!canConnect()) return ready
  profile.onChange((_, info) => {
    if (!info?.fromServer) scheduleSave()
  })
  // The first ready call connects; later ones are sign-in / sign-out.
  subscribeAuth((s) => {
    if (!s.ready) return
    if (!net.connected) return void connect()
    const id = identity()
    if (id.userId === sentId) return send('identify', id)
    saveNow() // under the old id, before switching
    net.hydrated = canSave = false
    sentId = id.userId
    send('identify', id)
  })
  window.addEventListener('beforeunload', saveNow)
  document.addEventListener('visibilitychange', () => document.hidden && saveNow())
  return ready
}
