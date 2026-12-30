# Renderer persistence surfaces

## What the surface holds

Electron renderers persist through the same three web APIs as a browser,
plus cookies:

| Surface | Typical content | Lifetime |
|---|---|---|
| `localStorage` | settings, feature flags, cached tokens, onboarding state | persistent per origin and partition |
| `sessionStorage` | per-tab state, temporary tokens | tab lifetime |
| `IndexedDB` | message caches, media metadata, offline data (often via `localforage`) | persistent per origin and partition |
| Cookies | auth cookies, CSRF tokens | per cookie rules; session cookies die with the app |

Partition note: a `BrowserWindow` with `partition: persist:<name>` gets its
own storage bucket; an in-memory partition (no `persist:` prefix) is wiped
on exit. Two windows can hold different values for the same key. Record the
partition with the finding - `windows_dump.js` prints it per window.

## Dumping with `storage_dump.js`

Paste `scripts/storage_dump.js` into the renderer DevTools console. It
returns a promise (also stored at `window.__storageDump`) that resolves to:

```json
{
  "origin": "https://discord.com",
  "localStorage": { "label": "localStorage", "count": 2, "rows": [{ "key": "token", "value": "\"abc\"" }] },
  "sessionStorage": { "label": "sessionStorage", "count": 1, "rows": [] },
  "indexedDB": [{ "name": "localforage", "version": 3, "stores": [{ "name": "kv", "records": 42, "keyPath": "id", "autoIncrement": true }] }]
}
```

- Values are previews truncated at 300 characters. A truncated value is not
  the stored value - read the key directly when the exact bytes matter.
- The dump lists object stores and record counts, not record contents.
  Reading records needs a targeted transaction; do it only when the question
  is about a specific record.
- `indexedDB.databases()` is unavailable on some runtimes; the dump reports
  that as `error` on the entry instead of guessing.

## Evidence rules for storage

- A key found in storage is observed state of that profile on that machine.
  It says nothing about what the app transmits - pair it with an action
  trace or an external capture before claiming the value leaves the process.
- The dump is read-only: it never writes. Deleting or modifying stored
  values is a different operation and needs an explicit request.
- Cookies are not covered by this script; read them from DevTools >
  Application > Cookies, or from the session API when the question is about
  auth.

## Recovery

- Empty `localStorage`: wrong origin or partition - check `origin` in the
  dump header and the window partition from `windows_dump.js`.
- Promise never resolves: an IndexedDB open blocked by another connection;
  reload the page and re-run.
- `SecurityError` on storage access: the page runs with storage blocked
  (sandbox flag or third-party rules); fall back to the main-process CDP
  route in `runtime-observation.md` and read the session's storage from
  there.
