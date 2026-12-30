import { afterEach, describe, expect, it, vi } from "vitest";
import { base58Decode, base58Encode, checkTransactionSignatures, fetchMemo, formatMemo, MEMO_PROGRAM_ID, merkleRoot } from "../index.ts";
import { main } from "../cli.ts";

// Real Ed25519 signatures over real wire bytes (legacy message: [payer, Memo program], one Memo instruction).

const shortvec = (n: number): number[] => {
  const out: number[] = [];
  do {
    let b = n & 0x7f;
    n >>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
};

async function keypair() {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  return { kp, pub, address: base58Encode(pub) };
}

/** Build and sign a transaction carrying `memos` (each one Memo instruction). */
async function signedTx(payer: Awaited<ReturnType<typeof keypair>>, memos: string[]) {
  const memoKey = base58Decode(MEMO_PROGRAM_ID)!;
  const enc = new TextEncoder();
  const msg = [1, 0, 1, ...shortvec(2), ...payer.pub, ...memoKey, ...crypto.getRandomValues(new Uint8Array(32)), ...shortvec(memos.length)];
  for (const m of memos) {
    const d = enc.encode(m);
    msg.push(1, ...shortvec(0), ...shortvec(d.length), ...d);
  }
  const message = Uint8Array.from(msg);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, payer.kp.privateKey, message));
  const wire = Uint8Array.from([...shortvec(1), ...sig, ...message]);
  return { signature: base58Encode(sig), base64: Buffer.from(wire).toString("base64"), wire };
}

/** The same as a version 1 transaction: message first (with a priority fee and a compute limit), signature last. */
async function signedV1(payer: Awaited<ReturnType<typeof keypair>>, memos: string[], version = 0x81) {
  const data = memos.map((m) => new TextEncoder().encode(m));
  const message = Uint8Array.from([
    version, 1, 0, 1, ...[0b111, 0, 0, 0], ...crypto.getRandomValues(new Uint8Array(32)), data.length, 2, ...payer.pub, ...base58Decode(MEMO_PROGRAM_ID)!,
    ...new Uint8Array(12).fill(7), ...data.flatMap((d) => [1, 1, d.length & 0xff, d.length >> 8]), ...data.flatMap((d) => [0, ...d]),
  ]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, payer.kp.privateKey, message));
  const wire = Uint8Array.from([...message, ...sig]);
  return { signature: base58Encode(sig), base64: Buffer.from(wire).toString("base64"), wire };
}

/** A real mainnet version 1 transaction (slot 486711929, two signature-covered instructions, no memo). */
const REAL_V1 = {
  signature: "33rrzp8XLRHouTyrQWMfuZgM8RQNzskDMrJSDxjX6k5DDXaauX4Jyu6RswAaarVQgvv5kHGkwbrEAYzGrUV3V7kw",
  signer: "56Tok4NBV1aJJDLwxHUMmP1LuQTsSk5EteypoBpUXCJ8",
  base64:
    "gQEADgwAAADkVLulEIX2AZ85byfMKu7B03qTCXjan0EDB3Qtnl+EnQIdPNT2FpSD8m+g07JGHDN4iCtTc4rOZ0XXK0YCqdJwmq0Zw6iN5LmUPDvSbPYu2CA67hI82TU/u6jR0DABqz9KDx/qdDnzzrTE70u5zHvuQKGmJhcbaEFf7e1At6iVb4TnMRLmaZIdDSeOzg5vOBTT6jDrmu694fLUUGkvx7JJy8w+yacJZRJGx83hYfRgnUX/QKZALMLlC54Hfo9bbB4rxE8FUEshEsfwzSFcKaXHxMYSxDZ4E/EG8znl/K94rAwTculYLTWZxMY2wYz8Ht4+Dadz50TrdTH1KYMC41FAlbiItJMA3w0AMsbzfu75Z+hJj/fytG2MpmLeSIR24aQCtI6+KFljVGPO6aW9Hm0QeMeVaYxHO9YvE03mIw96LtkjrhOElW8e97fG0GsZEPa2JYGbwHmxzrBc/K7rZzcbSM67U17uUpC4IsVPrnQ3Ck5t84n55dDUDA307VgviivfQ7+XG1kQi1uFoE+wk/HiG04/1MTI9IfdCblXUnafDdjDyGw7UFwzk8AIvNrrnRmaBMupNuMAuiduC7XT0hn0B5rO9fgUajhUCZZk343n6TpeRdEIA4yX+bX+RkTIuETQK/PPA62V+xj/HQQYKiwWNMrKYRlVveXAK/s5aRNylzp1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABVuD2k2Zaz0TbFWi/F1uqUYnLl/XS/ztlXSu2/W0YsAabiFf+q4GE+2h/Y0YYwDXaxDncGus7VZig8AAAAAABBqfVFxksXFEhjMlMPUrxf1ja7gibof1E49vZigAAAAAG3fbh12Whk9nL4UbO63msHLSF7V9bN5E6jPWFfv8AqQbd9uHudY/eGEJdvORszdq2GvxNg7kNJ/69+SjYoYv8DBTe/IJexnaUJQgYu2VAZfQpjTFW1XG01PgJDBjpqGM6hl5p7g9UgMq89mNX5NwvGNWNRcHqdIn7NyPZeTxypkt2rIx7W5ZntrVZo+vk/sO4cm3KQXs4myAlwUwBszHmTc5XY3ZiUFPxF06Gu6Jdbkc0AMcMGHPP6oLQ2XZ+00+JC6ZE/h9VqhnxHNLS7BTTIztuCkvq7vcraYWOIeFw1oyXJY9OJInxuz0QKRSODYMLWhOZ2v8QhASOe9jb6fhZrPE26wH8HE6IPSPItYRKtZo39mrdV8XprDtT4FnTXGTlSnCVKIOfYcC5uGB5iRwTkhbkenG2L7c77HIWlFh0XmCuCgAAAAAEEB0IAA8CDAAWAhgRCQgHAA8VBgQFAxkMCgEOFBMUGhwSGxAXDbvLEh/O7f4pAAsCAAAAoIYBAAAAAABmgAWOPohdVSW+mJb0E8Rk3VLF6C1rXcI5HXLcojOT0pBiEiotCroUfP2TAxeqEX1Qj9ADlw7kL72JH25FgWUM",
};

const parsedTx = (signature: string, payer: string, memos: string[]) => ({
  slot: 77,
  meta: { err: null },
  transaction: { signatures: [signature], message: { accountKeys: [{ pubkey: payer, signer: true }, { pubkey: MEMO_PROGRAM_ID, signer: false }], instructions: memos.map((m) => ({ programId: MEMO_PROGRAM_ID, parsed: m })) } },
});

/** Fake RPC answering getTransaction in both encodings (and anything else via `extra`). */
function rpc(parsed: unknown, base64: string | null, extra: (method: string, params: any[]) => unknown = () => null) {
  return (async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(init.body as string);
    let result: unknown;
    if (method === "getTransaction") result = params[1].encoding === "base64" ? (base64 === null ? null : { slot: 77, meta: { err: null }, transaction: [base64, "base64"] }) : parsed;
    else result = extra(method, params);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  }) as unknown as typeof fetch;
}

describe("base58", () => {
  it("round-trips, keeps leading zeros, and matches known Solana encodings", () => {
    expect(base58Encode(base58Decode(MEMO_PROGRAM_ID)!)).toBe(MEMO_PROGRAM_ID);
    expect(base58Encode(new Uint8Array(32))).toBe("11111111111111111111111111111111");
    expect(base58Decode("0OIl")).toBeNull();
  });
});

describe("checkTransactionSignatures", () => {
  it("verifies a real signature and reads signers and memos from the signed bytes", async () => {
    const payer = await keypair();
    const t = await signedTx(payer, ["hello"]);
    expect(await checkTransactionSignatures(t.base64, MEMO_PROGRAM_ID)).toEqual({ ok: true, status: "verified", facts: { signatures: [t.signature], signers: [payer.address], memos: ["hello"] } });
  });
  it("rejects bytes that the key did not sign", async () => {
    const payer = await keypair();
    const t = await signedTx(payer, ["hello"]);
    const tampered = Uint8Array.from(t.wire);
    tampered[tampered.length - 1]! ^= 1; // "hellp"
    expect(await checkTransactionSignatures(Buffer.from(tampered).toString("base64"), MEMO_PROGRAM_ID)).toMatchObject({ ok: false, reason: "bad_signature" });
  });
  it("verifies version 1: a real mainnet transaction, and memos read from the signed bytes", async () => {
    expect(await checkTransactionSignatures(REAL_V1.base64, MEMO_PROGRAM_ID)).toEqual({ ok: true, status: "verified", facts: { signatures: [REAL_V1.signature], signers: [REAL_V1.signer], memos: [] } });
    const payer = await keypair();
    const long = "x".repeat(300);
    const t = await signedV1(payer, ["hello", long]);
    expect(await checkTransactionSignatures(t.base64, MEMO_PROGRAM_ID)).toEqual({ ok: true, status: "verified", facts: { signatures: [t.signature], signers: [payer.address], memos: ["hello", long] } });
  });
  it("rejects a tampered, truncated or extended version 1 transaction, an unknown config and version 2", async () => {
    const payer = await keypair();
    const t = await signedV1(payer, ["hello"]);
    const check = (w: Uint8Array) => checkTransactionSignatures(Buffer.from(w).toString("base64"), MEMO_PROGRAM_ID);
    const set = (at: number, v: number) => Uint8Array.from(t.wire, (b, i) => (i === at ? v : b));
    expect(await check(set(t.wire.length - 65, 0x70))).toMatchObject({ ok: false, reason: "bad_signature" }); // "hellp"
    expect(await check(t.wire.subarray(0, -1))).toMatchObject({ ok: false, reason: "tx_undecodable" });
    expect(await check(Uint8Array.from([...t.wire, 0]))).toMatchObject({ ok: false, reason: "tx_undecodable" });
    expect(await check(set(4, 0b100111))).toMatchObject({ ok: false, reason: "tx_undecodable" });
    expect(await check(set(5, 1))).toMatchObject({ ok: false, reason: "tx_undecodable" });
    const v2 = await signedV1(payer, ["hello"], 0x82);
    expect(await check(v2.wire)).toMatchObject({ ok: false, reason: "tx_undecodable" });
  });
  it("rejects undecodable input", async () => {
    expect(await checkTransactionSignatures("not base64!", MEMO_PROGRAM_ID)).toMatchObject({ ok: false, reason: "tx_undecodable" });
    expect(await checkTransactionSignatures(Buffer.from([1, 2, 3]).toString("base64"), MEMO_PROGRAM_ID)).toMatchObject({ ok: false, reason: "tx_undecodable" });
  });
  it("says 'unsupported', never 'verified', without Ed25519 in WebCrypto", async () => {
    const payer = await keypair();
    const t = await signedTx(payer, ["hello"]);
    const noEd = { generateKey: async () => Promise.reject(new DOMException("nope", "NotSupportedError")) } as unknown as SubtleCrypto;
    expect(await checkTransactionSignatures(t.base64, MEMO_PROGRAM_ID, noEd)).toMatchObject({ ok: true, status: "unsupported" });
    expect(await checkTransactionSignatures(t.base64, MEMO_PROGRAM_ID, null)).toMatchObject({ ok: true, status: "unsupported" });
  });
});

describe("fetchMemo({ verifySignature })", () => {
  const OTHER = "So11111111111111111111111111111111111111112";

  it("verified: memo, fee payer and signers come from the signed bytes", async () => {
    const payer = await keypair();
    const t = await signedTx(payer, ["hello"]);
    const r = await fetchMemo(t.signature, { rpcUrl: "https://rpc.example", fetch: rpc(parsedTx(t.signature, payer.address, ["hello"]), t.base64), verifySignature: true, expectSigner: payer.address });
    expect(r).toEqual({ ok: true, memo: "hello", feePayer: payer.address, signers: [payer.address], slot: 77, blockTime: null, signatureCheck: "verified" });
  });
  it("an RPC that reports another memo or fee payer than the signed bytes is caught", async () => {
    const payer = await keypair();
    const t = await signedTx(payer, ["the real memo"]);
    const opts = { rpcUrl: "https://rpc.example", verifySignature: true };
    expect(await fetchMemo(t.signature, { ...opts, fetch: rpc(parsedTx(t.signature, payer.address, ["a forged memo"]), t.base64) })).toMatchObject({ ok: false, reason: "tx_mismatch" });
    expect(await fetchMemo(t.signature, { ...opts, fetch: rpc(parsedTx(t.signature, OTHER, ["the real memo"]), t.base64) })).toMatchObject({ ok: false, reason: "tx_mismatch" });
  });
  it("forged bytes fail; a missing wire transaction is tx_not_found, never a pass", async () => {
    const payer = await keypair();
    const t = await signedTx(payer, ["hello"]);
    const forged = Uint8Array.from(t.wire);
    forged[70]! ^= 1;
    const p = parsedTx(t.signature, payer.address, ["hello"]);
    expect(await fetchMemo(t.signature, { rpcUrl: "https://rpc.example", verifySignature: true, fetch: rpc(p, Buffer.from(forged).toString("base64")) })).toMatchObject({ ok: false });
    expect(await fetchMemo(t.signature, { rpcUrl: "https://rpc.example", verifySignature: true, fetch: rpc(p, null) })).toMatchObject({ ok: false, reason: "tx_not_found" });
  });
  it("two Memo instructions in the signed bytes are refused even if the RPC shows one", async () => {
    const payer = await keypair();
    const t = await signedTx(payer, ["one", "two"]);
    expect(await fetchMemo(t.signature, { rpcUrl: "https://rpc.example", verifySignature: true, fetch: rpc(parsedTx(t.signature, payer.address, ["one"]), t.base64) })).toMatchObject({ ok: false, reason: "tx_mismatch" });
  });
});

describe("CLI --verify-signature and --check-equivocation", async () => {
  const rows = [{ id: "a", s: 1 }, { id: "b", s: 2 }, { id: "c", s: 3 }];
  const { root, count } = await merkleRoot(rows);
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const file = join(mkdtempSync(join(tmpdir(), "cr-cli-eq-")), "rows.json");
  writeFileSync(file, JSON.stringify(rows));
  afterEach(() => vi.unstubAllGlobals());

  async function setup(history: { memo: string; slot: number; self?: boolean }[]) {
    const payer = await keypair();
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const t = await signedTx(payer, [memo]);
    const others = await Promise.all(history.filter((x) => !x.self).map(async (x) => ({ ...x, tx: await signedTx(payer, [x.memo]) })));
    const all = [...history.filter((x) => x.self).map((x) => ({ ...x, tx: t })), ...others];
    const bySig = new Map(all.map((x) => [x.tx.signature, x]));
    const f = (async (_url: string, init: RequestInit) => {
      const { method, params } = JSON.parse(init.body as string);
      let result: unknown = null;
      if (method === "getSignaturesForAddress") result = params[1].before ? [] : all.map((x) => ({ signature: x.tx.signature, slot: x.slot, err: null, memo: `[${x.memo.length}] ${x.memo}` }));
      if (method === "getTransaction") {
        const x = bySig.get(params[0]) ?? (params[0] === t.signature ? { memo, slot: 50, tx: t } : undefined);
        if (x) result = params[1].encoding === "base64" ? { slot: x.slot, meta: { err: null }, transaction: [x.tx.base64, "base64"] } : { ...parsedTx(x.tx.signature, payer.address, [x.memo]), slot: x.slot };
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    }) as unknown as typeof fetch;
    vi.stubGlobal("fetch", f);
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (s: string) => out.push(s), err: (s: string) => err.push(s) };
    const run = (...extra: string[]) => main(["--rows", file, "--sig", t.signature, "--rpc", "https://rpc.example", "--signer", payer.address, ...extra], io);
    return { run, out, err, memo };
  }

  it("unique: exit 0, and says the signatures were verified locally", async () => {
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const s = await setup([{ memo, slot: 50, self: true }, { memo: formatMemo({ kind: "cup", id: "c2", root, count }), slot: 60 }]);
    expect(await s.run("--verify-signature", "--check-equivocation")).toBe(0);
    expect(s.out.join("\n")).toMatch(/signatures verified locally/);
    expect(s.out.join("\n")).toMatch(/only operator anchor for this kind\/id \(2 signatures scanned\)/);
  });
  it("equivocation, and an earlier anchor with another root exists: the checked one is void, exit 1", async () => {
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const s = await setup([{ memo, slot: 50, self: true }, { memo: formatMemo({ kind: "cup", id: "c1", root: "f".repeat(64), count }), slot: 40 }]);
    expect(await s.run("--check-equivocation")).toBe(1);
    expect(s.err.join("\n")).toMatch(/MISMATCH {2}equivocation: .*this is not the anchor that counts \(the first finalized anchor is /);
  });
  it("equivocation, and the checked anchor is the first finalized: exit 0 with a loud warning", async () => {
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const s = await setup([{ memo, slot: 50, self: true }, { memo: formatMemo({ kind: "cup", id: "c1", root: "f".repeat(64), count }), slot: 60 }]);
    expect(await s.run("--check-equivocation")).toBe(0);
    expect(s.err.join("\n")).toMatch(/WARNING {3}EQUIVOCATION: .*This anchor is the first finalized one/);
  });
  it("a completed scan that did not find the checked transaction: exit 2 (uniqueness NOT checked), never 0", async () => {
    const s = await setup([{ memo: formatMemo({ kind: "cup", id: "c2", root, count }), slot: 60 }, { memo: formatMemo({ kind: "cup", id: "c3", root, count }), slot: 61 }]);
    expect(await s.run("--check-equivocation")).toBe(2);
    expect(s.err.join("\n")).toMatch(/equivocation_unchecked: The root matches, but uniqueness was NOT checked: the scan of the operator's history \(2 signatures\) did not find this transaction/);
  });
  it("--max-signatures is passed through", async () => {
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const s = await setup([{ memo, slot: 50, self: true }, { memo: formatMemo({ kind: "cup", id: "c3", root, count }), slot: 61 }]);
    expect(await s.run("--check-equivocation")).toBe(0);
    expect(s.out.join("\n")).toMatch(/only operator anchor for this kind\/id/);
    expect(await s.run("--check-equivocation", "--max-signatures", "1")).toBe(2);
    expect(s.err.join("\n")).toMatch(/equivocation_unchecked: The root matches, but uniqueness was NOT checked \(scan_incomplete\)/);
  });
  it("--max-signatures must be a positive integer and needs --check-equivocation", async () => {
    const s = await setup([]);
    expect(await s.run("--check-equivocation", "--max-signatures", "0")).toBe(2);
    expect(await s.run("--max-signatures", "10")).toBe(2);
  });
  it("--max-signatures accepts plain decimal digits only (not 1e3, 0x10, 10.0, +10, a space or a leading zero)", async () => {
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const s = await setup([{ memo, slot: 50, self: true }]);
    for (const bad of ["1e3", "0x10", "10.0", "+10", " 10", "010", "-1", "9007199254740993"]) {
      expect(await s.run("--check-equivocation", "--max-signatures", bad), bad).toBe(2);
    }
    expect(s.err.join("\n")).toMatch(/--max-signatures must be a positive decimal integer/);
    expect(await s.run("--check-equivocation", "--max-signatures", "1000")).toBe(0);
  });
  it("--verify-signature without Ed25519 in this runtime: exit 2 (check not performed), never 0", async () => {
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const s = await setup([{ memo, slot: 50, self: true }]);
    const real = globalThis.crypto;
    // SHA-256 still works (the Merkle root needs it); only Ed25519 is missing.
    const noEd = { digest: (alg: AlgorithmIdentifier, data: BufferSource) => real.subtle.digest(alg, data), generateKey: () => Promise.reject(new DOMException("nope", "NotSupportedError")) };
    vi.stubGlobal("crypto", { subtle: noEd, getRandomValues: real.getRandomValues.bind(real) });
    expect(await s.run("--verify-signature")).toBe(2);
    expect(s.err.join("\n")).toMatch(/ERROR {2}signature_unverified: .*signatures were NOT checked/);
    expect(s.out).toEqual([]);
    vi.stubGlobal("crypto", real);
    expect(await s.run()).toBe(0); // without --verify-signature the RPC's answer is used, as documented
  });
  it("a same-root duplicate of the first anchor passes even when a later anchor equivocates", async () => {
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const s = await setup([{ memo, slot: 50, self: true }, { memo, slot: 40 }, { memo: formatMemo({ kind: "cup", id: "c1", root: "f".repeat(64), count }), slot: 60 }]);
    expect(await s.run("--check-equivocation")).toBe(0);
    expect(s.err.join("\n")).toMatch(/WARNING {3}EQUIVOCATION: .*same root and count as the first finalized one/);
  });
  it("duplicate: exit 0 with a warning naming the first finalized anchor", async () => {
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const s = await setup([{ memo, slot: 50, self: true }, { memo, slot: 40 }]);
    expect(await s.run("--check-equivocation")).toBe(0);
    expect(s.err.join("\n")).toMatch(/WARNING .*duplicate.*first finalized is/);
  });
  it("an RPC failure during the scan is exit 2 (could not check), never a pass", async () => {
    const memo = formatMemo({ kind: "cup", id: "c1", root, count });
    const s = await setup([{ memo, slot: 50, self: true }]);
    const good = globalThis.fetch;
    vi.stubGlobal("fetch", (async (url: string, init: RequestInit) =>
      JSON.parse(init.body as string).method === "getSignaturesForAddress" ? new Response("down", { status: 503 }) : good(url, init)) as typeof fetch);
    expect(await s.run("--check-equivocation")).toBe(2);
    expect(s.err.join("\n")).toMatch(/equivocation_unchecked/);
  });
  it("needs --sig", async () => {
    const err: string[] = [];
    expect(await main(["--rows", file, "--memo", "x", "--check-equivocation"], { out: () => {}, err: (s) => err.push(s) })).toBe(2);
  });
});
