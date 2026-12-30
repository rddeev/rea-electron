# Runtime observation routes

Four routes, ordered by invasiveness. Pick the least invasive one that can
answer the question, and state which route produced each finding.

## 1. Fuse read (passive, before anything else)

```bash
npx @electron/fuses read --app <executable>
```

Observes the packaged fuses of one binary. No process is started. A disabled
`EnableNodeCliInspectArguments` rules out the main-process CDP route before
you waste a cycle on it.

## 2. Console injection (renderer, interactive)

Open DevTools in the target renderer (`Ctrl+Shift+I` in Electron apps that
allow it) and paste one of the runtime scripts. This observes the renderer
world the user already has:

- `dump_stores.js` - module registry snapshot.
- `trace_dispatcher.js` - Flux action stream while you reproduce the action.
- `trace_ipc.js` - IPC crossings while you reproduce the action.
- `storage_dump.js` - localStorage / sessionStorage / IndexedDB inventory,
  read-only.

Rules:

- Wrap window: record the timestamp when the script starts and stops.
  Everything before the start and after the restore is unknown.
- Reproduce exactly one user action per trace window, then stop. A trace
  spanning several actions cannot attribute a message to an action.
- The scripts restore what they wrapped. If a page reload happens mid-trace,
  the wrap is gone with the page; re-paste rather than assume it survived.
- Console output is the evidence: copy the summary lines into the ledger
  with the window timestamps.

What console injection cannot see: the main process, native modules, and
network calls made by Chromium internals outside the page.

## 3. Main-process CDP (when the fuse allows)

Launch the target with `--inspect=127.0.0.1:<port>` (or attach to an
existing inspect port), then drive it with any CDP client:

```bash
node scripts/cdp_eval.js --port 9229 --list
node scripts/cdp_eval.js --port 9229 --file <bundle-path> --expr "typeof webpackChunkdiscord_app"
```

- `--list` prints `/json/list` targets: title, URL, `webSocketDebuggerUrl`.
- `--file` runs a script file's contents in the selected target's main
  context; `--expr` runs one expression.

`scripts/windows_dump.js` is written for this route: run it with
`cdp_eval.js --port <p> --file scripts/windows_dump.js` to list every
`BrowserWindow` (title, URL, bounds, type, partition, OS pid). It reads the
public `BrowserWindow` API only; `webPreferences` is not exposed at runtime
and stays a static finding from `bundle_scan.js`.
- The port must be loopback-only. Never expose an inspect port on a non-
  loopback interface; it is unauthenticated code execution by design.

If the fuse is off, `--inspect` is silently ignored and no port opens. That
is an observed fuse state, not a failure of your command; fall back to
route 2 or route 4.

## 4. External capture (passive, whole process)

For questions about what leaves the machine - endpoints, telemetry,
certificate behavior - use an external capture (Wireshark, Fiddler,
mitmproxy) pointed at the app. The app is not modified. Capture scope,
truncation and TLS interception state are limitations to record. An
absent endpoint in a bounded capture is not proof the app never calls it.

## Attribution rules

- A runtime observation attributes behavior to the window in which it was
  made, on the machine where it was made, for the app build whose SHA-256
  you recorded.
- Static evidence plus a runtime observation of the same literal is a
  confirmed pairing for that build. Static alone stays inferred.
- Two runs that disagree leave the cause unknown until a third run with a
  stated varying factor separates them. Do not average or pick the
  convenient run.
- Background windows get throttled by Chromium: timers slow, rAF pauses,
  and time-driven values look stale while screenshots still succeed. Before
  interpreting any timing from an unfocused window, bring it to the
  foreground and repeat.
