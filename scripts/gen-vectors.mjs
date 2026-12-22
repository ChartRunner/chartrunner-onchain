#!/usr/bin/env node
// Generates test-vectors/v1.json from SPEC.md using an implementation that is independent of @chartrunner/verify
// (node:crypto, written from the spec, no shared code). The SDK tests then check that the SDK reproduces every vector,
// and the ChartRunner app checks the same file, so the public SDK and the app cannot drift apart silently.
//
//   node scripts/gen-vectors.mjs --check   exit 0 when the committed file equals what the spec produces (CI runs this)
//   node scripts/gen-vectors.mjs --write   rewrite the file (only for ADDING vectors; existing ones are frozen)
//
// Format v1 is frozen. A changed value for an existing vector means the implementation broke, not that the vector is stale.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const OUT = new URL("../test-vectors/v1.json", import.meta.url);

const sha = (...parts) => createHash("sha256").update(Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "utf8") : p)))).digest();
const shaHex = (text) => sha(text).toString("hex");

// ---- spec section 3: canonical row text ----
function canonical(row) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) throw new Error("a row must be a JSON object");
  const keys = Object.keys(row).sort(); // UTF-16 code unit order
  return `{${keys
    .map((k) => {
      const v = row[k];
      const ok = typeof v === "string" || typeof v === "boolean" || v === null || (typeof v === "number" && Number.isSafeInteger(v));
      if (!ok) throw new Error(`invalid value for ${k}`);
      return `${JSON.stringify(k)}:${JSON.stringify(v)}`;
    })
    .join(",")}}`;
}

// ---- spec section 4: tree ----
const leafHash = (text) => sha(Buffer.from([0x00]), text).toString("hex");
const nodeHash = (l, r) => sha(Buffer.from([0x01]), Buffer.from(l, "hex"), Buffer.from(r, "hex")).toString("hex");

function tree(rows) {
  if (rows.length === 0) throw new Error("empty");
  const leaves = rows.map((r) => ({ text: canonical(r), hash: leafHash(canonical(r)) })).sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0));
  for (let i = 1; i < leaves.length; i++) if (leaves[i].hash === leaves[i - 1].hash) throw new Error("duplicate");
  const levels = [leaves.map((l) => l.hash)];
  while (levels.at(-1).length > 1) {
    const cur = levels.at(-1);
    const next = [];
    for (let i = 0; i < cur.length; i += 2) next.push(i + 1 < cur.length ? nodeHash(cur[i], cur[i + 1]) : cur[i]);
    levels.push(next);
  }
  const proof = (index) => {
    const steps = [];
    let i = index;
    for (let l = 0; l < levels.length - 1; l++) {
      const sib = i % 2 === 0 ? i + 1 : i - 1;
      if (sib < levels[l].length) steps.push({ side: i % 2 === 0 ? "R" : "L", hash: levels[l][sib] });
      i = Math.floor(i / 2);
    }
    return steps;
  };
  return { leaves, root: levels.at(-1)[0], count: leaves.length, proof };
}

const memo = (kind, id, root, count) => `chartrunner:v1:${kind}:${id}:${root}:${count}`;

// ---- spec section 2.2: kinds registry ----
const KINDS = [
  { kind: "freeplay", signer: "operator", status: "active", count: "any" },
  { kind: "daily", signer: "operator", status: "active", count: "any" },
  { kind: "cup", signer: "operator", status: "active", count: "any" },
  { kind: "xp", signer: "operator", status: "reserved", count: "any" },
  { kind: "map", signer: "user", status: "planned", count: "one" },
  { kind: "strategy", signer: "user", status: "planned", count: "one" },
  { kind: "bot", signer: "user", status: "planned", count: "one" },
  { kind: "backtest", signer: "user", status: "planned", count: "one" },
  // Appended (SPEC 9: the registry only grows, vectors are only appended).
  { kind: "dailyrun", signer: "operator", status: "active", count: "any" },
  { kind: "dailyrace", signer: "operator", status: "active", count: "any" },
  { kind: "battle", signer: "operator", status: "active", count: "any" },
  { kind: "cupreg", signer: "operator", status: "active", count: "one" },
  { kind: "cupfield", signer: "operator", status: "active", count: "any" },
  { kind: "cuppay", signer: "operator", status: "active", count: "any" },
];

// ---- spec section 5: leaf schemas ----
const userHash = (id) => shaHex(`chartrunner:user:${id}`);
const handleHash = (h) => shaHex(`chartrunner:handle:${h.toLowerCase()}`);
const runHash = (id) => shaHex(`chartrunner:run:${id}`);

const cupLeaf = (cupId, s) => ({ v: 1, k: "cup", id: cupId, rank: s.rank, u: userHash(s.userId), h: handleHash(s.name), eq: s.equity, pct: s.pnlPct, tr: s.trades, dq: s.disqualified, fh: s.fillsHash });
const boardLeaf = (kind, date, r) => ({ v: 1, k: kind, d: date, rank: r.rank, u: userHash(r.userId), h: handleHash(r.handle), s: r.score, dist: r.distance, r: runHash(r.runId) });
// SPEC 7.3 / 7.4
const dailyRunLeaf = (date, r) => ({ v: 1, k: "dailyrun", d: date, rank: r.rank, u: userHash(r.userId), h: handleHash(r.handle), s: r.score, dist: r.distance, hc: r.hardcore, fin: r.finished, r: runHash(r.runId) });
const dailyRaceLeaf = (date, r) => ({ v: 1, k: "dailyrace", d: date, rank: r.rank, u: userHash(r.userId), h: handleHash(r.handle), ft: r.finishTick, dist: r.distance, hc: r.hardcore, r: runHash(r.runId) });
// SPEC 7.5
const battleLeaf = (windowId, s) => ({ v: 1, k: "battle", id: windowId, b: s.battleId, rank: s.rank, u: userHash(s.userId), h: handleHash(s.name), eq: s.equity, pct: s.pnlPct, tr: s.trades, out: s.out, fin: s.finished, fh: s.fillsHash });

// SPEC 7.6
const prizeHash = (p) => (p.kind === "none" ? null : shaHex(`chartrunner:prize:${p.kind === "host" ? p.text : canonical(p.sponsor)}`));
const cupRegLeaf = (r) => ({
  v: 1, k: "cupreg", id: r.cupId, mk: r.markets.join(","), bal: r.startBalance, dur: r.durationS, lev: r.maxLeverage, max: r.maxParticipants, start: r.startsAt,
  entry: r.entry, stage: r.stage, fin: r.finalSize, mode: r.mode, copy: r.copyAllowed, bdg: r.badge, qual: r.qualifierId, terms: r.termsSha256, geo: [...r.geoBlock].sort().join(","), pk: r.prize.kind, ph: prizeHash(r.prize),
});
// SPEC 7.7
const cupFieldLeaf = (cupId, s) => ({ v: 1, k: "cupfield", id: cupId, u: userHash(s.userId), h: handleHash(s.name) });
// SPEC 7.8
const cupPayLeaf = (cupId, p) => ({ v: 1, k: "cuppay", id: cupId, rank: p.rank, u: userHash(p.userId), h: handleHash(p.name), mint: p.mint, amt: p.amount, to: p.to, sig: p.signature, salt: p.salt });

// ---- inputs (all synthetic) ----
const canonicalCases = [
  ["key order and no whitespace", { s: 1, id: "a" }],
  ["all value types", { str: "x", int: -42, zero: 0, t: true, f: false, n: null }],
  ["largest safe integers", { max: 9007199254740991, min: -9007199254740991 }],
  ["string escaping", { q: 'say "hi"', bs: "a\\b", nl: "line\nbreak", tab: "\t", nul: "\u0000", bell: "\u0007", del: "\u007f" }],
  ["non-ASCII stays literal UTF-8", { name: "Zoë", city: "東京", emoji: "🚀", sep: " " }],
  ["keys sort by UTF-16 code unit, not code point", { "～": 1, "😀": 2, "é": 3, a: 4, B: 5, "": 6 }],
  ["empty object", {}],
];

const invalidRows = [
  ["float", { s: 1.5 }],
  ["unsafe integer", { s: 9007199254740992 }],
  ["nested object", { o: { a: 1 } }],
  ["array", { a: [1, 2] }],
];

const rowsN = (n) => Array.from({ length: n }, (_, i) => ({ i, name: `p${i}`, ok: i % 2 === 0, none: null }));

const treeCases = [
  ["one row: root is the leaf hash", [{ id: "a", s: 1 }]],
  ["two rows", [{ id: "a", s: 1 }, { id: "b", s: 2 }]],
  ["three rows: last node promoted", [{ id: "c", s: 3 }, { id: "a", s: 1 }, { id: "b", s: 2 }]],
  ["four rows: full tree", rowsN(4)],
  ["five rows: promotion across two levels", rowsN(5)],
  ["seven rows", rowsN(7)],
];

const duplicateCases = [
  ["same row twice", [{ id: "a", s: 1 }, { id: "a", s: 1 }]],
  ["same row with a different key order", [{ id: "a", s: 1 }, { s: 1, id: "a" }]],
];

const cupId = "cup-vector-1";
const standings = [
  { rank: 1, userId: "user-0001", name: "Alice", equity: "11250.500000", pnlPct: "12.5050", trades: 14, disqualified: false, fillsHash: "a".repeat(64) },
  { rank: 2, userId: "user-0002", name: "Bob", equity: "10100.000000", pnlPct: "1.0000", trades: 3, disqualified: false, fillsHash: "b".repeat(64) },
  { rank: 3, userId: "user-0003", name: "Cy", equity: "5000.000000", pnlPct: "-50.0000", trades: 40, disqualified: true, fillsHash: "c".repeat(64) },
];

const boardDate = "2026-10-02";
const boardRows = [
  { rank: 1, userId: "user-0001", handle: "Alice", runId: "run-0001", score: 90, distance: 20 },
  { rank: 2, userId: "user-0002", handle: "bob", runId: "run-0002", score: 75, distance: 18 },
  { rank: 2, userId: "user-0003", handle: "Cy", runId: "run-0003", score: 75, distance: 30 },
];

// Daily Run: sorted by score desc (ties share a rank); a HARDCORE row and a best run that did not survive.
const dailyModesDate = "2026-10-12";
const dailyRunRows = [
  { rank: 1, userId: "user-0001", handle: "Alice", runId: "run-0101", score: 120, distance: 41, hardcore: true, finished: true },
  { rank: 2, userId: "user-0002", handle: "bob", runId: "run-0102", score: 88, distance: 35, hardcore: false, finished: true },
  { rank: 2, userId: "user-0003", handle: "Cy", runId: "run-0103", score: 88, distance: 22, hardcore: false, finished: false },
  { rank: 4, userId: "user-0004", handle: "Dee", runId: "run-0104", score: 0, distance: 3, hardcore: true, finished: false },
];
// Daily Race: arrived races only, sorted by finish tick asc (ties share a rank).
const dailyRaceRows = [
  { rank: 1, userId: "user-0002", handle: "bob", runId: "run-0201", finishTick: 5400, distance: 60, hardcore: false },
  { rank: 1, userId: "user-0003", handle: "Cy", runId: "run-0202", finishTick: 5400, distance: 60, hardcore: true },
  { rank: 3, userId: "user-0001", handle: "Alice", runId: "run-0203", finishTick: 7199, distance: 60, hardcore: false },
];

// Battles: two battles frozen in one 4-hour window (2026-10-19 04:00 to 08:00 UTC), one leaf per standing. A Last Man
// Standing battle (a knocked-out player) and a Profit Race battle (a player who reached the target), a negative
// return, zero exits, and the same account in both battles.
const battleWindow = "2026-10-19T04";
const BATTLE_A = "3f2b9c1e-8d4a-4b6f-9e21-7c5d0a1b2e3f";
const BATTLE_B = "a0c4e6f8-1b3d-4f5a-8c7e-9d0b2a4c6e81";
const battleStandings = [
  { battleId: BATTLE_A, rank: 1, userId: "user-0001", name: "Alice", equity: "10842.120000", pnlPct: "8.4212", trades: 8, out: false, finished: false, fillsHash: "d".repeat(64) },
  { battleId: BATTLE_A, rank: 2, userId: "user-0002", name: "Bob", equity: "9731.500000", pnlPct: "-2.6850", trades: 5, out: false, finished: false, fillsHash: "e".repeat(64) },
  { battleId: BATTLE_A, rank: 3, userId: "user-0003", name: "Cy", equity: "0.000000", pnlPct: "-100.0000", trades: 12, out: true, finished: false, fillsHash: "f".repeat(64) },
  { battleId: BATTLE_B, rank: 1, userId: "user-0002", name: "Bob", equity: "11000.000000", pnlPct: "10.0000", trades: 3, out: false, finished: true, fillsHash: "1".repeat(64) },
  { battleId: BATTLE_B, rank: 2, userId: "user-0004", name: "Dee", equity: "10000.000000", pnlPct: "0.0000", trades: 0, out: false, finished: false, fillsHash: "2".repeat(64) },
];

// Cup registrations: a plain paper cup, a qualifier with a host's prize text, and a cup with terms, countries and a sponsor.
const regBase = { markets: ["BTCUSDT"], startBalance: "10000.000000", durationS: 900, maxLeverage: 20, maxParticipants: 8, startsAt: 1798000000000, entry: "open", stage: "single", finalSize: null, mode: "paper", copyAllowed: false, termsSha256: null, geoBlock: [], badge: false, qualifierId: null, prize: { kind: "none" } };
const registrations = [
  ["plain paper cup", { ...regBase, cupId }],
  ["qualifier with the host's prize text", { ...regBase, cupId: "cup-vector-2", markets: ["phx:SOL", "ETHUSDT"], entry: "invite", stage: "qualifier", finalSize: 4, copyAllowed: true, prize: { kind: "host", text: "A signed poster 🏆" } }],
  ["final with a badge", { ...regBase, cupId: "cup-vector-4", entry: "invite", stage: "final", badge: true, qualifierId: "cup-vector-2" }],
  ["terms, countries and a sponsor", { ...regBase, cupId: "cup-vector-3", termsSha256: "3".repeat(64), geoBlock: ["US", "DE", "GB"], prize: { kind: "sponsor", sponsor: { name: "Acme", url: "https://acme.example", pays: "500 USDC to the top 3", category: "third_party" } } }],
];
const TIMING = [
  ["a second before the planned start", 1797999999, null, true],
  ["at the planned start", 1798000000, null, false],
  ["before the planned start but after an earlier actual start", 1797999999, 1797999990000, false],
  ["block time unknown", null, null, false],
];

// The field counts from the start (inclusive) to the end (exclusive): start 1798000000000, end 900 s later.
const FIELD_TIMING = [
  ["at the start", 1798000000, true],
  ["a second before the end", 1798000899, true],
  ["a second before the start", 1797999999, false],
  ["at the end", 1798000900, false],
  ["block time unknown", null, false],
];

// SPEC 7.2.1: the fills hash `fh` of a cup or battle standing. Inputs are numbers as the server stores them; each value
// is written with toFixed (qty 10 decimals, price/fee/realized/net 8), negative zero without the sign.
const fixed = (v, d) => {
  const s = v.toFixed(d);
  return /^-0\.0+$/.test(s) ? s.slice(1) : s;
};
const fillObject = (f, i) => ({
  seq: i + 1,
  t: f.t,
  symbol: f.symbol,
  side: f.side,
  kind: f.kind,
  orderType: f.orderType,
  qty: fixed(f.qty, 10),
  price: fixed(f.price, 8),
  fee: fixed(f.fee, 8),
  realized: f.realized === null ? null : fixed(f.realized, 8),
  net: f.net === null ? null : fixed(f.net, 8),
  leverage: f.leverage,
});
const fillsText = (fills) => `[${fills.map((f, i) => canonical(fillObject(f, i))).join(",")}]`;
const fillsCases = [
  ["no fills", []],
  [
    "open, reduce with realized/net, final-sweep liquidation",
    [
      { t: 1760846400000, symbol: "SOL", side: "long", kind: "open", orderType: "market", qty: 12.5, price: 187.4321, fee: 1.17145063, realized: null, net: null, leverage: 5 },
      { t: 1760847300250, symbol: "SOL", side: "long", kind: "reduce", orderType: "market", qty: 5, price: 191.2, fee: 0.478, realized: 18.8395, net: 18.3615, leverage: 5 },
      { t: 1760860799999, symbol: "SOL", side: "long", kind: "liquidation", orderType: "liquidation", qty: 7.5, price: 150.12345678, fee: 0, realized: null, net: -280.4627, leverage: 5 },
    ],
  ],
  [
    "negative zero is written without the sign",
    [{ t: 1760846400000, symbol: "BTC", side: "short", kind: "close", orderType: "market", qty: -0.00000000001, price: 65000, fee: 0, realized: -0.000000001, net: -0.0000000004, leverage: 1 }],
  ],
];

const R = "0e35f6c675e52d251f7e0b25c5fb5d8b728344eea7f519f70ffc950651d95f92";
const validMemos = [
  ["chartrunner:v1:cup:cup-2026.10:" + R + ":3", { kind: "cup", id: "cup-2026.10", root: R, count: 3 }],
  ["chartrunner:v1:daily:2026-10-02:" + R + ":1", { kind: "daily", id: "2026-10-02", root: R, count: 1 }],
  ["chartrunner:v1:freeplay:2026-10-02:" + R + ":999999999", { kind: "freeplay", id: "2026-10-02", root: R, count: 999999999 }],
  ["chartrunner:v1:xp:" + "a".repeat(64) + ":" + R + ":12", { kind: "xp", id: "a".repeat(64), root: R, count: 12 }],
  ["chartrunner:v1:cup:A_b.c-9:" + R + ":42", { kind: "cup", id: "A_b.c-9", root: R, count: 42 }],
  ["chartrunner:v1:map:ent_01J9.x-y:" + R + ":1", { kind: "map", id: "ent_01J9.x-y", root: R, count: 1 }],
  ["chartrunner:v1:strategy:s-1:" + R + ":1", { kind: "strategy", id: "s-1", root: R, count: 1 }],
  ["chartrunner:v1:bot:b-1:" + R + ":1", { kind: "bot", id: "b-1", root: R, count: 1 }],
  ["chartrunner:v1:backtest:bt-1:" + R + ":1", { kind: "backtest", id: "bt-1", root: R, count: 1 }],
  ["chartrunner:v1:dailyrun:2026-10-12:" + R + ":4", { kind: "dailyrun", id: "2026-10-12", root: R, count: 4 }],
  ["chartrunner:v1:dailyrace:2026-10-12:" + R + ":3", { kind: "dailyrace", id: "2026-10-12", root: R, count: 3 }],
  ["chartrunner:v1:battle:2026-10-19T04:" + R + ":5", { kind: "battle", id: "2026-10-19T04", root: R, count: 5 }],
  ["chartrunner:v1:battle:2026-10-19T20:" + R + ":10000", { kind: "battle", id: "2026-10-19T20", root: R, count: 10000 }],
  ["chartrunner:v1:battle:2028-02-29T00:" + R + ":1", { kind: "battle", id: "2028-02-29T00", root: R, count: 1 }],
  ["chartrunner:v1:cupreg:cup-2026.10:" + R + ":1", { kind: "cupreg", id: "cup-2026.10", root: R, count: 1 }],
  ["chartrunner:v1:cupfield:cup-2026.10:" + R + ":16", { kind: "cupfield", id: "cup-2026.10", root: R, count: 16 }],
  ["chartrunner:v1:cuppay:cup-2026.10:" + R + ":3", { kind: "cuppay", id: "cup-2026.10", root: R, count: 3 }],
];
const invalidMemos = [
  ["empty", ""],
  ["trailing space", `chartrunner:v1:cup:x:${R}:3 `],
  ["leading space", ` chartrunner:v1:cup:x:${R}:3`],
  ["trailing newline", `chartrunner:v1:cup:x:${R}:3\n`],
  ["other version", `chartrunner:v2:cup:x:${R}:3`],
  ["unknown kind", `chartrunner:v1:nope:x:${R}:3`],
  ["uppercase kind", `chartrunner:v1:CUP:x:${R}:3`],
  ["uppercase root", `chartrunner:v1:cup:x:${R.toUpperCase()}:3`],
  ["short root", `chartrunner:v1:cup:x:${R.slice(1)}:3`],
  ["zero count", `chartrunner:v1:cup:x:${R}:0`],
  ["leading-zero count", `chartrunner:v1:cup:x:${R}:03`],
  ["ten-digit count", `chartrunner:v1:cup:x:${R}:1000000000`],
  ["extra field", `chartrunner:v1:cup:x:${R}:3:extra`],
  ["empty id", `chartrunner:v1:cup::${R}:3`],
  ["id too long", `chartrunner:v1:cup:${"a".repeat(65)}:${R}:3`],
  ["id with a space", `chartrunner:v1:cup:a b:${R}:3`],
  ["legacy cr1 memo", `cr1:map:Example:${"ab".repeat(32)}`],
  ["user kind with count 2", `chartrunner:v1:map:e1:${R}:2`],
  ["user kind with a free-text name as id", `chartrunner:v1:map:My Map:${R}:1`],
  ["hyphenated kind", `chartrunner:v1:daily-run:2026-10-12:${R}:3`],
  ["kind with an underscore", `chartrunner:v1:daily_race:2026-10-12:${R}:3`],
  ["mixed-case new kind", `chartrunner:v1:dailyRun:2026-10-12:${R}:3`],
  ["battle window hour not a multiple of 4", `chartrunner:v1:battle:2026-10-19T03:${R}:3`],
  ["battle window hour 24", `chartrunner:v1:battle:2026-10-19T24:${R}:3`],
  ["battle window on a date that does not exist", `chartrunner:v1:battle:2026-02-30T00:${R}:3`],
  ["battle window on Feb 29 of a common year", `chartrunner:v1:battle:2026-02-29T00:${R}:3`],
  ["battle window without the T", `chartrunner:v1:battle:2026-10-1904:${R}:3`],
  ["battle window with only a date", `chartrunner:v1:battle:2026-10-19:${R}:3`],
  ["battle window with a one-digit hour", `chartrunner:v1:battle:2026-10-19T4:${R}:3`],
  ["battle window with a lowercase t", `chartrunner:v1:battle:2026-10-19t04:${R}:3`],
  ["uppercase battle kind", `chartrunner:v1:BATTLE:2026-10-19T04:${R}:3`],
  ["mixed-case battle kind", `chartrunner:v1:Battle:2026-10-19T04:${R}:3`],
  ["battle anchor over 10000 leaves", `chartrunner:v1:battle:2026-10-19T04:${R}:10001`],
  ["cup registration with count 2", `chartrunner:v1:cupreg:cup-1:${R}:2`],
  ["mixed-case cup registration kind", `chartrunner:v1:cupReg:cup-1:${R}:1`],
  ["hyphenated cup field kind", `chartrunner:v1:cup-field:cup-1:${R}:3`],
  ["mixed-case cup payment kind", `chartrunner:v1:cupPay:cup-1:${R}:3`],
  ["cup payment with count 0", `chartrunner:v1:cuppay:cup-1:${R}:0`],
];

// ---- spec section 10: legacy cr1 (read-only) ----
const H = "ab".repeat(32);
const validCr1 = [
  [`cr1:map:First map:${H}`, { version: "cr1", kind: "map", name: "First map", contentHash: H }],
  [`cr1:map:Map 🗺:${H}`, { version: "cr1", kind: "map", name: "Map 🗺", contentHash: H }],
];
const invalidCr1 = [
  ["unknown legacy kind", `cr1:strategy:Name:${H}`],
  ["empty name", `cr1:map::${H}`],
  ["name over 64 UTF-8 bytes", `cr1:map:${"é".repeat(33)}:${H}`],
  ["colon in name", `cr1:map:a:b:${H}`],
  ["uppercase hash", `cr1:map:Name:${H.toUpperCase()}`],
  ["other version", `cr2:map:Name:${H}`],
];
function parseCr1(text) {
  const p = text.split(":");
  if (p.length !== 4 || p[0] !== "cr1" || p[1] !== "map" || p[2] === "" || Buffer.byteLength(p[2], "utf8") > 64 || !/^[0-9a-f]{64}$/.test(p[3])) return null;
  return { version: "cr1", kind: p[1], name: p[2], contentHash: p[3] };
}

// ---- build ----
function treeVector(name, kind, id, rows) {
  const t = tree(rows);
  return {
    name,
    kind,
    id,
    rows,
    sortedLeaves: t.leaves.map((l) => ({ canonical: l.text, hash: l.hash })),
    root: t.root,
    count: t.count,
    memo: memo(kind, id, t.root, t.count),
    proofs: t.leaves.map((l, index) => ({ index, leaf: l.text, proof: t.proof(index) })),
  };
}

function rejects(rows) {
  try {
    tree(rows);
    return false;
  } catch {
    return true;
  }
}

// SPEC 2.2 / 7.5: a battle id is YYYY-MM-DDTHH, HH in 00 04 08 12 16 20, on a real date; at most 10000 leaves.
function battleWindowOk(id) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(00|04|08|12|16|20)$/.exec(id);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return d <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
}

function parseV1(text) {
  const m = /^chartrunner:v1:([a-z]+):([A-Za-z0-9._-]{1,64}):([0-9a-f]{64}):([1-9][0-9]{0,8})$/.exec(text);
  const k = m && KINDS.find((x) => x.kind === m[1]);
  if (!k || (k.count === "one" && m[4] !== "1")) return null;
  if (k.kind === "battle" && (!battleWindowOk(m[2]) || Number(m[4]) > 10000)) return null;
  return { kind: m[1], id: m[2], root: m[3], count: Number(m[4]) };
}

function build() {
  for (const [text, fields] of validMemos) if (JSON.stringify(parseV1(text)) !== JSON.stringify(fields)) throw new Error(`memo vector wrong: ${text}`);
  for (const [name, text] of invalidMemos) if (parseV1(text) !== null) throw new Error(`invalid memo accepted: ${name}`);
  for (const [text, fields] of validCr1) if (JSON.stringify(parseCr1(text)) !== JSON.stringify(fields)) throw new Error(`cr1 vector wrong: ${text}`);
  for (const [name, text] of invalidCr1) if (parseCr1(text) !== null) throw new Error(`invalid cr1 accepted: ${name}`);
  for (const [name, row] of invalidRows) if (!rejects([row])) throw new Error(`invalid row accepted: ${name}`);
  for (const [name, rows] of duplicateCases) if (!rejects(rows)) throw new Error(`duplicate accepted: ${name}`);

  const cupLeaves = standings.map((s) => cupLeaf(cupId, s));
  const boardLeaves = boardRows.map((r) => boardLeaf("daily", boardDate, r));
  const runLeaves = dailyRunRows.map((r) => dailyRunLeaf(dailyModesDate, r));
  const raceLeaves = dailyRaceRows.map((r) => dailyRaceLeaf(dailyModesDate, r));
  const battleLeaves = battleStandings.map((s) => battleLeaf(battleWindow, s));
  const fieldLeaves = standings.map((s) => cupFieldLeaf(cupId, s));
  // Three winners; the first two were paid in one transaction. Mint, wallets, signatures and salts are made up.
  const payments = standings.slice(0, 3).map(({ userId, name, rank }, i) => ({
    userId, name, rank,
    mint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
    amount: ["500000000", "300000000", "18446744073709551615"][i],
    to: "123456789".repeat(4) + "ABC"[i],
    signature: (i < 2 ? "2" : "3").repeat(88),
    salt: "abc"[i].repeat(64),
  }));
  const payLeaves = payments.map((p) => cupPayLeaf(cupId, p));
  for (const [name, blockTime, actual, counts] of TIMING) {
    const ok = blockTime !== null && blockTime * 1000 < regBase.startsAt && (actual === null || blockTime * 1000 < actual);
    if (ok !== counts) throw new Error(`timing vector wrong: ${name}`);
  }
  const a = leafHash(canonical({ id: "a", s: 1 }));
  const b = leafHash(canonical({ id: "b", s: 2 }));

  return {
    format: "chartrunner-anchor-test-vectors",
    formatVersion: 1,
    spec: "SPEC.md (chartrunner:v1)",
    note: "Frozen. Values are produced by scripts/gen-vectors.mjs from the spec with node:crypto, independently of @chartrunner/verify. Never edit a value; only append new vectors.",
    memoProgramId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
    kinds: KINDS,
    pseudonyms: [
      { fn: "userHash", input: "user-0001", output: userHash("user-0001") },
      { fn: "handleHash", input: "Alice", output: handleHash("Alice") },
      { fn: "handleHash", input: "ALICE", output: handleHash("ALICE") },
      { fn: "runHash", input: "run-0001", output: runHash("run-0001") },
    ],
    canonical: canonicalCases.map(([name, row]) => ({ name, row, canonical: canonical(row), leafHash: leafHash(canonical(row)) })),
    invalidRows: invalidRows.map(([name, row]) => ({ name, row })),
    nodes: [{ left: a, right: b, node: nodeHash(a, b) }],
    trees: treeCases.map(([name, rows], i) => treeVector(name, "cup", `vector-${i + 1}`, rows)),
    duplicates: duplicateCases.map(([name, rows]) => ({ name, rows })),
    cup: { cupId, standings, leaves: cupLeaves, ...pick(treeVector("cup leaves from standings", "cup", cupId, cupLeaves)) },
    board: { kind: "daily", date: boardDate, rows: boardRows, leaves: boardLeaves, ...pick(treeVector("daily board leaves", "daily", boardDate, boardLeaves)) },
    memos: {
      valid: validMemos.map(([text, fields]) => ({ text, fields })),
      invalid: invalidMemos.map(([name, text]) => ({ name, text })),
    },
    legacyCr1: {
      valid: validCr1.map(([text, fields]) => ({ text, fields })),
      invalid: invalidCr1.map(([name, text]) => ({ name, text })),
    },
    // Appended for the dailyrun / dailyrace kinds (SPEC 7.3, 7.4).
    dailyRun: { kind: "dailyrun", date: dailyModesDate, rows: dailyRunRows, leaves: runLeaves, ...withProofs(treeVector("dailyrun board leaves", "dailyrun", dailyModesDate, runLeaves)) },
    dailyRace: { kind: "dailyrace", date: dailyModesDate, rows: dailyRaceRows, leaves: raceLeaves, ...withProofs(treeVector("dailyrace board leaves", "dailyrace", dailyModesDate, raceLeaves)) },
    // Appended for the battle kind (SPEC 7.5).
    battle: { kind: "battle", window: battleWindow, standings: battleStandings, leaves: battleLeaves, ...withProofs(treeVector("battle leaves of one window", "battle", battleWindow, battleLeaves)) },
    // Appended with the written-down `fh` definition (SPEC 7.2.1).
    fillsHash: fillsCases.map(([name, fills]) => ({ name, fills, canonical: fillsText(fills), hash: shaHex(fillsText(fills)) })),
    // Appended for the cupreg / cupfield kinds (SPEC 7.6, 7.7).
    cupReg: registrations.map(([name, rules]) => ({ name, rules, leaf: cupRegLeaf(rules), canonical: canonical(cupRegLeaf(rules)), ...pick(treeVector(name, "cupreg", rules.cupId, [cupRegLeaf(rules)])) })),
    cupRegTiming: { start: regBase.startsAt, cases: TIMING.map(([name, blockTime, actualStart, counts]) => ({ name, blockTime, actualStart, counts })) },
    cupFieldTiming: { start: regBase.startsAt, end: regBase.startsAt + 900000, cases: FIELD_TIMING.map(([name, blockTime, counts]) => ({ name, blockTime, counts })) },
    cupField: { kind: "cupfield", cupId, players: standings.map(({ userId, name }) => ({ userId, name })), leaves: fieldLeaves, ...withProofs(treeVector("cup field of a frozen cup", "cupfield", cupId, fieldLeaves)) },
    // Appended for the cuppay kind (SPEC 7.8).
    cupPay: { kind: "cuppay", cupId, payments, leaves: payLeaves, ...withProofs(treeVector("prizes paid for a cup", "cuppay", cupId, payLeaves)) },
  };
}

const pick = (t) => ({ root: t.root, count: t.count, memo: t.memo });
const withProofs = (t) => ({ ...pick(t), sortedLeaves: t.sortedLeaves, proofs: t.proofs });

const text = `${JSON.stringify(build(), null, 2)}\n`;
const mode = process.argv[2];
if (mode === "--write") {
  writeFileSync(OUT, text);
  console.log(`wrote ${OUT.pathname}`);
} else if (mode === "--check") {
  let current = "";
  try {
    current = readFileSync(OUT, "utf8");
  } catch {
    // missing file is a mismatch
  }
  if (current !== text) {
    console.error("test-vectors/v1.json does not match what the spec produces. Existing vectors are frozen: find out what changed.");
    process.exit(1);
  }
  console.log("test-vectors/v1.json matches the spec");
} else {
  console.error("usage: node scripts/gen-vectors.mjs --check | --write");
  process.exit(2);
}
