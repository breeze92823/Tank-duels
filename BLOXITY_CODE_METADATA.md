---
# Answers for Boxity's SDK audit (audit_sdk). Decisions, not code: change them here if the game changes.
canDie: true # a tank is destroyed in duels, Bot Hunt and Free-for-All -> Boxity's death screen (revive video in duels / Bot Hunt; Free-for-All: no revive, Respawn after 3 s) (src/deathUi.js)
hasScore: true # boards: wins, best-duel, weekly-wins (src/main.js defineBoards; the server reports them)
rewards: true # one rewarded ad: double a duel's / stage's / Free-for-All visit's Coins on the results screen (src/hud.js onAd)
videoItems: true # 4 items cost videos (coin-pouch 1, double-coins 2, paint-gold 3, paint-platinum 6): src/videoItems.js + backend videoRewards.ts; none is sold for Gems
badges: true # Game Ribbons, declared and awarded by the server (backend src/badges.ts, emoji icons)
events: true # knobs coinsMultiplier + timeOfDay (backend src/events.ts, client src/events.js)
store: false # nothing is sold for Gems (project rule: never anything purchasable with Gems/Robux)
notApplicable:
  walks: The crew sits in the tank's hatch; the game has no walking animation to replace.
  playWithFriends: Friends land in the same shared Hub room (?roomId= / invites), and while a player is in the Free-for-All arena the invite points at that room (net.js setFfaInvite; an invite into an arena joins it, src/main.js). Each Hub room has one Free-for-All arena (a drop-in respawn deathmatch): everyone in the room who picks it meets there; duels and Bot Hunt are solo against bots, so there is no private match to create.
  hubGames: This game is not a platform hub.
  gems: Gems purchases are never used in this game.
---

# Boxity integration notes

- Server: `../Tank-duels-backend` (Colyseus). Needs the hosting variables BLOXITY_API_URL / BLOXITY_GAME_ID /
  BLOXITY_GAME_SLUG / BLOXITY_REPORT_TOKEN (Legion injects them); without them every report is a no-op.
- Ad screens: `panel` (shops only; the Launch Pad picker is `gameplay` so banners never cover it), `results`, and `gameplay` (no banners) whenever the tank is driven: Hub, Free-for-All arena, battles, Test Range (declared in main.js).
- Auth: the client sends `Legion.SDK.auth.getToken()`; the server verifies it with Boxity and uses only the
  returned `user._id` as the account id (never an id the client claims).
