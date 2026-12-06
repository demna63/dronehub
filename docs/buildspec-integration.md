# BuildSpec v1 — integration for pid-dronehub.ge and vtx-dronehub.web.app

dronehub.ge stores a pilot's build and opens the DroneHub tools with it
pre-filled. **All calculation stays in the tools**; dronehub.ge never computes
PID, filters, rates or VTX tables. This document is what each tool repo has to
add. It is a separate task — nothing here changes those repos.

## What exists today (checked on the live sites, 2026-12-01)

| | pid-dronehub.ge | vtx-dronehub.web.app |
|---|---|---|
| Firebase project | `dronehub-pid-calc` (separate) | `vtx-dronehub` (separate) |
| Reads URL params | `?tune=<base64 JSON>` — its own share format: `prop, weight, style, batt, quality, payload, pwm, master, d, ff, i`; asks before applying | nothing |
| Reads `#build=` | yes (`src/features/buildSpecImport.ts`, live 2026-12-01; button on) | yes (`src/features/buildSpecImport.ts`, live 2026-12-06; button on) |

Until a tool reads `#build=`, its button on dronehub.ge stays off:
`src/config/featureFlags.ts` → `buildSpecDeepLinkPid`, `buildSpecDeepLinkVtx`.

## The contract

Source of truth: `src/contracts/buildSpec.ts` in dronehub.ge. It has no
imports and no dependencies — copy the file as is into each tool.

```
https://pid-dronehub.ge/#build=<base64url(JSON)>
https://vtx-dronehub.web.app/#build=<base64url(JSON)>
```

- In the **fragment**, so it never reaches a server log or a Referer header.
- base64url, UTF-8, no padding. Encoded length ≤ 2048 characters.
- JSON shape `BuildSpecV1`:

```ts
{
  v: 1,
  firmware: 'betaflight' | 'inav',
  firmwareVersion?: string,                 // "4.5.1"
  frame:   { sizeInch: number, type: 'freestyle'|'cinewhoop'|'long-range'|'racing'|'x-class'|'other', weightG?: number },
  motor:   { stator: string /* "2207" */, kv: number },
  prop:    { diameterInch: number, pitch: number, blades: number },
  battery: { cells: number, mah?: number },
  fc:      { mcu?: string, gyro?: string },
  esc:     { protocol?: string, pwmKhz?: number },
  vtx:     { model?: string, region?: string },
}
```

Bounds are in `LIMITS` in the same file; `validateBuildSpec` enforces them.

## What each tool adds

1. Copy `buildSpec.ts`.
2. On load:
   ```ts
   const r = buildSpecFromHash(location.hash);
   if (r.ok) { /* map r.value onto the tool's own inputs */ }
   else if (r.error !== 'empty') { /* show a short "link could not be read" notice */ }
   ```
   `decodeBuildSpec` never throws; every bad input is a typed error
   (`too-large`, `bad-encoding`, `bad-json`, `unsupported-version`, `invalid`).
3. Ask before overwriting the pilot's current inputs, as `?tune=` does today
   (in the tool's own UI — not `window.confirm`, if the tool follows the same rule).
4. Clear the fragment after reading (`history.replaceState`) so a reload does not re-apply it.
5. Treat an unknown `v` as "update the tool"; never guess.

### pid-dronehub.ge mapping (suggested)

| BuildSpec | PID calculator input |
|---|---|
| `prop.diameterInch` | `propInches` |
| `frame.weightG` | `weight` |
| `frame.type` | `style` (freestyle / cinewhoop / long-range / racing → its own style ids) |
| `battery.cells` | `batt` |
| `esc.pwmKhz` | `pwm` (e.g. 48 → "48k") |
| `firmware` / `firmwareVersion` | firmware selector, if present |

### vtx-dronehub.web.app mapping (as built)

| BuildSpec | VTX generator input |
|---|---|
| `vtx.model` | template: exact name match (case, spaces, punctuation ignored) is offered with "Apply"; otherwise up to 3 similar templates are offered as buttons — never auto-picked |
| no `vtx.model` | notice only, nothing filled |
| `firmware: 'inav'` | notice "INAV is not supported yet", nothing filled |
| `vtx.region`, `firmwareVersion` | the generator has no such input — listed as "not used" |

## Bringing results back

dronehub.ge accepts the tool's output pasted or uploaded as text on the build
(`tunes[]`: `pid-cli` or `vtx-table`, ≤ 200 KB, `text/plain`). It is stored and
shown as text only. A tool can help by offering "Copy CLI" / "Download .txt".

### Back to the build (both tools)

Both tool links carry `&return=<encoded https://dronehub.ge/builds/<id>>`
(added in `toolLinks.ts`, not in the copied contract). Each tool
shows "Back to build" only when `return` parses to exactly that origin with a
`/builds/` path; the CLI itself never travels in a URL — the pilot copies it
and pastes it on the build.

## Turning the buttons on

When a tool ships `#build=` support, flip its flag in
`src/config/featureFlags.ts` and deploy hosting. The deep-link test in
`src/components/learn/learnUi.test.tsx` already covers both states.
