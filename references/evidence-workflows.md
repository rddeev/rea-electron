# Evidence workflows

## The ledger

One row per conclusion, kept in a scratch file (`ledger.md`) for the duration
of the investigation:

```markdown
| # | Conclusion | Label | Evidence | Unknown |
|---|---|---|---|---|
| 1 | Archive is Discord bootstrapper build 1.0.9275 | observed | _app.asar sha256:ab12... , package.json line 4 | — |
| 2 | Quest heartbeat channel crosses IPC | inferred | bundle.js:812 (ipcMain.handle) | no runtime crossing yet |
| 3 | Heartbeat action dispatched | observed | trace_dispatcher.js 14:02:11-14:02:40 | server acceptance unknown |
```

Labels are `observed`, `derived`, `inferred`, `unknown` as defined in the
SKILL. A conclusion without an evidence reference does not enter the ledger.

## Evidence references by artifact type

| Artifact | Reference format |
|---|---|
| ASAR archive | `sha256` + entry path + byte offset |
| extracted file | file path + line (scan output carries lines) |
| console dump | script name + timestamp of the run + module id/export key |
| dispatch trace | script name + start/stop timestamps + action type |
| validation | command line + exit code |

## Negative results

A search that finds nothing is evidence only with a stated boundary:

- Correct: "no `dispatch`-shaped module in the 412-module dump
  (dump_stores.js run 2026-12-30, chunk=webpackChunkdiscord_app, erros=0)".
- Wrong: "the app has no dispatcher".

Bounds to state: input path or chunk name, module/entry count, scan date,
any read errors. A failed read is a gap in coverage, not an absence.

## Comparing two versions

1. Dissect each version independently; both archives get their own SHA-256.
2. Compare inventories (entry lists, sizes), module dumps (export keys,
   method signatures), and action-type summaries.
3. Pair entries by path and by behavioral signature (method names), never by
   export key: minified keys drift between builds while method sets stay.
4. Report `added` / `removed` / `changed` only where coverage of both sides
   is complete for that category. Any read error or truncated dump on either
   side downgrades the category to unknown.
5. A changed export key with unchanged method set is not a behavioral
   change; report it as rename-only if the method sets match.
6. `scripts/asar_diff.js <a.asar> <b.asar>` produces the entry-level part
   in one cheap pass (added / removed / changed, with per-entry SHA-256).
   It needs no extraction and can run first; it compares archive entries
   only - module dumps, export keys and action types still need steps 2-5.

## Scratch directory layout

```
scratch/
  <app>-<version>/
    ledger.md
    asar-stat.json
    extracted/       # only the entries the question needs
    traces/          # copied console summaries
```

Delete nothing until the user asks; the directory is the reproducible base
for every claim in the final report.
