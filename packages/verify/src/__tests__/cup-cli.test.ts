import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cupFieldLeavesFromStandings, cupRegLeaf, formatMemo, merkleRoot, type CupRules, type LeafEntry } from "../index.ts";
import { main } from "../cli.ts";

// A cup registration through the CLI: the root alone is not enough, it must also be written before the start (SPEC 7.6).

const START = 1_798_000_000_000;
const OPERATOR = "So11111111111111111111111111111111111111112";
const SIG = "5".repeat(88);
const rules: CupRules = { cupId: "cup-1", markets: ["BTCUSDT"], startBalance: "10000.000000", durationS: 900, maxLeverage: 20, maxParticipants: 8, startsAt: START, entry: "open", stage: "single", finalSize: null, mode: "paper", copyAllowed: false, termsSha256: null, geoBlock: [], badge: false, qualifierId: null, prize: { kind: "none" } };

const run = (leaf: LeafEntry, blockTime: number | null | "offline", ...more: string[]) => check("cupreg", [leaf], [leaf], blockTime, more);

/** Verify `input` (the --rows file) against a memo that commits to `leaves`. */
async function check(kind: "cupreg" | "cupfield", leaves: LeafEntry[], input: unknown, blockTime: number | null | "offline", more: string[] = []) {
  const { root, count } = await merkleRoot(leaves);
  const memo = formatMemo({ kind, id: "cup-1", root, count });
  const file = join(mkdtempSync(join(tmpdir(), "cr-cup-cli-")), "reg.json");
  writeFileSync(file, JSON.stringify(input));
  const result = {
    slot: 9,
    blockTime,
    meta: { err: null, innerInstructions: [] },
    transaction: { signatures: [SIG], message: { accountKeys: [{ pubkey: OPERATOR, signer: true, writable: true }], instructions: [{ program: "spl-memo", programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", parsed: memo }] } },
  };
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } }));
  let out = "";
  const io = { out: (s: string) => void (out += s), err: (s: string) => void (out += s) };
  const code = await main(["--rows", file, ...(blockTime === "offline" ? ["--memo", memo] : ["--sig", SIG, "--rpc", "https://rpc.example", "--signer", OPERATOR]), ...more], io, {});
  return { code, out };
}
afterEach(() => vi.unstubAllGlobals());

describe("chartrunner-verify: cup registrations", () => {
  it("passes when written before the start", async () => {
    expect(await run(await cupRegLeaf(rules), START / 1000 - 1)).toMatchObject({ code: 0, out: expect.stringContaining("VERIFIED") });
  });
  it("says when the cup's actual start was not compared, and fails when it was earlier", async () => {
    const leaf = await cupRegLeaf(rules);
    expect((await run(leaf, START / 1000 - 60)).out).toContain("--started-at");
    expect((await run(leaf, START / 1000 - 60, "--started-at", String(START - 30_000))).out).not.toContain("WARNING");
    expect(await run(leaf, START / 1000 - 60, "--started-at", String(START - 90_000))).toMatchObject({ code: 1, out: expect.stringContaining("registration_late") });
    expect(await run(leaf, START / 1000 - 60, "--started-at", "noon")).toMatchObject({ code: 2 });
  });
  it("fails when written at or after the start, although the root matches", async () => {
    expect(await run(await cupRegLeaf(rules), START / 1000)).toMatchObject({ code: 1, out: expect.stringContaining("registration_late") });
  });
  it("is an error, never a pass, when the block time is unknown", async () => {
    expect(await run(await cupRegLeaf(rules), null)).toMatchObject({ code: 2, out: expect.stringContaining("registration_time_unknown") });
  });
  it("offline it warns that the time was not checked", async () => {
    expect(await run(await cupRegLeaf(rules), "offline")).toMatchObject({ code: 0, out: expect.stringContaining("NOT checked") });
  });
  it("refuses an entry outside the schema", async () => {
    expect(await run({ ...(await cupRegLeaf(rules)), lev: "20" }, START / 1000 - 1)).toMatchObject({ code: 1, out: expect.stringContaining("leaf_schema") });
  });
});

describe("chartrunner-verify: cup fields", () => {
  const standings = [{ userId: "u1", name: "Ada" }, { userId: "u2", name: "Bo" }].map((p, i) => ({ ...p, rank: i + 1, equity: "1.000000", pnlPct: "0.0000", trades: 0, disqualified: false, fillsHash: "a".repeat(64) }));
  const doc = { cupId: "cup-1", results: { cup: { startsAt: START, endsAt: START + 900_000 }, standings } };
  const field = (input: unknown, blockTime: number | null | "offline") => cupFieldLeavesFromStandings("cup-1", standings).then((l) => check("cupfield", l, input, blockTime));
  it("rebuilds the field from a results document", async () => {
    expect(await field(doc, START / 1000 + 30)).toMatchObject({ code: 0, out: expect.stringContaining("VERIFIED  cupfield") });
  });
  it("fails when a player is missing from the results", async () => {
    expect(await field({ ...doc, results: { ...doc.results, standings: standings.slice(1) } }, START / 1000 + 30)).toMatchObject({ code: 1 });
  });
  it("fails when the field was written after the end, and is an error without a block time", async () => {
    expect(await field(doc, START / 1000 + 900)).toMatchObject({ code: 1, out: expect.stringContaining("field_late") });
    expect(await field(doc, null)).toMatchObject({ code: 2, out: expect.stringContaining("field_time_unknown") });
  });
  it("warns that the time was not checked: offline, or rows without the cup's times", async () => {
    expect((await field(doc, "offline")).out).toContain("NOT checked");
    expect((await field(await cupFieldLeavesFromStandings("cup-1", standings), START / 1000 + 30)).out).toContain("NOT checked");
  });
  it("refuses a field entry outside the schema or of another cup", async () => {
    const bad = [{ id: "cup-2", u: "x", h: "y", extra: 1 }];
    expect(await check("cupfield", bad, bad, START / 1000 + 30)).toMatchObject({ code: 1, out: expect.stringContaining("leaf_schema") });
    const other = await cupFieldLeavesFromStandings("cup-2", standings);
    expect(await check("cupfield", other, other, START / 1000 + 30)).toMatchObject({ code: 1, out: expect.stringContaining("leaf_schema") });
  });
  it("--json says what became of the time check", async () => {
    const leaves = await cupFieldLeavesFromStandings("cup-1", standings);
    expect((await check("cupfield", leaves, doc, START / 1000 + 30, ["--json"])).out).toContain('"timing":"checked"');
    expect((await check("cupfield", leaves, leaves, START / 1000 + 30, ["--json"])).out).toContain('"timing":"not_checked"');
    const leaf = await cupRegLeaf(rules);
    expect((await run(leaf, "offline", "--json")).out).toContain('"timing":"not_checked"');
    expect((await run(leaf, START / 1000 - 1, "--json")).out).toContain('"timing":"planned_start_only"');
    expect((await run(leaf, START / 1000 - 1, "--json", "--started-at", String(START))).out).toContain('"timing":"checked"');
  });
  it("a results document cannot show a registration: usage error, not a mismatch", async () => {
    expect(await check("cupreg", [await cupRegLeaf(rules)], doc, START / 1000 - 1)).toMatchObject({ code: 2 });
  });
});
