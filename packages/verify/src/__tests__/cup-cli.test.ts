import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cupRegLeaf, formatMemo, merkleRoot, type CupRules, type LeafEntry } from "../index.ts";
import { main } from "../cli.ts";

// A cup registration through the CLI: the root alone is not enough, it must also be written before the start (SPEC 7.6).

const START = 1_798_000_000_000;
const OPERATOR = "So11111111111111111111111111111111111111112";
const SIG = "5".repeat(88);
const rules: CupRules = { cupId: "cup-1", markets: ["BTCUSDT"], startBalance: "10000.000000", durationS: 900, maxLeverage: 20, maxParticipants: 8, startsAt: START, entry: "open", stage: "single", finalSize: null, mode: "paper", copyAllowed: false, termsSha256: null, geoBlock: [], prize: { kind: "none" } };

async function run(leaf: LeafEntry, blockTime: number | null | "offline") {
  const { root, count } = await merkleRoot([leaf]);
  const memo = formatMemo({ kind: "cupreg", id: "cup-1", root, count });
  const file = join(mkdtempSync(join(tmpdir(), "cr-cup-cli-")), "reg.json");
  writeFileSync(file, JSON.stringify([leaf]));
  const result = {
    slot: 9,
    blockTime,
    meta: { err: null, innerInstructions: [] },
    transaction: { signatures: [SIG], message: { accountKeys: [{ pubkey: OPERATOR, signer: true, writable: true }], instructions: [{ program: "spl-memo", programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", parsed: memo }] } },
  };
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } }));
  let out = "";
  const io = { out: (s: string) => void (out += s), err: (s: string) => void (out += s) };
  const code = await main(["--rows", file, ...(blockTime === "offline" ? ["--memo", memo] : ["--sig", SIG, "--rpc", "https://rpc.example", "--signer", OPERATOR])], io, {});
  return { code, out };
}
afterEach(() => vi.unstubAllGlobals());

describe("chartrunner-verify: cup registrations", () => {
  it("passes when written before the start", async () => {
    expect(await run(await cupRegLeaf(rules), START / 1000 - 1)).toMatchObject({ code: 0, out: expect.stringContaining("VERIFIED") });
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
