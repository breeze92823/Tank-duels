// Boxity events (Double Coins weekends, ...): the server sends the live knob values (`knobs` message,
// net.js) and the game only applies them. Boxity draws every banner and countdown itself, so there is
// no event UI here. A value outside a knob's declared range falls back to its default.
const state = { coinsMultiplier: 1, timeOfDay: 'day', events: [] }
const listeners = new Set()

export const knobs = state

// msg: { knobs: { coinsMultiplier, timeOfDay }, events: [{ id, name, emoji, endsAt }] }
export function setKnobs(msg) {
  const k = msg?.knobs ?? {}
  const m = Number(k.coinsMultiplier)
  state.coinsMultiplier = Number.isFinite(m) ? Math.min(3, Math.max(1, m)) : 1
  state.timeOfDay = k.timeOfDay === 'night' ? 'night' : 'day'
  state.events = Array.isArray(msg?.events) ? msg.events : []
  for (const fn of listeners) fn(state)
}

// fn(state) now and on every change.
export function onKnobs(fn) {
  listeners.add(fn)
  fn(state)
  return () => listeners.delete(fn)
}

// Every Coin earned in play goes through this: max(base, round(base x coinsMultiplier)).
export function reward(base) {
  return Math.max(base, Math.round(base * state.coinsMultiplier))
}
