// Overhead chat bubble: Boxity's chat box sends `chat_message_sent`; the portal draws the chat feed, the
// game shows the latest message over the character's head for 4 s (HTML, so it can wrap and be styled).
const SHOW_MS = 4000
const MAX_LEN = 120

export function createChatBubble() {
  const el = document.createElement('div')
  el.className = 'chat-bubble'
  el.style.cssText =
    'position:fixed;left:0;top:0;z-index:20;pointer-events:none;display:none;max-width:min(240px,60vw);padding:6px 12px;border-radius:14px;background:rgba(255,255,255,0.95);color:#1b1d22;font:600 clamp(13px,2.4vmin,17px) Fredoka,system-ui,sans-serif;text-align:center;box-shadow:0 3px 0 rgba(0,0,0,0.3);transform:translate(-50%,-100%);word-break:break-word'
  document.body.appendChild(el)
  let until = 0
  return {
    dispose() {
      el.remove()
    },
    say(text) {
      if (typeof text !== 'string' || !text.trim()) return
      el.textContent = text.trim().slice(0, MAX_LEN) // text only: a message can't inject markup
      until = performance.now() + SHOW_MS
    },
    // screen: { x, y } above the head, or null when it is off screen.
    update(screen) {
      const on = performance.now() < until && !!screen
      el.style.display = on ? 'block' : 'none'
      if (on) el.style.transform = `translate(calc(${Math.round(screen.x)}px - 50%), calc(${Math.round(screen.y)}px - 100%))`
    },
  }
}
