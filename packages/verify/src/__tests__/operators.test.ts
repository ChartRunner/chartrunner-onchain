import { describe, expect, it } from "vitest";
import { checkEquivocation, fetchMemo, MEMO_PROGRAM_ID, operatorTermsProblem, paidByOperator, parseOperatorTerm, type OperatorTerm } from "../index.ts";

// Operator key rotation (SPEC.md section 2.6). Synthetic addresses only.
const OLD = "Arr" + "2".repeat(41);
const NEW = "New" + "3".repeat(41);
const OTHER = "Pay" + "4".repeat(41);
const TERMS: OperatorTerm[] = [{ address: OLD, untilSlot: 200 }, { address: NEW }];
const memo = (root: string, kind = "cup", id = "c1") => `chartrunner:v1:${kind}:${id}:${root.repeat(64)}:3`;
const sig = (c: string) => c.repeat(88);

const tx = (signature: string, payer: string, slot: number, text: string) => ({
  slot,
  meta: { err: null },
  transaction: { signatures: [signature], message: { accountKeys: [{ pubkey: payer, signer: true }], instructions: [{ programId: MEMO_PROGRAM_ID, parsed: text }] } },
});

/** A fake RPC: getSignaturesForAddress pages per address (one page, then empty), getTransaction by signature. */
function fakeRpc(history: Record<string, { signature: string; slot: number; memo: string }[]>, txs: Record<string, unknown>): typeof fetch {
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    if (body.method === "getSignaturesForAddress") {
      const [address, o] = body.params;
      const result = o.before ? [] : (history[address] ?? []).map((h) => ({ signature: h.signature, slot: h.slot, err: null, memo: `[${h.memo.length}] ${h.memo}`, blockTime: null }));
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: txs[body.params[0]] ?? null }));
  }) as unknown as typeof fetch;
}

describe("parseOperatorTerm", () => {
  it("reads ADDRESS and ADDRESS@SLOT", () => {
    expect(parseOperatorTerm(NEW)).toEqual({ address: NEW });
    expect(parseOperatorTerm(`${OLD}@200`)).toEqual({ address: OLD, untilSlot: 200 });
    expect(parseOperatorTerm(` ${OLD}@0 `)).toEqual({ address: OLD, untilSlot: 0 });
  });
  it("refuses everything else", () => {
    for (const bad of ["", "abc", `${OLD}@`, `${OLD}@-1`, `${OLD}@01`, `${OLD}@1.5`, `${OLD}@99999999999999999`, `${OLD}@1@2`, `${OLD} @1`]) {
      expect(parseOperatorTerm(bad)).toBeNull();
    }
  });
});

describe("operatorTermsProblem", () => {
  it("accepts one open term, or bounded terms plus at most one open one", () => {
    expect(operatorTermsProblem([{ address: NEW }])).toBeNull();
    expect(operatorTermsProblem(TERMS)).toBeNull();
    expect(operatorTermsProblem([{ address: OLD, untilSlot: 200 }])).toBeNull();
  });
  it("refuses empty lists, bad addresses, duplicates, bad slots and two open terms", () => {
    expect(operatorTermsProblem([])).toMatch(/no operator/);
    expect(operatorTermsProblem([{ address: "nope" }])).toMatch(/base58/);
    expect(operatorTermsProblem([{ address: NEW }, { address: NEW, untilSlot: 5 }])).toMatch(/twice/);
    expect(operatorTermsProblem([{ address: OLD, untilSlot: -1 }])).toMatch(/non-negative/);
    expect(operatorTermsProblem([{ address: OLD, untilSlot: 1.5 }])).toMatch(/non-negative/);
    expect(operatorTermsProblem([{ address: OLD }, { address: NEW }])).toMatch(/more than one/);
  });
});

describe("paidByOperator", () => {
  it("an open term covers every slot, a bounded one only up to its last slot", () => {
    expect(paidByOperator(TERMS, NEW, 999)).toBe(true);
    expect(paidByOperator(TERMS, NEW, null)).toBe(true);
    expect(paidByOperator(TERMS, OLD, 200)).toBe(true);
    expect(paidByOperator(TERMS, OLD, 201)).toBe(false);
    expect(paidByOperator(TERMS, OLD, null)).toBe(false);
    expect(paidByOperator(TERMS, OTHER, 1)).toBe(false);
    expect(paidByOperator(TERMS, null, 1)).toBe(false);
  });
});

describe("fetchMemo with expectOperators", () => {
  const opts = (f: typeof fetch, terms: readonly OperatorTerm[] = TERMS) => ({ rpcUrl: "https://rpc.example", fetch: f, expectOperators: terms });
  const one = (payer: string, slot: number, text = memo("a")) => fakeRpc({}, { [sig("1")]: tx(sig("1"), payer, slot, text) });

  it("passes an old anchor within the old term, and anything by the current operator", async () => {
    expect(await fetchMemo(sig("1"), opts(one(OLD, 150)))).toMatchObject({ ok: true, feePayer: OLD, slot: 150 });
    expect(await fetchMemo(sig("1"), opts(one(NEW, 5000)))).toMatchObject({ ok: true, feePayer: NEW });
  });
  it("refuses a memo the old key paid for after its last slot (a leaked key cannot anchor anymore)", async () => {
    const got = await fetchMemo(sig("1"), opts(one(OLD, 201)));
    expect(got).toMatchObject({ ok: false, reason: "signer_mismatch" });
    expect(!got.ok && got.message).toMatch(/after that address stopped being the operator/);
  });
  it("refuses an unknown fee payer, a user kind, and an unusable list", async () => {
    expect(await fetchMemo(sig("1"), opts(one(OTHER, 10)))).toMatchObject({ ok: false, reason: "signer_mismatch" });
    expect(await fetchMemo(sig("1"), opts(one(NEW, 10, `chartrunner:v1:map:m1:${"a".repeat(64)}:1`)))).toMatchObject({ ok: false, reason: "signer_mismatch" });
    expect(await fetchMemo(sig("1"), opts(one(NEW, 10), [{ address: OLD }, { address: NEW }]))).toMatchObject({ ok: false, reason: "signer_mismatch" });
  });
});

describe("checkEquivocation across a rotation", () => {
  const base = { rpcUrl: "https://rpc.example", kind: "cup" as const, id: "c1" };

  it("counts the old key's anchor and ignores what the old key signed after its last slot", async () => {
    const f = fakeRpc(
      { [OLD]: [{ signature: sig("3"), slot: 300, memo: memo("b") }, { signature: sig("1"), slot: 100, memo: memo("a") }] },
      { [sig("1")]: tx(sig("1"), OLD, 100, memo("a")), [sig("3")]: tx(sig("3"), OLD, 300, memo("b")) },
    );
    const got = await checkEquivocation({ ...base, operators: TERMS, fetch: f });
    expect(got).toMatchObject({ ok: true, status: "unique" });
    expect(got.ok && got.winner?.signature).toBe(sig("1"));
  });

  it("still re-reads the slot itself: a lying signature list does not smuggle a late memo in", async () => {
    // The list claims slot 150, the transaction says 300: step 2 refuses it.
    const f = fakeRpc(
      { [OLD]: [{ signature: sig("3"), slot: 150, memo: memo("b") }, { signature: sig("1"), slot: 100, memo: memo("a") }] },
      { [sig("1")]: tx(sig("1"), OLD, 100, memo("a")), [sig("3")]: tx(sig("3"), OLD, 300, memo("b")) },
    );
    expect(await checkEquivocation({ ...base, operators: TERMS, fetch: f })).toMatchObject({ ok: true, status: "unique" });
  });

  it("finds equivocation between the old and the new key, first finalized wins", async () => {
    const f = fakeRpc(
      { [OLD]: [{ signature: sig("1"), slot: 100, memo: memo("a") }], [NEW]: [{ signature: sig("2"), slot: 400, memo: memo("c") }] },
      { [sig("1")]: tx(sig("1"), OLD, 100, memo("a")), [sig("2")]: tx(sig("2"), NEW, 400, memo("c")) },
    );
    const got = await checkEquivocation({ ...base, operators: TERMS, fetch: f });
    expect(got).toMatchObject({ ok: true, status: "equivocation", scanned: 2 });
    expect(got.ok && got.winner?.signature).toBe(sig("1"));
  });

  it("keeps the single-address form unchanged, and refuses an unusable list", async () => {
    const f = fakeRpc({ [NEW]: [{ signature: sig("2"), slot: 400, memo: memo("c") }] }, { [sig("2")]: tx(sig("2"), NEW, 400, memo("c")) });
    expect(await checkEquivocation({ ...base, operator: NEW, fetch: f })).toMatchObject({ ok: true, status: "unique" });
    expect(await checkEquivocation({ ...base, operators: [], fetch: f })).toMatchObject({ ok: false, reason: "input_invalid" });
    expect(await checkEquivocation({ ...base, operator: "nope", fetch: f })).toMatchObject({ ok: false, reason: "input_invalid", message: "operator is not a base58 address." });
  });
});
