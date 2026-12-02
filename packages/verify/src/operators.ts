// Operator key rotation (SPEC.md section 2.6). The operator address of a cluster can change. Every address that ever
// anchored stays listed, so its anchors stay verifiable, but a retired address is bounded by the last slot in which it
// was the operator: a memo it pays for in a LATER slot is not an operator anchor. A leaked old key can then sign new
// transactions, but none of them verifies.

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** One published operator address and how long it was in effect. */
export interface OperatorTerm {
  /** Base58 address of the fee payer. */
  address: string;
  /**
   * Last slot (inclusive) in which this address was the operator. Absent for the current operator. A memo paid by this
   * address counts as an operator anchor only if its finalized slot is at most this value.
   */
  untilSlot?: number;
}

/**
 * Parse "ADDRESS" or "ADDRESS@UNTILSLOT" (the CLI's --signer form, also used by the app's build-time configuration).
 * Returns null for anything else: a malformed address, a slot that is not a plain decimal safe integer, extra text.
 */
export function parseOperatorTerm(text: string): OperatorTerm | null {
  if (typeof text !== "string") return null;
  const m = /^([1-9A-HJ-NP-Za-km-z]{32,44})(?:@(0|[1-9][0-9]{0,15}))?$/.exec(text.trim());
  if (!m) return null;
  if (m[2] === undefined) return { address: m[1]! };
  const untilSlot = Number(m[2]);
  return Number.isSafeInteger(untilSlot) ? { address: m[1]!, untilSlot } : null;
}

/**
 * Check a list of terms: at least one, every address valid and listed once, every slot a non-negative safe integer,
 * and at most one open (current) term. Returns null when valid, otherwise what is wrong.
 */
export function operatorTermsProblem(terms: readonly OperatorTerm[]): string | null {
  if (!Array.isArray(terms) || terms.length === 0) return "no operator address";
  const seen = new Set<string>();
  let open = 0;
  for (const t of terms) {
    if (!t || typeof t.address !== "string" || !ADDRESS_RE.test(t.address)) return "an operator address is not a base58 address";
    if (seen.has(t.address)) return `operator address ${t.address} is listed twice`;
    seen.add(t.address);
    if (t.untilSlot === undefined) open++;
    else if (!Number.isSafeInteger(t.untilSlot) || t.untilSlot < 0) return `the last slot of ${t.address} is not a non-negative integer`;
  }
  if (open > 1) return "more than one operator address has no last slot";
  return null;
}

/**
 * Whether a transaction paid by `feePayer` in `slot` is paid by an operator in effect at that slot. A bounded term
 * needs a known slot: an unknown slot never passes a bounded term.
 */
export function paidByOperator(terms: readonly OperatorTerm[], feePayer: string | null, slot: number | null): boolean {
  if (feePayer === null) return false;
  const t = terms.find((x) => x.address === feePayer);
  if (!t) return false;
  if (t.untilSlot === undefined) return true;
  return typeof slot === "number" && Number.isSafeInteger(slot) && slot <= t.untilSlot;
}
