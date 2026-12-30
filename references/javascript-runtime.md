# JavaScript runtime: chunks, modules, export-key drift

## Why the chunk global is the entry point

A webpack-built renderer registers one global array, typically
`webpackChunk<name>` (Discord: `webpackChunkdiscord_app`). Every chunk
pushed onto it carries module factories, and the last argument of the push
is a `require` function the runtime hands back. Capturing it gives a live
module registry without touching the network or the DOM:

```js
const wpRequire = webpackChunkdiscord_app.push([[Symbol()], {}, (r) => r]);
webpackChunkdiscord_app.pop();
```

- The `Symbol()` key avoids colliding with a real chunk id.
- The immediate `.pop()` restores the array so the app's own bookkeeping
  does not see a foreign chunk.
- `wpRequire.c` is the module cache: `{ [id]: { exports } }`.

This is the technique implemented by `scripts/dump_stores.js`.

## Probing for a store

Stores are plain objects (or class instances) whose prototype carries
getter methods. The probe walks every cached module's exports and tests for
a method set:

```js
Object.values(wpRequire.c).find((m) =>
  m?.exports?.Z?.__proto__?.getStreamerActiveStreamMetadata
)?.exports?.Z;
```

Two failure modes make naive probing fragile:

1. **Export-key drift.** Minified export keys change between builds. The
   same store appeared as `Z` on one Discord build and `A` on another;
   `RunningGameStore` as `ZP` and `Ay`; the dispatcher as `Z` and `h`.
   `dump_stores.js` therefore does not hardcode keys: it enumerates every
   export of every cached module and classifies by the full method set.
2. **Proto vs own property.** Flux stores expose methods on the prototype;
   the module namespace object holds the reference as an own property.
   Check both (`value[name]` resolves through the chain).

## Reading the dump

`dump_stores.js` returns:

```json
{
  "stores": [{ "moduleId": 1042, "exportKey": "Z", "tags": ["quests"], "methods": ["getQuest", "..."] }],
  "found": { "quests": { "moduleId": 1042, "...": "..." } }
}
```

- `found` maps each known tag (`dispatcher`, `streaming`, `runningGames`,
  `quests`, `channels`, `guilds`, `api`) to the first record that matched.
- `stores` is the full inventory for manual review; filter it by method
  name when hunting an unknown subsystem.

A dump with an empty `stores` array or a missing `webpackChunkdiscord_app`
means the route failed, not that the app has no stores. See
[recovery.md](recovery.md).

## Tracing dispatch

Flux dispatchers accept every action through one `dispatch` function.
Wrapping it (as `trace_dispatcher.js` does) observes the complete action
stream without subscribing per type:

- Save whether `dispatch` was an own property before wrapping; restore with
  `delete` versus assignment accordingly, so the prototype chain ends in
  its original state.
- Count by `action.type`, keep a bounded ring of preview lines (500), and
  print the count summary on stop.
- Preview with `JSON.stringify` in a try/catch: actions contain cycles,
  class instances and `Error` objects.

Actions observed this way are observed only for the wrap window; activity
before the wrap and after the restore stays unknown.

## Minification and identity

Module ids and export keys are build-local. Across two versions of the same
app, pair modules by behavior (method-set signature, string constants,
source paths when source maps exist), never by ordinal or minified name.
Report a pair as unique only when the signature match is unique; otherwise
the pairing is inferred and the difference stays unknown.

## Source maps

Packaged apps sometimes ship `.map` files next to bundles, or inline
`sourceMappingURL` comments. A present map upgrades line numbers to original
sources (observed). An absent map means every location stays bundle-relative;
say so instead of guessing original files.

Resolve a bundle position with `scripts/sourcemap_resolve.js`:

```bash
node scripts/sourcemap_resolve.js bundle.js 1234 --col 10 --content
```

It follows `sourceMappingURL` (external file or inline `data:` URI), decodes
the VLQ mappings and prints the original source, line and column of the last
mapping at or before the given position. `--map <file>` bypasses the URL
lookup. Exit 1 when no map exists or the line is outside the map - that is
an absent-map observation, not a crash.
