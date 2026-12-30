# ASAR packaging, integrity and fuses

## Header layout

An ASAR archive is a JSON header followed by concatenated file data. The
layout below was verified against Discord stable `app-1.0.9275`
(`_app.asar`, 4,271,656 bytes) on 2026-12-30; `scripts/asar_inspect.js`
implements exactly this reader.

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | pickle prefix, value `4` (observed; reader rejects other values) |
| 4 | 4 | `header_size` - byte length of the header block that follows |
| 8 | `header_size` | header block: `payload_size` u32, `json_length` u32, then UTF-8 JSON |
| 8 + `header_size` | rest | file data region; entry offsets are relative to this base |

Derived rules:

- JSON starts at absolute offset 16 (`8 + 8`) and runs for `json_length`
  bytes; `json_length <= payload_size <= header_size - 4`.
- Data base = `8 + header_size`. An entry's absolute offset = data base +
  `entry.offset`.
- Entry `offset` values are strings in the JSON; parse them as integers
  before arithmetic.

## Header JSON shape

```json
{ "files": { "name": { "size": 123, "offset": "456" } } }
```

- A node with `files` is a directory. A node with `size` is a file.
- `unpacked: true` marks a file that lives in `<archive>.unpacked/<path>` on
  disk instead of inside the archive; it has no usable `offset`.
- `link` marks a symlink target path; there are no bytes to extract.
- `executable: true` marks a mode bit, meaningful on POSIX only.

## Searching without extracting

`scripts/asar_search.js <archive> <pattern>` walks every text entry in the
header and reports `entry:line` plus a line preview without writing any
file to disk:

```bash
node scripts/asar_search.js _app.asar "ipcRenderer" --ext .js --max 50
node scripts/asar_search.js _app.asar "GUILD_[A-Z_]+" --regex --json
```

- Entries with a NUL byte in the first 4 KB are classified binary and
  skipped; the count appears in the summary line. A binary entry holding
  the pattern stays unknown unless it is extracted and inspected directly.
- `unpacked` and `link` entries have no bytes inside the archive; search
  their companion paths on disk instead.
- A hit is observed text, not reachable code: a string in an entry does
  not prove the app executes it.

## Unpacked companions

Electron extracts native `.node` modules and some files to
`app.asar.unpacked/` next to the archive. The directory mirrors the archive
path. When a finding names an unpacked entry, cite the companion path, not
the archive. Re-signed unpacked companions can differ from the digests
declared inside the archive; record the contradiction as observed and keep
both digests.

## Integrity

- Record the archive SHA-256 before analysis (`asar_inspect.js sha256`) and
  cite it with every finding. Two extractions with the same SHA-256 are the
  same evidence base.
- Electron's `asar.integrity` in `package.json` (macOS hardened runtime)
  stores per-file BLAKE2b digests. It protects startup, not analysis; a
  mismatch between manifest and bytes is an observation worth recording.
- Never modify the archive or its unpacked directory. Extraction writes only
  to the scratch directory.

## Fuses

Fuses are bits in the Electron executable that gate powerful features. Read
them before planning any runtime route:

```bash
npx @electron/fuses read --app <path-to-executable>
```

| Fuse | Runtime consequence when off |
|---|---|
| `EnableNodeCliInspectArguments` | `--inspect` / `--inspect-brk` ignored; main-process CDP unavailable |
| `RunAsNode` | `ELECTRON_RUN_AS_NODE` ignored; `child_process.fork` throws |
| `EnableNodeOptionsEnvironmentVariable` | `NODE_OPTIONS` ignored |
| `OnlyLoadAppFromAsar` | loose files next to the archive are not loaded |
| `EnableEmbeddedAsarIntegrityValidation` | archive digest checked at startup (macOS) |
| `GrantFileProtocolExtraPrivileges` | `file://` pages get reduced privileges |

A fuse read is observed state of that binary at that path; cite the executable
path and SHA-256 alongside the result. The `@electron/fuses` package is
fetched by `npx` on demand; the skill does not vendor it.

## Renderer isolation flags

`package.json` or the main bundle may set `contextIsolation`,
`nodeIntegration`, `sandbox`, `webSecurity`. These decide which runtime
route is even possible:

- `contextIsolation: true` (default since Electron 12): page context has no
  `require` and no `ipcRenderer`; the preload bridge is the only surface.
  Runtime inspection runs from DevTools of the renderer, which shares the
  isolated world only if the app exposes it, or from the main process via
  CDP when the inspect fuse allows.
- `nodeIntegration: true`: the page context has Node; console injection can
  reach `require("electron")` directly.
- Discord ships `contextIsolation` with a webpack-injected renderer; its
  stores are reachable from the page console through the chunk global, which
  is why the console route works there without CDP.

These flags are static observations; whether a given context actually has a
capability is confirmed only at runtime.
