import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkCupPayments, cupPayLeaf, formatMemo, merkleRoot, readCupPayment, type LeafEntry } from "../index.ts";
import { main } from "../cli.ts";

// A payment leaf is only a claim: the transfer itself is read from the chain (SPEC 7.8).

const MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const [ANN, BEN] = ["A", "B"].map((c) => "123456789".repeat(4) + c) as [string, string];
const OPERATOR = "So11111111111111111111111111111111111111112";
const PAID = "2".repeat(88);
const ANCHOR = "5".repeat(88);
const AT = 1_798_000_000;

const holds = (owner: string, amount: string, mint = MINT) => ({ owner, mint, uiTokenAmount: { amount, decimals: 6 } });
const payment = (over: object = {}, meta: object = {}) => ({
  slot: 5,
  blockTime: AT,
  meta: { err: null, preTokenBalances: [holds(OPERATOR, "900"), holds(BEN, "7")], postTokenBalances: [holds(OPERATOR, "100"), holds(ANN, "500"), holds(BEN, "307")], ...meta },
  transaction: { signatures: [PAID], message: { accountKeys: [], instructions: [] } },
  ...over,
});
const rpc = (txs: Record<string, unknown>) =>
  (async (_url: string, init: RequestInit) => {
    const [signature] = (JSON.parse(String(init.body)) as { params: [string] }).params;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: txs[signature] ?? null }));
  }) as typeof fetch;
const leaf = (over: Partial<Parameters<typeof cupPayLeaf>[1]> = {}) => cupPayLeaf("cup-1", { userId: "u1", name: "Ann", rank: 1, mint: MINT, amount: "500", to: ANN, signature: PAID, salt: "a".repeat(64), ...over });
const both = () => Promise.all([leaf(), leaf({ userId: "u2", name: "Ben", rank: 2, amount: "300", to: BEN })]);
const check = async (tx: unknown, leaves?: LeafEntry[], opts = {}) => checkCupPayments(leaves ?? (await both()), { rpcUrl: "https://rpc.example", fetch: rpc({ [PAID]: tx }), ...opts });

describe("checkCupPayments", () => {
  it("passes when every wallet received exactly its amount, two winners in one transaction", async () => {
    expect(await check(payment(), undefined, { anchorBlockTime: AT, cupEndsAtMs: AT * 1000 + 500 })).toEqual({ ok: true, count: 2 });
  });
  it("fails on another amount, another token and another wallet", async () => {
    expect(await check(payment(), [await leaf({ amount: "501" })])).toMatchObject({ ok: false, reason: "payment_amount" });
    expect(await check(payment(), [await leaf({ mint: OPERATOR })])).toMatchObject({ reason: "payment_amount" });
    expect(await check(payment(), [await leaf({ to: "7".repeat(40) })])).toMatchObject({ reason: "payment_amount" });
  });
  it("moving one's own money between two token accounts is no payment", async () => {
    const own = { preTokenBalances: [holds(ANN, "500"), holds(ANN, "0")], postTokenBalances: [holds(ANN, "0"), holds(ANN, "500")] };
    expect(await check(payment({}, own), [await leaf()])).toMatchObject({ reason: "payment_amount" });
  });
  it("fails when the transaction failed, or is later than the anchor, or earlier than the cup's end", async () => {
    expect(await check(payment({}, { err: { InstructionError: [0, "Custom"] } }))).toMatchObject({ reason: "payment_failed" });
    expect(await check(payment(), undefined, { anchorBlockTime: AT - 1 })).toMatchObject({ reason: "payment_time" });
    expect(await check(payment(), undefined, { cupEndsAtMs: (AT + 1) * 1000 })).toMatchObject({ reason: "payment_time" });
  });
  it("never passes what it could not read", async () => {
    expect(await check(null)).toMatchObject({ ok: false, reason: "payment_missing" });
    expect(await check(payment({}, { preTokenBalances: undefined }))).toMatchObject({ reason: "payment_unchecked" });
    expect(await check(payment({}, { postTokenBalances: [{ mint: MINT, uiTokenAmount: { amount: "500" } }] }))).toMatchObject({ reason: "payment_unchecked" });
    expect(await check(payment({ blockTime: null }), undefined, { anchorBlockTime: AT })).toMatchObject({ reason: "payment_unchecked" });
    expect(await checkCupPayments(await both(), { rpcUrl: "https://rpc.example", fetch: async () => new Response("", { status: 503 }) })).toMatchObject({ reason: "payment_unchecked" });
  });
  it("reads what a wallet gained", async () => {
    const read = (to: string, tx: unknown = payment()) => readCupPayment({ signature: PAID, to, mint: MINT }, { rpcUrl: "https://rpc.example", fetch: rpc({ [PAID]: tx }) });
    expect(await read(ANN)).toEqual({ ok: true, amount: 500n, slot: 5, blockTime: AT });
    expect(await read(OPERATOR)).toMatchObject({ amount: -800n });
    expect(await read("7".repeat(40))).toMatchObject({ amount: 0n });
    expect(await read(ANN, null)).toMatchObject({ ok: false, reason: "payment_missing" });
    expect(await readCupPayment({ signature: PAID, to: ANN, mint: MINT }, { rpcUrl: "" })).toMatchObject({ ok: false, reason: "payment_unchecked" });
  });
  it("refuses one transfer listed for two players", async () => {
    expect(await check(payment(), [await leaf(), await leaf({ userId: "u2", rank: 2 })])).toMatchObject({ reason: "leaf_schema" });
  });
});

describe("chartrunner-verify: cup payments", () => {
  afterEach(() => vi.unstubAllGlobals());
  async function cli(tx: unknown, offline = false, blockTime: number | null = AT + 60, more: string[] = []) {
    const leaves = await both();
    const memo = formatMemo({ kind: "cuppay", id: "cup-1", ...(await merkleRoot(leaves)) });
    const file = join(mkdtempSync(join(tmpdir(), "cr-pay-cli-")), "rows.json");
    writeFileSync(file, JSON.stringify(leaves));
    const anchor = {
      slot: 9,
      blockTime,
      meta: { err: null, innerInstructions: [] },
      transaction: { signatures: [ANCHOR], message: { accountKeys: [{ pubkey: OPERATOR, signer: true, writable: true }], instructions: [{ program: "spl-memo", programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", parsed: memo }] } },
    };
    vi.stubGlobal("fetch", rpc({ [ANCHOR]: anchor, [PAID]: tx }));
    let out = "";
    const io = { out: (s: string) => void (out += s), err: (s: string) => void (out += s) };
    const code = await main(["--rows", file, ...(offline ? ["--memo", memo] : ["--sig", ANCHOR, "--rpc", "https://rpc.example", "--signer", OPERATOR]), ...more], io, {});
    return { code, out };
  }
  it("reads the payments and says so", async () => {
    expect(await cli(payment(), false, AT + 60, ["--json"])).toMatchObject({ code: 0, out: expect.stringContaining('"payments":"checked"') });
  });
  it("fails when a payment does not hold, and errors when it cannot be read", async () => {
    expect(await cli(payment({ blockTime: AT + 61 }))).toMatchObject({ code: 1, out: expect.stringContaining("payment_time") });
    expect(await cli(null)).toMatchObject({ code: 2, out: expect.stringContaining("payment_missing") });
    expect(await cli(payment(), false, null)).toMatchObject({ code: 2, out: expect.stringContaining("NOT checked") });
  });
  it("offline it warns that no payment was read", async () => {
    expect(await cli(payment(), true)).toMatchObject({ code: 0, out: expect.stringContaining("NOT read") });
  });
});
