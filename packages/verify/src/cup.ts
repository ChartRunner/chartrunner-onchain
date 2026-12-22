import { BATTLE_EQUITY_RE, handleHash, userHash, type CupStandingInput } from "./leaves.ts";
import { canonicalJson, isHash, sha256Hex, type LeafEntry } from "./merkle.ts";

// A Trading Cup's other anchors (SPEC.md 7.6 to 7.8): its rules, registered before it starts (`cupreg`), who was in it
// when it started (`cupfield`), and the prizes that were paid (`cuppay`). The result itself is the `cup` anchor
// (SPEC.md 7.2). Same cup id in all of them.

export interface CupSponsorInput {
  name: string;
  url: string;
  pays: string;
  category: string;
}

/** The rules of a cup as a registration leaf commits to them. */
export interface CupRules {
  cupId: string;
  /** Market symbols in the cup's order. A symbol never contains a comma. */
  markets: readonly string[];
  /** Starting balance of every player, exactly 6 decimals ("10000.000000"). */
  startBalance: string;
  /** Planned length in seconds. */
  durationS: number;
  maxLeverage: number;
  maxParticipants: number;
  /** The start planned at the time of registration, integer epoch milliseconds. */
  startsAt: number;
  entry: "open" | "invite";
  stage: "single" | "qualifier" | "final";
  /** Places in the final (qualifier only), else null. */
  finalSize: number | null;
  /** "paper": simulated trades. "real": real trades. */
  mode: "paper" | "real";
  /** Copy trading inside the cup is allowed. */
  copyAllowed: boolean;
  /** SHA-256 of the UTF-8 text of the cup's terms, or null when it has none. */
  termsSha256: string | null;
  /** Countries (ISO 3166-1 alpha-2) this cup refuses on top of the platform's own list, in any order. */
  geoBlock: readonly string[];
  /** The winner gets a badge in the app. */
  badge: boolean;
  /** A final's qualifier: the cup id its players came from. Null for every other stage. */
  qualifierId: string | null;
  /** The declared prize: none, the host's own text, or a sponsor's. */
  prize: { kind: "none" } | { kind: "host"; text: string } | { kind: "sponsor"; sponsor: CupSponsorInput };
}

/** `ph` of a registration leaf: the hash of the declared prize, or null for none (SPEC 7.6). */
export async function prizeHash(prize: CupRules["prize"]): Promise<string | null> {
  if (prize.kind === "none") return null;
  if (prize.kind === "host") return sha256Hex(`chartrunner:prize:${prize.text}`);
  const { name, url, pays, category } = prize.sponsor;
  return sha256Hex(`chartrunner:prize:${canonicalJson({ name, url, pays, category })}`);
}

const REG_KEYS = ["bal", "bdg", "copy", "dur", "entry", "fin", "geo", "id", "k", "lev", "max", "mk", "mode", "ph", "pk", "qual", "stage", "start", "terms", "v"] as const;
const FIELD_KEYS = ["h", "id", "k", "u", "v"] as const;
const PAY_KEYS = ["amt", "h", "id", "k", "mint", "rank", "salt", "sig", "to", "u", "v"] as const;
const posInt = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;

/** Null when `leaf` is a flat object with exactly `keys` (sorted), else the reason. */
function shapeProblem(leaf: unknown, name: string, keys: readonly string[]): string | null {
  if (typeof leaf !== "object" || leaf === null || Array.isArray(leaf)) return `a ${name} leaf must be a flat object`;
  const got = Object.keys(leaf).sort();
  return got.length === keys.length && got.every((k, i) => k === keys[i]) ? null : `a ${name} leaf has exactly the keys ${keys.join(", ")}`;
}

/** Why a value is not a valid registration leaf (SPEC 7.6), or null when it is. Pass `cupId` to pin the cup. */
export function cupRegLeafProblem(leaf: unknown, cupId?: string): string | null {
  const shape = shapeProblem(leaf, "cupreg", REG_KEYS);
  if (shape) return shape;
  const o = leaf as Record<string, unknown>;
  if (o.v !== 1) return "v must be 1";
  if (o.k !== "cupreg") return 'k must be "cupreg"';
  if (typeof o.id !== "string" || o.id === "") return "id must be the cup id";
  if (cupId !== undefined && o.id !== cupId) return `id must be the anchor's cup ${cupId}`;
  if (typeof o.mk !== "string" || o.mk === "" || o.mk.split(",").some((m) => m === "" || /\s/.test(m))) return "mk must be market symbols joined by a comma";
  if (typeof o.bal !== "string" || !BATTLE_EQUITY_RE.test(o.bal)) return "bal must be a non-negative decimal string with exactly 6 decimals";
  if (!posInt(o.dur)) return "dur must be an integer, 1 or more";
  if (!posInt(o.lev)) return "lev must be an integer, 1 or more";
  if (!posInt(o.max)) return "max must be an integer, 1 or more";
  if (!posInt(o.start)) return "start must be integer epoch milliseconds";
  if (o.entry !== "open" && o.entry !== "invite") return "entry must be open or invite";
  if (o.stage !== "single" && o.stage !== "qualifier" && o.stage !== "final") return "stage must be single, qualifier or final";
  if (o.stage === "qualifier" ? !posInt(o.fin) : o.fin !== null) return "fin must be the final's places for a qualifier and null otherwise";
  if (o.mode !== "paper" && o.mode !== "real") return "mode must be paper or real";
  if (typeof o.copy !== "boolean") return "copy must be a boolean";
  if (typeof o.bdg !== "boolean") return "bdg must be a boolean";
  if (o.stage === "final" ? typeof o.qual !== "string" || o.qual === "" : o.qual !== null) return "qual must be the qualifier's cup id for a final and null otherwise";
  if (o.terms !== null && !isHash(o.terms)) return "terms must be 64 lowercase hex or null";
  if (typeof o.geo !== "string" || !/^([A-Z]{2}(,[A-Z]{2})*)?$/.test(o.geo)) return "geo must be two-letter country codes joined by a comma";
  const geo = o.geo === "" ? [] : o.geo.split(",");
  if (geo.some((c, i) => i > 0 && geo[i - 1]! >= c)) return "geo must be sorted, each country once";
  if (o.pk !== "none" && o.pk !== "host" && o.pk !== "sponsor") return "pk must be none, host or sponsor";
  if (o.pk === "none" ? o.ph !== null : !isHash(o.ph)) return "ph must be null without a prize and 64 lowercase hex with one";
  return null;
}

/**
 * The registration leaf of a cup (format v1, kind "cupreg"): the rules listed in SPEC 7.6, which also names
 * what a registration leaves out.
 * Throws when an input is outside SPEC 7.6. Keep in sync with SPEC.md section 7.6.
 */
export async function cupRegLeaf(r: CupRules): Promise<LeafEntry> {
  if (r.markets.some((m) => m.includes(","))) throw new Error("invalid cupreg leaf: a market symbol must not contain a comma");
  if (r.prize.kind === "host" && r.prize.text === "") throw new Error('invalid cupreg leaf: an empty prize text is no prize: use kind "none"');
  const leaf: LeafEntry = {
    v: 1,
    k: "cupreg",
    id: r.cupId,
    mk: r.markets.join(","),
    bal: r.startBalance,
    dur: r.durationS,
    lev: r.maxLeverage,
    max: r.maxParticipants,
    start: r.startsAt,
    entry: r.entry,
    stage: r.stage,
    fin: r.finalSize,
    mode: r.mode,
    copy: r.copyAllowed,
    bdg: r.badge,
    qual: r.qualifierId,
    terms: r.termsSha256,
    geo: [...new Set(r.geoBlock)].sort().join(","),
    pk: r.prize.kind,
    ph: await prizeHash(r.prize),
  };
  const problem = cupRegLeafProblem(leaf);
  if (problem) throw new Error(`invalid cupreg leaf: ${problem}`);
  return leaf;
}

/**
 * Whether a registration counts (SPEC 7.6): its block's time must lie before the start it names, and before the cup's
 * actual start when that is known (the results' start). Null when it counts, else the reason. An unknown block time is
 * a reason, never a pass.
 */
export function cupRegTimingProblem(leaf: LeafEntry, blockTime: number | null, actualStartMs?: number): string | null {
  const planned = leaf.start;
  if (typeof planned !== "number") return "the leaf names no start";
  if (blockTime === null || !Number.isSafeInteger(blockTime)) return "the block time is unknown";
  if (blockTime * 1000 >= planned) return "the registration was written at or after the start it names";
  if (actualStartMs !== undefined && blockTime * 1000 >= actualStartMs) return "the registration was written at or after the cup's start";
  return null;
}

/**
 * Whether a field counts (SPEC 7.7): its block's time must lie at or after the cup's start and before its end, both from
 * the results document. Later, it could have been built to fit the results. Null when it counts, else the reason.
 */
export function cupFieldTimingProblem(blockTime: number | null, startsAtMs: number, endsAtMs: number): string | null {
  if (blockTime === null || !Number.isSafeInteger(blockTime)) return "the block time is unknown";
  if (!Number.isSafeInteger(startsAtMs) || !Number.isSafeInteger(endsAtMs)) return "the cup's start and end are unknown";
  if (blockTime * 1000 < startsAtMs) return "the field was written before the cup's start";
  if (blockTime * 1000 >= endsAtMs) return "the field was written at or after the cup's end";
  return null;
}

/** Why a value is not a valid field leaf (SPEC 7.7), or null when it is. Pass `cupId` to pin the cup. */
export function cupFieldLeafProblem(leaf: unknown, cupId?: string): string | null {
  const shape = shapeProblem(leaf, "cupfield", FIELD_KEYS);
  if (shape) return shape;
  const o = leaf as Record<string, unknown>;
  if (o.v !== 1) return "v must be 1";
  if (o.k !== "cupfield") return 'k must be "cupfield"';
  if (typeof o.id !== "string" || o.id === "") return "id must be the cup id";
  if (cupId !== undefined && o.id !== cupId) return `id must be the anchor's cup ${cupId}`;
  if (!isHash(o.u)) return "u must be 64 lowercase hex";
  if (!isHash(o.h)) return "h must be 64 lowercase hex";
  return null;
}

/** One field leaf (format v1, kind "cupfield"): one player who was in the cup when it started. SPEC.md section 7.7. */
export async function cupFieldLeaf(cupId: string, player: { userId: string; name: string }): Promise<LeafEntry> {
  if (cupId === "" || player.userId === "") throw new Error("invalid cupfield leaf: cup id and userId must not be empty");
  return { v: 1, k: "cupfield", id: cupId, u: await userHash(player.userId), h: await handleHash(player.name) };
}

/**
 * The field a frozen results document implies. Every player of the field has a standing, so these leaves rebuild the
 * `cupfield` root exactly when nobody was added or left out between the start and the results.
 */
export const cupFieldLeavesFromStandings = (cupId: string, standings: readonly Pick<CupStandingInput, "userId" | "name">[]): Promise<LeafEntry[]> =>
  Promise.all(standings.map((s) => cupFieldLeaf(cupId, s)));

/** One prize that was paid: a token transfer that is already on the chain. */
export interface CupPayment {
  userId: string;
  name: string;
  /** The player's rank in the frozen results. */
  rank: number;
  /** Mint address of the token that was paid. */
  mint: string;
  /** Amount in the token's smallest unit, as a decimal string ("500000000" is 500 of a token with 6 decimals). */
  amount: string;
  /** The wallet that received it: the owner, not its token account. */
  to: string;
  /** Signature of the paying transaction. */
  signature: string;
  /**
   * 32 random bytes as 64 lowercase hex, new for every payment and shown only with the leaf. Everything else in it can be
   * guessed from public data, so without this anybody could test names against wallets.
   */
  salt: string;
}

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE_RE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const MAX_U64 = 18_446_744_073_709_551_615n;

/** Why a value is not a valid payment leaf (SPEC 7.8), or null when it is. Pass `cupId` to pin the cup. */
export function cupPayLeafProblem(leaf: unknown, cupId?: string): string | null {
  const shape = shapeProblem(leaf, "cuppay", PAY_KEYS);
  if (shape) return shape;
  const o = leaf as Record<string, unknown>;
  if (o.v !== 1) return "v must be 1";
  if (o.k !== "cuppay") return 'k must be "cuppay"';
  if (typeof o.id !== "string" || o.id === "") return "id must be the cup id";
  if (cupId !== undefined && o.id !== cupId) return `id must be the anchor's cup ${cupId}`;
  if (!posInt(o.rank)) return "rank must be an integer, 1 or more";
  if (!isHash(o.u)) return "u must be 64 lowercase hex";
  if (!isHash(o.h)) return "h must be 64 lowercase hex";
  if (!isHash(o.salt)) return "salt must be 64 lowercase hex";
  if (typeof o.mint !== "string" || !ADDRESS_RE.test(o.mint)) return "mint must be a base58 address";
  if (typeof o.amt !== "string" || !/^[1-9][0-9]{0,19}$/.test(o.amt) || BigInt(o.amt) > MAX_U64) return "amt must be a positive whole number of the token's smallest unit, as a string";
  if (typeof o.to !== "string" || !ADDRESS_RE.test(o.to)) return "to must be a base58 address";
  if (typeof o.sig !== "string" || !SIGNATURE_RE.test(o.sig)) return "sig must be a base58 transaction signature";
  return null;
}

/** Why a set of payment leaves is not valid (SPEC 7.8): a leaf breaks the schema, or one transfer is counted twice. */
export function cupPayLeavesProblem(leaves: readonly unknown[], cupId?: string): string | null {
  const seen = new Set<string>();
  for (const leaf of leaves) {
    const problem = cupPayLeafProblem(leaf, cupId);
    if (problem) return problem;
    const o = leaf as LeafEntry;
    const transfer = `${o.sig} ${o.to} ${o.mint}`;
    if (seen.has(transfer)) return `the transfer ${String(o.sig)} to ${String(o.to)} is listed twice`;
    seen.add(transfer);
  }
  return null;
}

/** One payment leaf (format v1, kind "cuppay"). Throws when an input is outside SPEC 7.8. */
export async function cupPayLeaf(cupId: string, p: CupPayment): Promise<LeafEntry> {
  if (p.userId === "") throw new Error("invalid cuppay leaf: userId must not be empty");
  const leaf: LeafEntry = { v: 1, k: "cuppay", id: cupId, rank: p.rank, u: await userHash(p.userId), h: await handleHash(p.name), mint: p.mint, amt: p.amount, to: p.to, sig: p.signature, salt: p.salt };
  const problem = cupPayLeafProblem(leaf);
  if (problem) throw new Error(`invalid cuppay leaf: ${problem}`);
  return leaf;
}
