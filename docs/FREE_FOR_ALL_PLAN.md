# Free-for-All: last tank standing, real players, solid tanks

> **Replaced (2026-12-17):** Free-for-All is now a drop-in respawn deathmatch, one arena per Hub room
> (no lobby, matchmaking, Power bands, zone or placings). The current design is in CLAUDE.md (Free-for-All)
> and the backend CLAUDE.md. This plan is kept for the history of the authority / hit-budget decisions,
> which still hold.

## Context
The Launch Pad shows Free-for-All as "Coming soon". The user wants it built as real multiplayer where
tanks cannot drive through each other. Decisions made with the user:
- **Last tank standing**: one life each, a safe zone that shrinks (damage outside it), last alive wins.
- **Real players only** (no bots): a match needs at least 2 players.
- **Upgrades count**: bought upgrades/weapons apply; matchmaking groups players by Power band.
- **Rewards**: Coins per kill + by placement (scaled like duel payouts), +1 Win for 1st. Never Gems.

## Step 0: save this plan in the project
Copy this plan as `C:\ThreeJS\Tank-duels\Tank-duels\docs\FREE_FOR_ALL_PLAN.md` (requested by the user)
before any code change, and keep it updated if the plan changes while building.

## Approach (authority model)
- Each client keeps simulating **its own tank** with the existing physics (`Tank` in `tank.js`).
- Other players are `Tank` instances switched to **kinematic** Rapier bodies driven from server poses
  (interpolated, ~10 Hz like the shared Hub). Their colliders stay in `GROUPS.TANK`, so your dynamic
  tank collides with them and cannot drive through; your shells hit them through the normal
  `weapons.js` -> `damage.js` path.
- **The server owns HP, deaths, kills, the zone and the result.** A shooter's client reports each hit
  (`hit { target, amount }`); the server bounds it (per-hit cap, per-second damage budget from the
  shooter's reported max DPS, target alive, range check against both poses) and applies it. Zone damage
  is applied by the server from reported poses. Clients render HP / deaths from the roster.
  Known limit (stated to the user): client-reported hits can be forged within those bounds; a fully
  server-simulated FFA would need Rapier on the server.

## Backend (`Tank-duels-backend`)
- New room `ffa` (`src/rooms/FfaRoom.ts`, `src/rooms/schema/FfaState.ts`), registered in
  `src/app.config.ts` with `.filterBy(['band'])` (Power band: computed by the client from `powerRating`,
  bounded server-side), `maxClients` = `FFA.maxPlayers` (8).
- Phases: `lobby` (>= 2 players starts a `FFA.lobbyCountdown` s countdown; full room starts at once;
  room `lock()`ed on start) -> `playing` -> `results` (room disposes after).
- State: per player `username, pfp, alive, hp, maxHp, kills, place, pose (as presence.ts), look, avatar`;
  match `phase, countdown, zone { x, z, r, targetR, shrinkEndsAt }, aliveCount, winner`.
- Reuse `presence.ts` (`applyPose`, `applyLook`, `applyAvatar`), `bloxity.ts` (`verifyGameToken`),
  identity rule from `WorldRoom.resolveIdentity` (move it to a shared helper).
- Messages: `pose`, `look` (+ `maxHp`, `maxDps`, `power`, bounded), `hit`, `leave`; server -> client
  `results { place, kills, alive }` per player.
- Zone: starts covering the arena (`ARENA.half` 70 m), shrinks in steps toward a random point inside the
  current circle (`FFA.zoneSteps`), `FFA.zoneDps` outside. A player who leaves mid-match counts as dead.
- Constants in `src/constants.ts` (`FFA`), tests `test/Ffa.test.ts` (pure hit-bounding and zone math;
  room flow with the existing test harness, which still cannot boot here).

## Client (`Tank-duels`)
- `config.js`: `FFA` (maxPlayers, lobbyCountdown, zone steps/dps, spawn ring, pay: `kill`, `place`
  shares of `duelReward(level)`, `winWins: 1`, power bands). Launch Pad card `ffa` becomes live
  (`hubUi.js` MODES): Play, shows your Power band, "Last tank standing · 2-8 players".
- `ffa.js` (new, created by `game.js` like `hunt.js`): joins `ffa` through `net.js` (new
  `joinFfa(options)` beside the world room; same endpoint resolution), lobby, spawns (server gives each
  a spawn slot on a ring), remote kinematic tanks, hit reporting, zone visuals, elimination, spectate,
  results. `state.mode = 'ffa'` in `game.js`; `flow.js` gets `startFfa()` (arena area).
- `tank.js`: a `remote` mode: kinematic body (`setBodyType` kinematicPositionBased), `step()` skips
  suspension/drive and moves to the interpolated pose with `setNextKinematicTranslation/Rotation`;
  `damage()` on a remote tank reports the hit (hook) instead of changing `hp`; `hp`/`alive` come from
  the roster (`die()` still plays the explosion/turret pop locally).
- Zone: a translucent cylinder wall + ground ring (one or two draw calls), HUD strip: players alive,
  zone timer, "OUTSIDE THE ZONE" warning (`hud.js`).
- Lobby UI (`hubUi.js` style): "Waiting for players 1/8 · starts in 12 s", Leave.
- Death: Boxity death screen (`deathUi.show`) with no revive (`canRevive: false`), button "Spectate";
  spectate camera cycles alive players (`setCameraTarget`). Results screen (`hud.results`) with place,
  kills, coins, +1 Win on 1st; `profile.ffaResult(place)` adds the Win; Coins via `profile.addCoins`.
- Boxity: `adScreen('lobby')` in the lobby, `gameplay`, `results`; `declareScreens` gains `lobby`;
  `updateRoom` with the ffa room while in it (friends join it); friend-joined toasts.
- Remote tanks reuse the Hub look path (`remotePlayers.js` parse helpers for tiers/loadout/avatar); export
  them from there.

## Docs
Both `CLAUDE.md` files (FFA rules, room, messages, authority limits), `BLOXITY_CODE_METADATA.md`
(`playWithFriends` note), backend `constants.ts` comments.

## Verification
- Backend: `tsc --noEmit`; pure tests (hit bounds, zone shrink, placement order) with mocha.
- Scripted 2-3 Node clients against a local server: lobby countdown, start, hits, zone kills, winner,
  results, a client dropping mid-match counts as dead.
- Browser: two tabs (one foreground), local backend + `VITE_SERVER_URL`: both join from the Launch Pad,
  see each other's tanks, cannot drive through (push against the other tank; check positions stay
  apart), shoot until one dies, spectate, results pay Coins and +1 Win to the winner. Screenshot.
- Phone viewport (375x812) for the lobby / HUD strip; draw calls in a 2-player match.
- Production build passes; restore `.env`, stop servers.

## Changes made while building (kept in step with the code)
- **Shots are relayed** (`fire` message, cosmetic): without it the other players' rounds were invisible. The server
  rate-limits them (30/s) and only relays; damage still comes only from the shooter's bounded `hit` reports.
- **`stats` message** (`{ maxHp, dps, burst, power }`, lobby only, also in the join options): the hit budget is a bucket
  of `burst x burstSlack + 2 s of dps`, refilling at `dps x dpsSlack` (client `firepower()` in `ffa.js`).
- **Poses seeded server-side** at each player's spawn slot (on join and at the start), so a tank is never drawn at the
  arena's centre before its own first pose arrives.
- **Repair and Shield support actives are off in a match** (`FFA.blockedSupport`): they would change armour on the
  player's screen only (the server owns it).
- **Invites**: `updateRoom` points at the ffa room while in it; a page opened by an invite into an ffa lobby joins it
  (`net.js` keeps it as `pendingFfa`, main.js starts the match after the Hub loads; boot-camp players leave it).
- **Pay values**: kill 0.3, places [1.5, 0.7, 0.5, 0.35, 0.25] x `duelReward(top level)`, 1st +1 Win (`FFA.pay`;
  not yet run through `tools/economy-sim.mjs`).
- **Zone**: 6 steps from 100 m (whole arena) to 0 m over ~3.5 min; drain 3% -> 25% of max armour per second.
- **Room flow helpers** live in `src/ffa.ts` (pure, tested) and identity moved to `src/identity.ts` (shared by both rooms).
