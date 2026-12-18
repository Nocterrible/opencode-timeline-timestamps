# opencode-timeline-timestamps

Small muted wall-clock stamps beneath each **assistant turn** in [OpenCode](https://opencode.ai) Desktop's timeline — so you can see *when* a turn actually happened without opening a menu.

Works on the supported plugin surface: OpenCode Desktop 1.1.1 / CLI 2.6.3, **plugin contract 1.21**. The plugin is a folder with a `plugin.toml` manifest and zero-build CommonJS, and it contributes exactly one thing — the documented `session.message.footer` slot.

![Legacy 2.4.1 DOM build (superseded): stamps drawn beside every row type by patching the app's DOM. This is 0.1.0's look, not the 1.21 footer build, whose stamps sit right-aligned under assistant turns only.](docs/stamps.png)

- **Display-only.** One slot contribution, and it reads. No server hook is registered anywhere in this package. `test/options.test.cjs` fails the build when a host hook identifier appears in the four shipped files: the deny-list matches the dotted hook names in the 2.6.3 types (`chat.*`, `permission.ask`/`permission.update`, `execute.before`/`execute.after`, `create.before`, `model.request`, `http.request`/`http.response`, `experimental.*`) and — in a hooks-registration context only — the three bare hook keys (`evaluate`, `sdk`, `language`), because a bare word would otherwise fire on prose. The audit proves itself before its zero counts: it must fire on an injected fixture every run (`AUDIT POSITIVE CONTROL: …`). The model can never receive these timestamps.
- **Time source:** `Timeline.Turns()` — the timeline service's turn timestamp, epoch milliseconds (`0` when unknown). The plugin does not claim this datum is the same field the old DOM build read; it renders what the timeline reports, and renders the loud marker when the timeline reports nothing.
- **Zero dependencies, no build step.** Four small files: `plugin.toml`, `init.js`, `stamp-core.js`, `clock.js`, plus an inert server half.

## Install

Point your **global** config at the folder — `%USERPROFILE%\.config\opencode\opencode.json` on Windows, `~/.config/opencode/opencode.json` elsewhere:

```jsonc
{
  "plugins": [
    {
      "package": "file:///C:/Users/you/plugins/opencode-timeline-timestamps",
      "options": { "format": "compact", "timezone": "local" }
    }
  ]
}
```

The entry has to be in the **global** config: Desktop loads a GUI half through its own server, so a project-local entry does not put the window half in front of the app. Absolute `file:///` paths without spaces are the least surprising on Windows.

After installing, **restart Desktop** (or reload the plugin from Settings → Extensions). This package does not claim hot reload works for GUI halves — whether a running app picks up a GUI plugin without a restart is unproven, so don't read silence as failure.

`github:` specs are still a valid package spec (`{ "package": "github:Nocterrible/opencode-timeline-timestamps" }`); that install form was verified on the 2.4.1 build, and is unverified on 1.1.1. Whether the GUI half is discovered from an arbitrary `plugins[]` package path or only from certain roots is also unproven — the `file://` global entry above is the shape this plugin is developed and run with.

### How to prove it loaded

Ask the app's own server, with HTTP Basic (user `opencode`, password from the app's `service.json`):

```
GET http://127.0.0.1:28894/api/plugin
```

Today, with the pre-port tree, this repo's entry reads:

```json
{"id":"timeline-timestamps","source":{"type":"local","path":"C:\\Users\\vatig\\repos\\opencode-timeline-timestamps"},"features":{"server":true},"state":{"status":"active"}}
```

`features: {"server": true}` with no `gui` is the signature of the old build: the legacy `gui-experimental.cjs` was ignored silently, with no error surfaced. **Success for this port is the same call later reporting `"features": {"server": true, "gui": true}`.** `index.ts` is an intentionally empty server half, so `server: true` is expected to stay.

## Options

Set `options` on the plugin entry.

| Option | Default | Values |
| --- | --- | --- |
| `format` | `"compact"` | Preset `"compact"` → `[12-17 9:40 AM]`, `"time-only"` → `[9:40 AM]`, `"iso"` → `[2026-12-17 09:40:12]`, or a **token pattern**. Tokens: `YYYY MM DD HH hh h mm ss A`; every other character is literal (so `"MM/DD HH:mm"` and `"A h:mm"` do what you write). |
| `timezone` | `"local"` | The host's zone; `"UTC"`; a fixed offset `"+HH:MM"` / `"-HH:MM"` (one- or two-digit hours 0–14, minutes 00–59); or any IANA zone name (`"America/Denver"`, `"Europe/Berlin"`, …). An invalid name falls back to `local` and says so once in the plugin console. |
| `source` | `"system"` | `"system"` — stamp the turn timestamp as the host reports it. `"network"` — additionally calibrate an offset against an HTTP time endpoint before stamping. |
| `timeUrl` | `https://timeapi.io/api/time/current/zone?timeZone=UTC` | With `source: "network"`: any URL returning a parseable time — epoch seconds or ms (numbers or numeric strings), e.g. `epoch` / `epoch_ms` / `epochMs` / `unixtime` / `timestamp` fields, an ISO-8601 string (with or without a `Z`/`±HH:MM`/`±HHMM` suffix — naive ISO is assumed UTC) under `dateTime`/`utc`/`iso`, or a timeapi.io-style `{"year":…,"month":…,"day":…}` body. |
| `syncMinutes` | `60` | Resync period for the network calibration; values below 1 clamp to 1 minute (0 or unset means the 60-minute default). |

**`source: "network"` needs a manifest edit you have to make yourself.** Outbound HTTP in the window half goes through the host's `Http` service, which the `network` capability gates, and this plugin **ships no capabilities** (they are default-deny, and the default `"system"` source asks for nothing). If you set `source: "network"` on the shipped manifest, the request is refused: the plugin logs a console error naming the exact fix — add `capabilities = ["network"]` to `plugin.toml` — and stamps show `[time unavailable]` until you do. Errors follow **state transitions, not retries**: you see the first failure, a `(recovered)` marker when the clock finally answers, and another error only if a working clock fails again. A clock that never works says so once and then goes quiet while it keeps retrying. It will never quietly pretend to be calibrated.

A default `source: "system"` install never touches the `Http` service at all — it is acquired lazily, only when a network sync is actually attempted — so you will not see an `Http` message you did not ask for.

Notes on the choices:

- **Fixed offsets shift the epoch and read UTC fields** — they do not string-map to `Etc/GMT±N`, whose sign is *inverted* (`Etc/GMT+5` is UTC−5). If you want a hard −5, write `"-05:00"` (or `"Etc/GMT+5"` and let `Intl` apply the zone database's own, correct, quirk).
- IANA zones follow real DST via the platform's `Intl` tables: `America/Denver` renders 05:00 for a January noon-UTC stamp and 06:00 for a July one.
- Raw NTP (UDP/123) is unreachable from the app's plugin VM, so `"network"` is honestly an HTTP time check: it fetches `timeUrl`, records the offset against the host clock once, and adds that offset to every stamp until the next resync. Until the first success, stamps show `[time unavailable]`; after a success, a failed resync keeps the last known offset and logs it rather than blanking the timeline.

## Failure mode

A stamp whose time cannot be determined renders a loud **`[time unavailable]`** in the theme's warning token instead of a plausible wrong time — intentional: a silently-falling-back clock is the bug class this plugin cares about. It appears when the timeline has no timestamp for a finished turn, when the `Timeline` service cannot be reached, or when `source: "network"` has been configured but has not synced (including the capability refusal above). A *streaming* turn with no timestamp yet renders nothing at all, so the marker never spams mid-reply.

## LIMITATIONS — read before relying on this

- **Stamps appear under assistant turns only — never under your prompts.** That is host law, not a setting: the footer only mounts when `turn_footer_info` resolves, and it begins — verbatim — `if !matches!(t.messages.get(idx), Some(Message::Assistant(_))) { return None; }` (`packages/desktop/crates/session-view/src/timeline/tail.rs` at `v2.6.3`). The same function pins `messageId` to the turn's *first* assistant message "so `messageId` stays stable across steps", which is why you get one stamp per turn, not per step.
- **Stamps do not tick — and a late timestamp still gets drawn.** The host memoizes finished footers and this plugin runs no timer, so a settled stamp is drawn once and stays. What re-runs it is the host's own event: `Timeline.Changed` ("Fires when the active session's turn list changes", `opencode.d.ts:10943`) calls `Contribution.Refresh()`, which re-invokes the render — so a `[time unavailable]` under a turn is replaced when the timeline learns that turn's timestamp. Subscription-driven: **no timer, no polling**. The cost, accepted and bounded: one timeline change re-renders every footer of this slot, and an unchanged memo is a documented no-op ("An unchanged frame costs no script call", `:430`), so the work tracks what actually changed. The subscription is released on `ctx.Disposing` — the plugin does not assume the host drops `Connect` handles for it (`api.md:114` documents automatic withdrawal only for `Add*` handles).
- **The export is still named `-experimental`.** The types live at `@opencode/plugin/gui-experimental/opencode.d.ts`, and the contract header reads "OpenCode plugin contract 1.21: TypeScript ambient declarations for Psychoscript JS plugins." Experimental in name; documented and first-party in substance.
- **Contract rule, verbatim:** *"A host runs a plugin whose contract has the same major version. When the plugin targets a newer minor version than the host, the host still loads it and logs one warning in the console."* (`packages/desktop/crates/opencode-plugin-spec/docs/api.md` at `v2.6.3`.) This manifest targets `contract = "1.21"`; a 1.x host runs it, a 2.x host will not.
- **We believe we are the first consumer of `session.message.footer`.** The first-party plugins shipped at `v2.6.3` (`usage`, `debug`) do not use it — the only `AddSlot` in either is `debug_init.js:283 at: "window.bottom"`. Upstream therefore owes this plugin no compatibility pass on that slot; if the slot's props shift, expect the stamps to fall to the marker rather than to lie.
- **`[time unavailable]` is a designed failure mode, not a defect** — see [Failure mode](#failure-mode).
- **No upstream endorsement.** "OpenCode" and its timeline layout belong to the OpenCode project; this is an independent plugin and nothing here reflects official roadmap.

## Uninstall

Delete the plugin entry from `opencode.json`. Stamps disappear on the next load; the plugin never wrote anything to your sessions.

## Notes for maintainers

- **Do not add an `"exports"` field to `package.json`.** A local plugin directory *without* `exports` is the shape that loads the root `plugin.toml`. Measured on 2.4.1 with `file://` installs: with an `exports` map the app resolved through the package name and silently produced **no GUI** (`server: true` only). Nothing here proves that changed in 2.6.3, and the safe layout costs nothing.
- **Layout:** `init.js` is the window half (`module.exports = plugin.defineWindow(...)`); `stamp-core.js` holds the pure format/zone/decision logic and imports **nothing at all**, which is what keeps it unit-testable; `clock.js` holds the network clock. Sibling `require("./stamp-core")` is first-party house style — `packages/desktop/plugins/usage/init.js` does `require("./limits")`.
- **Tests:** `node test/options.test.cjs` (plain node, zero deps) prints `MODEL-BLIND: 0 hook identifiers` and ends with `PASS <n> assertions, 0 failed`. It never launches the app; it compiles the real files and gives them fake host modules, and it **throws on any host module id the 1.21 host would not hand out** — so a resurrected `solid-js` or `@opencode/plugin/gui` import fails here instead of in the field. Console noise from the deliberate failure tests above the `PASS` line is expected.
- **The audit leg is a class guard with a stated scope, not a formality.** It greps `init.js`, `stamp-core.js`, `clock.js` and `index.ts` for the dotted hook identifiers quoted in `@opencode/plugin@2.6.3`'s own types, plus the three bare hook keys (`evaluate` in `permission.d.ts`, `sdk`/`language` in `aisdk.d.ts`) **only on lines that also carry a hooks-registration context**, because a bare word would fire on prose. So it proves what those four files register; it proves nothing about a fifth file someone forgets to add to the list, and it is not a substitute for the fact that this plugin never receives a hook-registration API in its window half at all. Its positive control runs every time (`AUDIT POSITIVE CONTROL: fires on injected fixture …`) — a run that cannot make the instrument fire does not get to report `MODEL-BLIND: 0`. Any future hook that *reads or rewrites message text* must not touch stamps — keep the model blind to them.
- The `docs/stamps.png` screenshot is from the **legacy 2.4.1 DOM build**. A real 1.1.1 capture needs a running app, which this repo's test harness never starts.

## License

MIT — see [LICENSE](LICENSE).
