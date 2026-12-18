// Network clock, carried in behavior from the deleted gui-experimental.cjs.
// State machine unchanged: pending -> sync -> offset; before the first success a
// failure retries at 60 s and stamps stay unavailable; after one, a failed
// resync keeps the last offset and the chain holds its syncMinutes cadence;
// stop() during an in-flight request schedules nothing on the late return.
//
// What the 1.21 host forced, and only this: the window half has no `fetch`.
// Outbound HTTP goes through the Http service -
//   opencode.d.ts:9912  interface HttpService { FetchAsync(request: HttpRequest): Promise<HttpResponse> }
//   opencode.d.ts:6318  /** Seconds before it gives up. Defaults to 30. */ timeout?: number;
//   opencode.d.ts:6333  interface HttpResponse { ok: boolean; status: number; ... text: string; }
//   api.md:1822         | `"network"` | Make outbound HTTP and WebSocket connections (`Http`, `WebSocket`). Since 1.20. |
// So `fetch(url, {cache:"no-store", signal: AbortSignal.timeout(5000)})` became
// FetchAsync({url, timeout: 5}) (init.js builds it), `response.text()` became the
// `response.text` string, and the cache hint - which HttpRequest has no field for
// - was dropped rather than faked. `requestAsync(url)` below is that seam, so the
// node test drives the same machine with a fake that returns HttpResponse shapes.
//
// Capabilities are default-deny ("Third-party and package plugins are
// default-deny and must declare every privileged capability they use" -
// opencode.d.ts:315). This plugin ships no capabilities, so `source: "network"`
// is expected to be refused on a stock install: that refusal is logged on the
// failure transition with the exact fix, and stamps fall to the loud marker.
// Never silent, and never a line per retry.

const core = require("./stamp-core")

const FIX_HINT = 'add `capabilities = ["network"]` to this plugin\'s plugin.toml'

function createClock(options, requestAsync, now, timers, onSynced) {
  const clockTimers = timers || { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) }
  let source = String(options.source ?? "system").toLowerCase()
  if (source !== "network") {
    if (source !== "system") console.error("[timeline-timestamps] unknown source:", options.source, "- using system")
    source = "system"
  }
  const url = typeof options.timeUrl === "string" && options.timeUrl.trim() ? options.timeUrl.trim() : core.DEFAULT_TIME_URL
  const syncEvery = Math.max(1, Number(options.syncMinutes) || 60) * 60000
  let offset = source === "network" ? undefined : 0
  let timer = 0
  let stopped = false
  let failed = false
  let hinted = false

  const schedule = (delay) => {
    clockTimers.clear(timer)
    timer = clockTimers.set(() => {
      timer = 0
      void sync()
    }, delay)
    if (timer && timer.unref) timer.unref()
  }

  async function sync() {
    try {
      const response = await requestAsync(url)
      if (!response || !response.ok) throw new Error("time endpoint HTTP " + (response ? response.status : "no response"))
      const remote = core.parseTimePayload(response.text)
      if (remote === undefined) throw new Error("unrecognized time payload")
      if (stopped) return
      offset = remote - now()
      // F5: a success is a transition out of failure, so the line that was
      // already here announces recovery as well - no separate log call.
      console.info("[timeline-timestamps] clock synced:", url, "offset:", offset, "ms", failed ? "(recovered)" : "")
      failed = false
      if (onSynced) onSynced()
      schedule(syncEvery)
    } catch (error) {
      if (stopped) return
      // F5: log on the failure TRANSITION only. ok -> fail says it (once, with
      // the capability fix); fail -> fail has nothing new to say, so a clock that
      // never recovers stays quiet while it retries on schedule. fail -> ok is the
      // "clock synced ... (recovered)" line above.
      if (!failed) {
        failed = true
        if (hinted) {
          // A later failure transition - the clock worked, then stopped working.
          // The state change is the news; the capability fix was already given,
          // and re-lecturing about plugin.toml at a user whose clock ran fine for
          // a week is noise, not information.
          console.error("[timeline-timestamps] network clock failed again:", url, error)
        } else {
          hinted = true
          console.error(
            "[timeline-timestamps] network clock failed:", url, error,
            "- stamps show", core.MISSING, "until it works; if the plugin was refused the network capability,", FIX_HINT + ".",
          )
        }
      }
      schedule(offset === undefined ? 60000 : syncEvery)
    }
  }

  return {
    // number once ready; undefined while a network sync has not yet succeeded,
    // which is what makes decideStamp render the loud marker.
    offset() {
      return offset
    },
    start() {
      if (source === "network") void sync()
    },
    stop() {
      stopped = true
      clockTimers.clear(timer)
      timer = 0
    },
    sync,
  }
}

module.exports = { createClock, FIX_HINT }
