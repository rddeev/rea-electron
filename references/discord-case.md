# Worked case: Discord

Everything in this file was observed on Discord stable `app-1.0.9275`
(2026-12-30) or is derived from those observations by a stated rule. It is a
worked example of the full route, not a permanent map: re-run the scripts on
any new build before citing a value.

## Route taken

1. `asar_inspect.js stat` on `resources/app.asar` (219 bytes, bootstrapper)
   and `resources/_app.asar` (4,271,656 bytes, real payload).
2. `asar_inspect.js list` on `_app.asar` - 9 entries, `bundle.js` 3,886,308
   bytes, `package.json` main `bundle.js`.
3. Extract `package.json` + `bundle.js`, read the bundle statically for
   endpoints and IPC literals.
4. Paste `dump_stores.js` in the PTB renderer console, then
   `trace_dispatcher.js` during one quest action.
5. Build the payload, `validate_payload.js` before injection.

## Archive layout (observed)

| File | Bytes | sha256 (first 16) | Role |
|---|---|---|---|
| `resources/app.asar` | 219 | `053a4d56f99d6456` | bootstrapper, main `index.js` |
| `resources/_app.asar` | 4,271,656 | `f63872f24e127074` | real app, main `bundle.js` |

Header of `_app.asar`: pickle=4, headerSize=2424, dataBase=2432,
9 entries, 0 unpacked, 0 links.

## Export keys are build-local (observed across two builds)

The same subsystems appeared under different minified keys between builds:

| Subsystem | Method signature | Key in build A | Key in build B |
|---|---|---|---|
| dispatcher | `dispatch, subscribe, unsubscribe` | `Z` | `h` |
| streaming store | `getStreamerActiveStreamMetadata` | `Z` | `A` |
| running games store | `getRunningGames, getGameForPID` | `ZP` | `Ay` |
| quests store | `getQuest` | `Z` | `A` |
| channels store | `getAllThreadsForParent` | `Z` | `A` |
| guilds store | `getSFWDefaultChannel` | `ZP` | `Ay` |
| api client | `get, post` | `tn` | `Bo` |

Rule derived from this: pair modules across builds by method set, never by
export key. `dump_stores.js` exists precisely because hardcoding keys breaks
every patch.

## Actions observed in a dispatch trace

- `RUNNING_GAMES_CHANGE` - payload `{type, removed: [], added: [game], games: [game]}`
- `QUESTS_SEND_HEARTBEAT_SUCCESS` - carries
  `userStatus.progress[taskName].value`

Observed action count in one 30-second window: the trace summary printed
`byType` with both action types; full log capped at 500 lines.

## Quests endpoints (observed in the injector)

| Endpoint | Method | Body |
|---|---|---|
| `/quests/{id}/video-progress` | POST | `{ timestamp: number }` |
| `/quests/{id}/heartbeat` | POST | `{ stream_key: string, terminal: boolean }` |
| `/applications/public?application_ids={id}` | GET | — |

`stream_key` observed as `call:{channelId}:1`.

## Validation gaps

The client assembles these locally without checking; whether the server
accepts them is a hypothesis until tested against the service, and testing
against the live service is out of scope for this skill:

| Surface | Client-side assembly | Server check |
|---|---|---|
| `RunningGameStore` | fake game object, random PID 1001-31000, no real process | unknown |
| `getGameForPID` | returns the fake game only for the fabricated PID | unknown |
| streaming metadata | `{ id, pid, sourceName: null }` with no active stream | unknown |
| `video-progress` | `timestamp` advances 7s/tick with `Math.random()` jitter, clamped client-side | unknown |
| `heartbeat` | `stream_key` for a channel that may have no call; `terminal` only at the end | unknown |

Payloads built for this surface go through
`scripts/validate_payload.js --kind <video-progress|heartbeat>` before any
injection; exit 0 is the gate, not a claim the server will accept it.

## What to re-run on a new build

- Steps 1-2 for fresh SHA-256 and entry inventory; `asar_diff.js` against
  the previous build gives the entry-level change set in one pass.
- Step 4 for fresh export keys; expect drift, keep method sets.
- Step 5 for fresh payload shapes; expect the validator to catch renamed
  fields before they reach the target.
