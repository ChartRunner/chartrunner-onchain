import { cupPayLeavesProblem } from "./cup.ts";
import type { LeafEntry } from "./merkle.ts";
import { getTransaction } from "./rpc.ts";

// Reads the payments that a `cuppay` anchor names from the chain (SPEC.md 7.8). The root only shows what the operator
// wrote down; that the money arrived is in the paying transaction itself, which anyone can read.

export interface CheckPaymentsOptions {
  /** Solana JSON-RPC endpoint of the cluster the anchor is on. The answer rests on it: use one you trust. */
  rpcUrl: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Block time (unix seconds) of the anchor: a payment must not be later. Omit when it is not known. */
  anchorBlockTime?: number;
  /** The cup's end (epoch milliseconds, from its results): a payment must not be earlier. Omit when it is not known. */
  cupEndsAtMs?: number;
}

export type CheckPaymentsResult =
  | { ok: true; count: number }
  /** `payment_*`: the chain contradicts the leaf. Every other reason: the check could not be done, which is no pass. */
  | { ok: false; reason: "leaf_schema" | "payment_missing" | "payment_failed" | "payment_amount" | "payment_time" | "payment_unchecked"; message: string };

/** What the token accounts of `owner` gained in `mint` within one transaction, or null when the RPC does not say. */
function gained(meta: any, owner: string, mint: string): bigint | null {
  const sum = (list: unknown): bigint | null => {
    if (!Array.isArray(list)) return null;
    let total = 0n;
    for (const b of list) {
      if (b?.mint !== mint) continue;
      const amount = b.uiTokenAmount?.amount;
      if (typeof b.owner !== "string" || typeof amount !== "string" || !/^[0-9]+$/.test(amount)) return null;
      if (b.owner === owner) total += BigInt(amount);
    }
    return total;
  };
  const before = sum(meta.preTokenBalances);
  const after = sum(meta.postTokenBalances);
  return before === null || after === null ? null : after - before;
}

export type ReadPaymentResult =
  | { ok: true; /** What the wallet gained, in the token's smallest unit. */ amount: bigint; slot: number | null; blockTime: number | null }
  | { ok: false; reason: "payment_missing" | "payment_failed" | "payment_unchecked"; message: string };

type Transaction = Awaited<ReturnType<typeof getTransaction>>;

async function readTransaction(signature: string, opts: Pick<CheckPaymentsOptions, "rpcUrl" | "fetch" | "timeoutMs">): Promise<Transaction | null> {
  let url: URL;
  try {
    url = new URL(opts.rpcUrl);
  } catch {
    return null;
  }
  return getTransaction(opts.fetch ?? globalThis.fetch, url, signature, "jsonParsed", "finalized", opts.timeoutMs);
}

function paymentIn(got: Transaction | null, signature: string, to: string, mint: string): ReadPaymentResult {
  if (!got) return { ok: false, reason: "payment_unchecked", message: "rpcUrl must be an http(s) URL." };
  if (!got.ok) {
    const { reason, message } = got.fail as { reason: string; message: string };
    if (reason === "tx_failed") return { ok: false, reason: "payment_failed", message: `The payment ${signature} failed on chain.` };
    // An RPC without full history answers the same as for a signature that does not exist.
    if (reason === "tx_not_found") return { ok: false, reason: "payment_missing", message: `The RPC has no finalized transaction ${signature}. Try one with full history before drawing a conclusion.` };
    return { ok: false, reason: "payment_unchecked", message: `The payment ${signature} was not checked: ${message}` };
  }
  const amount = gained(got.tx.meta, to, mint);
  if (amount === null) return { ok: false, reason: "payment_unchecked", message: `The RPC reports no usable token balances for ${signature}.` };
  const { slot, blockTime } = got.tx as { slot?: unknown; blockTime?: unknown };
  return { ok: true, amount, slot: typeof slot === "number" ? slot : null, blockTime: typeof blockTime === "number" ? blockTime : null };
}

/** What the wallet `to` gained of `mint` in one finalized transaction (SPEC 7.8). Zero or less is no payment. */
export async function readCupPayment(p: { signature: string; to: string; mint: string }, opts: Pick<CheckPaymentsOptions, "rpcUrl" | "fetch" | "timeoutMs">): Promise<ReadPaymentResult> {
  return paymentIn(await readTransaction(p.signature, opts), p.signature, p.to, p.mint);
}

/**
 * Whether every payment of a cup is on the chain as its leaf says (SPEC 7.8): the transaction is finalized and
 * succeeded, and the wallet `to` holds exactly `amt` more of `mint` after it than before.
 */
export async function checkCupPayments(leaves: readonly LeafEntry[], opts: CheckPaymentsOptions): Promise<CheckPaymentsResult> {
  const schema = cupPayLeavesProblem(leaves);
  if (schema) return { ok: false, reason: "leaf_schema", message: schema };
  const { anchorBlockTime, cupEndsAtMs } = opts;
  // One transaction can pay several winners: read it once.
  const read = new Map<string, Transaction | null>();
  for (const leaf of leaves) {
    const { sig, to, mint, amt } = leaf as { sig: string; to: string; mint: string; amt: string };
    if (!read.has(sig)) read.set(sig, await readTransaction(sig, opts));
    const paid = paymentIn(read.get(sig)!, sig, to, mint);
    if (!paid.ok) return paid;
    if (paid.amount !== BigInt(amt)) return { ok: false, reason: "payment_amount", message: `${to} gained ${paid.amount} of ${mint} in ${sig}, the entry says ${amt}.` };
    if (anchorBlockTime === undefined && cupEndsAtMs === undefined) continue;
    const at = paid.blockTime;
    if (at === null) return { ok: false, reason: "payment_unchecked", message: `The RPC reports no block time for ${sig}.` };
    if (anchorBlockTime !== undefined && at > anchorBlockTime) return { ok: false, reason: "payment_time", message: `The payment ${sig} is later than the anchor that names it.` };
    // Block times are whole seconds: a payment in the second of the end counts.
    if (cupEndsAtMs !== undefined && (at + 1) * 1000 <= cupEndsAtMs) return { ok: false, reason: "payment_time", message: `The payment ${sig} is earlier than the cup's end.` };
  }
  return { ok: true, count: leaves.length };
}
