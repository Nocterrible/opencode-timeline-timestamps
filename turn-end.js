// The turn-end rule, as pure data. Deliberately imports NOTHING - like
// stamp-core.js, the node harness loads this exact file unchanged and the host
// VM resolves it as a local plugin module (opencode.d.ts:11796, quoted in the
// stamp-core.js header).
//
// WHY THIS FILE EXISTS (0.2.3): the footer label became `assistant turn end: `,
// and under that word we print the turn's TRUE END, not an anchor hedge. The
// end is computed from message rows the window half reads through the app's own
// server: ctx.GetService("Server") - ServerService, opencode.d.ts:9856-9862 -
// whose Resource(path, version) is "A GET of `path`, cached until `version`
// changes. Safe in a render: synchronous, window redraws when the answer
// lands." A GET needs no capability: the Capability enum (opencode.d.ts:316)
// is 12 members and none of them gates a read, and the contract doc (api.md at
// commit dbcbf8dc, the last true-1.21 revision) scopes `server-write` verbatim
// to "`Server.RequestAsync` non-GET/HEAD, `Server.PairAsync`, `Server.RpcAsync`,
// `Composer.SendAttachment`". plugin.toml therefore declares nothing new.
//
// THE RULE, in the openapi's turn words ("A turn runs from the first prompt
// after the session was last idle until its next idle marker ... In sessions
// without any idle marker, a prompt's turn spans until the next user
// message."): from the anchor row (the footer's messageId - the host pins it to
// the turn's FIRST assistant message so it stays stable across steps) walk
// forward in `created` order and stop BEFORE the next `user` row. `idle` rows
// do NOT stop the walk: one live session showed 14 idle rows inside a single
// turn, so stopping at the first would truncate every long turn. The end is the
// maximum FINITE `time.completed` over the assistant rows in that span. Rows
// without a completed (or with a non-finite one) are ignored, never
// substituted. No usable completed, no anchor, or a walk past MAX_WALK_ROWS ->
// an `unknown` verdict with its reason; init.js renders NOTHING on unknown
// rather than print a number it did not read.
//
// THE WIRE (2.6.3 openapi + a 30-file census of real page bodies from the
// running 2.6.3 server, F:\workspace\scratch\fixture-023c\, 2026-12-18,
// positive control: 2125 row ids = the exact sum of per-file counts). GET
// /api/session/{sid}/message answers {data, cursor:{previous,next}}; the query
// params are limit ("When omitted, the endpoint returns its default page size"
// - the size is NOT stated, so we always send one), order ("desc for newest
// first or asc for oldest first"; its default is likewise unstated, so we
// always send it) and cursor ("Do not combine with order" - so cursor pages
// drop order). Measured: limit=200 returns 200 rows at HTTP 200; limit=1000
// answers HTTP 400. Hence PAGE_LIMIT = 200. But limit is a REQUEST, not a page
// size: observed page bodies run 8, 10, 12, 88, 107, 200 rows - the server
// cuts at group boundaries - and cursor.next was NON-NULL on every single page
// observed, so "no cursor" must never be treated as end-of-session. Progress,
// not cursor absence, is what terminates the walk (init.js): a page
// contributing no new row ids, or a repeated cursor token, stops it with the
// no-progress verdict.
//
// THE FLAT ROW, and its two nested traps (census: data[].id, time, type,
// agent, model, content[], snapshot). row.type values observed on the live
// wire: assistant, user, idle, synthetic. Only row.type === "user" terminates
// the walk: content[].type ALSO EXISTS (part-level: "tool", "text", ...) and a
// nested type can never legitimately read as the row's own. Likewise
// content[].time = {created, completed, ran} carries its OWN completed - only
// row.time.completed enters the max. time.completed is assistant-only
// (user/idle/synthetic carry created alone), which is why rows without a
// usable completed are ignored rather than substituted.
//
// PSYCHOSCRIPT DISCIPLINE (shared with stamp-core.js): no Intl and no Date of
// any kind in this file; no Map/Set (their builtins are unproven from plugin
// files - plain objects and key arrays only); sort ties are broken explicitly
// because Array.prototype.sort stability is unproven here.

const PAGE_LIMIT = 200 // measured: accepted at 200, HTTP 400 at 1000
// 40, and the reason: this is a RUNAWAY guard, not a budget. Pages can be as
// small as 8 rows on the observed wire (census sizes 8..200), so a page-count
// cap cannot bound the row count - MAX_ROWS below is the binding stop and
// MAX_PAGES only catches a cursor loop that somehow keeps delivering rows.
const MAX_PAGES = 40
const MAX_ROWS = 1000 // merged-row cap across pages - over it, verdict unknown
const MAX_WALK_ROWS = 1000 // examined-row cap inside the forward walk

function finiteMs(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

// Rows carry `type` on the wire; the harness fixtures use `role` as well, and
// TurnSummary has used role since 0.2.2 - read either, lowercase, no guessing.
// ONLY this row-level value decides boundaries. content[].type is a PART-level
// field ("tool", "text", ...) and the census observed row types assistant /
// user / idle / synthetic - a nested "user" must never terminate a walk
// (leg 21.11 pins that).
function rowType(row) {
  const raw = row.type !== undefined ? row.type : row.role
  return typeof raw === "string" ? raw.toLowerCase() : ""
}

function rowId(row) {
  return typeof row.id === "string" ? row.id : ""
}

// turnEndFrom(rows, anchorId) -> { kind: "end", ms, walked, bounded }
//                         or   { kind: "unknown", reason }
// `rows` may arrive in ANY order (the wire returns newest-first; the rule must
// not depend on it). `anchorId` is the footer's messageId.
//   walked  - rows the forward walk examined, anchor and terminating user row
//             included (a diagnostic for triage, never part of the number).
//   bounded - false means the walk ran to the end of `rows` without meeting a
//             terminating user row: the NEWEST turn, where there is no next
//             prompt yet and the max over what exists IS the end.
function turnEndFrom(rows, anchorId) {
  if (!Array.isArray(rows) || typeof anchorId !== "string" || anchorId === "") {
    return { kind: "unknown", reason: "anchor-not-in-rows" }
  }
  // Decorate with the input index, sort a copy ascending by created, break
  // ties on that index. A row whose created is missing or non-finite is
  // normalised to 0 so the comparator never subtracts infinities; its real
  // position is unknowable and the earliest known place is the honest floor.
  const order = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row || typeof row !== "object") continue
    const created = finiteMs(row.time ? row.time.created : undefined)
    order.push({ row, idx: i, created: created === undefined ? 0 : created })
  }
  order.sort(function (a, b) {
    if (a.created < b.created) return -1
    if (a.created > b.created) return 1
    return a.idx - b.idx
  })
  let anchorAt = -1
  for (let i = 0; i < order.length; i++) {
    if (rowId(order[i].row) === anchorId) {
      anchorAt = i
      break
    }
  }
  if (anchorAt === -1) return { kind: "unknown", reason: "anchor-not-in-rows" }

  let maxCompleted
  let walked = 0
  let bounded = false
  for (let i = anchorAt; i < order.length; i++) {
    if (walked >= MAX_WALK_ROWS) return { kind: "unknown", reason: "capped" } // never a partial number
    walked += 1
    const row = order[i].row
    const type = rowType(row)
    if (type === "user") {
      bounded = true
      break
    }
    // Only assistant rows contribute a completed: an idle row's own time must
    // never be substituted for the turn's end. And only ROW-level time counts -
    // content[].time carries its own {created, completed, ran} and must never
    // enter the max (leg 21.11 pins that trap too).
    if (type === "assistant") {
      const done = finiteMs(row.time ? row.time.completed : undefined)
      if (done !== undefined && (maxCompleted === undefined || done > maxCompleted)) maxCompleted = done
    }
  }
  if (maxCompleted === undefined) return { kind: "unknown", reason: "no-completed" }
  return { kind: "end", ms: maxCompleted, walked, bounded }
}

// Zero-global percent encoding (gate F1): the global `encodeURIComponent` is
// NOT used anywhere in this half. Psychoscript builtins are unproven from a
// plugin file - the same bar this file refuses Map/Set on - and a
// ReferenceError escaping render permanently kills that message's footer until
// plugin reload (README:129); the node legs prove the logic, not the global's
// existence. Where the host offers Server.EncodeUri - "Percent-encodes text
// for a path or query" (opencode.d.ts:9865-9866) - init.js prefers it and
// injects it below; this function is the documented-absent fallback. It is
// TOTAL and never throws:
//   - unreserved set [A-Za-z0-9\-_.!~*'()] passes through byte-identical
//     (same charset encodeURIComponent leaves alone);
//   - everything else becomes its UTF-8 bytes in %XX, via explicit bit
//     arithmetic - no unescape/escape/Buffer/TextEncoder/fromCodePoint, no
//     global assumed at all. Above U+FFFF the encoding is CESU-8-style for
//     WELL-FORMED PAIRS AS WELL AS for lone surrogates - one %XX triplet per
//     UTF-16 code unit - where the JS global emits one correct 4-byte sequence
//     for a pair (U+1F600: %F0%9F%98%80) and throws URIError on a lone one.
//     Above the BMP, then, this function is TOTAL rather than exact, and the
//     divergence is pinned by the enc 14-17 legs in test/options.test.cjs
//     (U+1F600 -> %ED%A0%BD%ED%B8%80) so no future reader rediscovers it.
//     Accepted because the fallback runs only where the host lacks
//     Server.EncodeUri, and the values it is handed there - a session id, an
//     opaque cursor token - are ASCII on every observed wire;
//   - non-string input yields "" - a throw here would be the very bug.
const HEX = "0123456789ABCDEF"

function percentByte(byte) {
  return "%" + HEX.charAt((byte >> 4) & 15) + HEX.charAt(byte & 15)
}

function safeCode(code) {
  return (
    (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) ||
    code === 45 || code === 95 || code === 46 || code === 33 || code === 126 || code === 39 || code === 42 || code === 40 || code === 41
  )
}

function percentEncode(text) {
  if (typeof text !== "string") return ""
  let out = ""
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (safeCode(code)) {
      out += text.charAt(i)
    } else if (code < 0x80) {
      out += percentByte(code)
    } else if (code < 0x800) {
      out += percentByte(0xc0 | (code >> 6)) + percentByte(0x80 | (code & 0x3f))
    } else {
      out +=
        percentByte(0xe0 | (code >> 12)) +
        percentByte(0x80 | ((code >> 6) & 0x3f)) +
        percentByte(0x80 | (code & 0x3f))
    }
  }
  return out
}

function encoderFor(encode) {
  // init.js injects the host-preferring encoder (Server.EncodeUri first, this
  // file's percentEncode as fallback); with no injection, the pure local one
  // is used. A throwing host encoder is init's problem to catch - the CALL
  // SITES wrap these builders so no throw from path building escapes render.
  return typeof encode === "function" ? encode : percentEncode
}

function firstPagePath(sid, encode) {
  // limit AND order, always: the spec states neither default, so both are sent
  // explicitly. order=desc puts the newest turn rows on page 1, which is what
  // makes "anchor found => verdict final" true in init.js.
  return "/api/session/" + encoderFor(encode)(sid) + "/message?limit=" + PAGE_LIMIT + "&order=desc"
}

function nextPagePath(sid, cursor, encode) {
  // The same path with &cursor= and NO order - the openapi is verbatim: "Do
  // not combine with order". The cursor is opaque, so it is encoded verbatim.
  const enc = encoderFor(encode)
  return "/api/session/" + enc(sid) + "/message?limit=" + PAGE_LIMIT + "&cursor=" + enc(cursor)
}

// createWalk() accumulates pages across renders IDEMPOTENTLY. The same cached
// page is re-observed on every redraw ("cached until `version` changes" with
// the version pinned to 0), so addPage REPLACES whatever a token carried rather
// than appending - three observations of one page are one page, never three.
// Plain object + key array, no Map/Set.
function createWalk() {
  const byToken = {}
  const tokens = []
  return {
    // Stores (REPLACES, never appends) the page's rows under its token and
    // returns how many NEW unique row ids the page contributed. A zero return
    // is the no-progress signal: init.js must not keep paging - the census
    // found cursor.next non-null on every observed page, so only progress can
    // terminate the read loop.
    addPage(token, json) {
      const key = typeof token === "string" && token !== "" ? token : "first"
      const before = this.rows().length
      const data = json && Array.isArray(json.data) ? json.data : []
      if (!Object.prototype.hasOwnProperty.call(byToken, key)) tokens.push(key)
      byToken[key] = data
      return this.rows().length - before
    },
    // sawToken: has this token's page already been stored? A cursor pointing at
    // a token we already hold means the wire looped; re-requesting it would
    // re-read known pages forever (the second no-progress shape, init.js).
    sawToken(token) {
      const key = typeof token === "string" && token !== "" ? token : "first"
      return Object.prototype.hasOwnProperty.call(byToken, key)
    },
    // Merged rows in first-seen order, deduped by row id keeping the first
    // occurrence. Rows with no usable id cannot be deduped and are kept.
    rows() {
      const seen = {}
      const merged = []
      for (let t = 0; t < tokens.length; t++) {
        const data = byToken[tokens[t]]
        for (let i = 0; i < data.length; i++) {
          const row = data[i]
          if (!row || typeof row !== "object") continue
          const id = rowId(row)
          if (id === "") {
            merged.push(row)
            continue
          }
          const key = "id:" + id
          if (Object.prototype.hasOwnProperty.call(seen, key)) continue
          seen[key] = true
          merged.push(row)
        }
      }
      return merged
    },
    pages() {
      return tokens.length
    },
    overLimit() {
      return tokens.length > MAX_PAGES || this.rows().length > MAX_ROWS
    },
    // done: paging must stop on this walk (a cap was reached). The row cap is
    // the binding one in practice: 1000 rows arrive inside 5 pages of 200.
    done() {
      return this.overLimit()
    },
  }
}

module.exports = {
  PAGE_LIMIT,
  MAX_PAGES,
  MAX_ROWS,
  MAX_WALK_ROWS,
  turnEndFrom,
  percentEncode,
  firstPagePath,
  nextPagePath,
  createWalk,
}
