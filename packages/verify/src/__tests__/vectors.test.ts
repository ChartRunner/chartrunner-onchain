import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ANCHOR_KINDS,
  battleLeaf,
  battleLeafProblem,
  cupFieldLeafProblem,
  cupFieldLeavesFromStandings,
  cupFieldTimingProblem,
  cupPayLeaf,
  cupPayLeafProblem,
  cupPayLeavesProblem,
  cupRegLeaf,
  cupRegLeafProblem,
  cupRegTimingProblem,
  boardLeaf,
  cupLeavesFromStandings,
  dailyRaceLeaf,
  dailyRunLeaf,
  fillsCanonical,
  fillsHash,
  formatMemo,
  handleHash,
  hashNode,
  KINDS,
  leafHash,
  MEMO_PROGRAM_ID,
  merkleProof,
  merkleRoot,
  parseMemo,
  parseLegacyCr1,
  parseMemoStrict,
  rankRowsBy,
  runHash,
  serializeRow,
  userHash,
  verifyAgainstMemo,
  verifyProof,
  type CupPayment,
  type ProofStep,
  type ResultsRow,
} from "../index.ts";

// Golden vectors shared with the ChartRunner app (drift guard). The app asserts the same file, byte for byte, against its
// own anchoring code; if either side changes a hash, a serialization or the memo format, one of the two suites fails.
// The file is produced from SPEC.md by scripts/gen-vectors.mjs (node:crypto, independent of this SDK).

const VECTORS_URL = new URL("../../../../test-vectors/v1.json", import.meta.url);
/** sha256 of test-vectors/v1.json. The app pins the same value: update both together, and only to APPEND vectors. */
const VECTORS_SHA256 = "61cb10712d23335a6ed1391041369de9e08ef71c515e2efc51417030fd75a56a";

const raw = readFileSync(VECTORS_URL);
const V = JSON.parse(raw.toString("utf8")) as Vectors;

interface TreeVector {
  name: string;
  kind: "cup";
  id: string;
  rows: ResultsRow[];
  sortedLeaves: { canonical: string; hash: string }[];
  root: string;
  count: number;
  memo: string;
  proofs: { index: number; leaf: string; proof: ProofStep[] }[];
}
interface Vectors {
  formatVersion: number;
  memoProgramId: string;
  kinds: { kind: string; signer: string; status: string; count: string }[];
  pseudonyms: { fn: "userHash" | "handleHash" | "runHash"; input: string; output: string }[];
  canonical: { name: string; row: ResultsRow; canonical: string; leafHash: string }[];
  invalidRows: { name: string; row: ResultsRow }[];
  nodes: { left: string; right: string; node: string }[];
  trees: TreeVector[];
  duplicates: { name: string; rows: ResultsRow[] }[];
  cup: { cupId: string; standings: Parameters<typeof cupLeavesFromStandings>[1]; leaves: ResultsRow[]; root: string; count: number; memo: string };
  board: { kind: "daily" | "freeplay"; date: string; rows: Parameters<typeof boardLeaf>[2][]; leaves: ResultsRow[]; root: string; count: number; memo: string };
  memos: { valid: { text: string; fields: ReturnType<typeof parseMemo> }[]; invalid: { name: string; text: string }[] };
  legacyCr1: { valid: { text: string; fields: ReturnType<typeof parseLegacyCr1> }[]; invalid: { name: string; text: string }[] };
  dailyRun: ModeVector<Omit<Parameters<typeof dailyRunLeaf>[1], "createdAt">>;
  dailyRace: ModeVector<Omit<Parameters<typeof dailyRaceLeaf>[1], "createdAt">>;
  cupReg: { name: string; rules: Parameters<typeof cupRegLeaf>[0]; leaf: Awaited<ReturnType<typeof cupRegLeaf>>; canonical: string; root: string; count: number; memo: string }[];
  cupRegTiming: { start: number; cases: { name: string; blockTime: number | null; actualStart: number | null; counts: boolean }[] };
  cupFieldTiming: { start: number; end: number; cases: { name: string; blockTime: number | null; counts: boolean }[] };
  cupField: { cupId: string; players: { userId: string; name: string }[]; leaves: unknown[]; root: string; count: number; memo: string };
  cupPay: { kind: "cuppay"; cupId: string; payments: CupPayment[]; leaves: ResultsRow[]; root: string; count: number; memo: string };
  battle: {
    kind: "battle";
    window: string;
    standings: Parameters<typeof battleLeaf>[1][];
    leaves: ResultsRow[];
    root: string;
    count: number;
    memo: string;
    sortedLeaves: { canonical: string; hash: string }[];
    proofs: { index: number; leaf: string; proof: ProofStep[] }[];
  };
  fillsHash: { name: string; fills: Parameters<typeof fillsHash>[0]; canonical: string; hash: string }[];
}
interface ModeVector<Row> {
  kind: "dailyrun" | "dailyrace";
  date: string;
  rows: Row[];
  leaves: ResultsRow[];
  root: string;
  count: number;
  memo: string;
  sortedLeaves: { canonical: string; hash: string }[];
  proofs: { index: number; leaf: string; proof: ProofStep[] }[];
}

describe("test-vectors/v1.json", () => {
  it("is the pinned file", () => {
    expect(createHash("sha256").update(raw).digest("hex")).toBe(VECTORS_SHA256);
    expect(V.formatVersion).toBe(1);
  });
  it("names the same Memo program and kinds registry as the SDK", () => {
    expect(V.memoProgramId).toBe(MEMO_PROGRAM_ID);
    expect(V.kinds.map((k) => k.kind)).toEqual([...ANCHOR_KINDS]);
    for (const k of V.kinds) expect(KINDS[k.kind as keyof typeof KINDS]).toMatchObject({ signer: k.signer, status: k.status, count: k.count });
  });
});

describe("pseudonyms", () => {
  const fns = { userHash, handleHash, runHash };
  for (const p of V.pseudonyms) it(`${p.fn}(${p.input})`, async () => expect(await fns[p.fn](p.input)).toBe(p.output));
});

describe("canonical rows and leaf hashes", () => {
  for (const c of V.canonical) {
    it(c.name, async () => {
      expect(serializeRow(c.row)).toBe(c.canonical);
      expect(await leafHash(c.row)).toBe(c.leafHash);
    });
  }
  for (const c of V.invalidRows) it(`rejects: ${c.name}`, async () => await expect(merkleRoot([c.row])).rejects.toThrow());
  for (const d of V.duplicates) it(`rejects duplicates: ${d.name}`, async () => await expect(merkleRoot(d.rows)).rejects.toThrow());
});

describe("node hash", () => {
  for (const n of V.nodes) it(`${n.left.slice(0, 8)} + ${n.right.slice(0, 8)}`, async () => expect(await hashNode(n.left, n.right)).toBe(n.node));
});

describe("trees, proofs and memos", () => {
  for (const t of V.trees) {
    it(t.name, async () => {
      expect(await merkleRoot(t.rows)).toEqual({ root: t.root, count: t.count });
      expect(await merkleRoot([...t.rows].reverse())).toEqual({ root: t.root, count: t.count });
      expect(formatMemo({ kind: t.kind, id: t.id, root: t.root, count: t.count })).toBe(t.memo);
      for (const p of t.proofs) {
        const got = await merkleProof(t.rows, p.index);
        expect(got.leaf).toBe(p.leaf);
        expect(got.leafHash).toBe(t.sortedLeaves[p.index]!.hash);
        expect(got.proof).toEqual(p.proof);
        expect(await verifyProof(p.leaf, p.proof, t.root)).toBe(true);
        expect(await verifyAgainstMemo({ leaf: p.leaf, proof: p.proof, memoText: t.memo })).toMatchObject({ ok: true });
      }
      expect(await verifyAgainstMemo({ rows: t.rows, memoText: t.memo })).toMatchObject({ ok: true, root: t.root });
    });
  }
});

describe("leaf schemas", () => {
  it("cup leaves from frozen standings", async () => {
    const leaves = await cupLeavesFromStandings(V.cup.cupId, V.cup.standings);
    expect(leaves).toEqual(V.cup.leaves);
    expect(await merkleRoot(leaves)).toEqual({ root: V.cup.root, count: V.cup.count });
    expect(formatMemo({ kind: "cup", id: V.cup.cupId, root: V.cup.root, count: V.cup.count })).toBe(V.cup.memo);
  });
  it("board leaves", async () => {
    const leaves = await Promise.all(V.board.rows.map((r) => boardLeaf(V.board.kind, V.board.date, r)));
    expect(leaves).toEqual(V.board.leaves);
    expect(await merkleRoot(leaves)).toEqual({ root: V.board.root, count: V.board.count });
    expect(formatMemo({ kind: V.board.kind, id: V.board.date, root: V.board.root, count: V.board.count })).toBe(V.board.memo);
  });
});

describe("Daily Run and Daily Race leaf schemas (SPEC 7.3, 7.4)", () => {
  const at = "2026-10-12T00:00:00.000Z";
  it("dailyrun: ranks by score and builds the vector leaves, root and memo", async () => {
    const d = V.dailyRun;
    expect(rankRowsBy(d.rows, (r) => r.score).map((r) => r.rank)).toEqual(d.rows.map((r) => r.rank));
    const leaves = await Promise.all(d.rows.map((r) => dailyRunLeaf(d.date, { ...r, createdAt: at })));
    expect(leaves).toEqual(d.leaves);
    expect(await merkleRoot(leaves)).toEqual({ root: d.root, count: d.count });
    expect(formatMemo({ kind: "dailyrun", id: d.date, root: d.root, count: d.count })).toBe(d.memo);
    expect(d.sortedLeaves.map((l) => l.canonical).sort()).toEqual(leaves.map((l) => serializeRow(l)).sort());
    for (const p of d.proofs) expect(await verifyAgainstMemo({ leaf: p.leaf, proof: p.proof, memoText: d.memo, expect: { kind: "dailyrun", id: d.date } })).toMatchObject({ ok: true });
  });
  it("dailyrace: ranks by finish tick (lowest first) and builds the vector leaves, root and memo", async () => {
    const d = V.dailyRace;
    expect(rankRowsBy(d.rows, (r) => r.finishTick).map((r) => r.rank)).toEqual(d.rows.map((r) => r.rank));
    const leaves = await Promise.all(d.rows.map((r) => dailyRaceLeaf(d.date, { ...r, createdAt: at })));
    expect(leaves).toEqual(d.leaves);
    expect(await merkleRoot(leaves)).toEqual({ root: d.root, count: d.count });
    expect(formatMemo({ kind: "dailyrace", id: d.date, root: d.root, count: d.count })).toBe(d.memo);
    for (const p of d.proofs) expect(await verifyAgainstMemo({ leaf: p.leaf, proof: p.proof, memoText: d.memo, expect: { kind: "dailyrace", id: d.date } })).toMatchObject({ ok: true });
    // A leaf of one board never verifies against the other board's anchor (k is in the leaf).
    expect(await verifyAgainstMemo({ leaf: d.proofs[0]!.leaf, proof: d.proofs[0]!.proof, memoText: V.dailyRun.memo })).toMatchObject({ ok: false });
  });
  it("the leaves carry exactly the documented keys", () => {
    expect(Object.keys(V.dailyRun.leaves[0]!).sort()).toEqual(["d", "dist", "fin", "h", "hc", "k", "r", "rank", "s", "u", "v"]);
    expect(Object.keys(V.dailyRace.leaves[0]!).sort()).toEqual(["d", "dist", "ft", "h", "hc", "k", "r", "rank", "u", "v"]);
  });
});

describe("battle leaf schema (SPEC 7.5)", () => {
  it("builds the vector leaves, root and memo from the frozen standings", async () => {
    const d = V.battle;
    const leaves = await Promise.all(d.standings.map((s) => battleLeaf(d.window, s)));
    expect(leaves).toEqual(d.leaves);
    for (const l of leaves) expect(battleLeafProblem(l, d.window)).toBeNull();
    expect(await merkleRoot(leaves)).toEqual({ root: d.root, count: d.count });
    expect(formatMemo({ kind: "battle", id: d.window, root: d.root, count: d.count })).toBe(d.memo);
    expect(d.sortedLeaves.map((l) => l.canonical).sort()).toEqual(leaves.map((l) => serializeRow(l)).sort());
    for (const p of d.proofs) expect(await verifyAgainstMemo({ leaf: p.leaf, proof: p.proof, memoText: d.memo, expect: { kind: "battle", id: d.window } })).toMatchObject({ ok: true });
    // Pinned to another window or kind, the same anchor does not verify.
    const p0 = d.proofs[0]!;
    expect(await verifyAgainstMemo({ leaf: p0.leaf, proof: p0.proof, memoText: d.memo, expect: { kind: "battle", id: "2026-10-19T08" } })).toMatchObject({ ok: false });
    expect(await verifyAgainstMemo({ leaf: p0.leaf, proof: p0.proof, memoText: V.dailyRace.memo })).toMatchObject({ ok: false });
  });
  it("the leaves carry exactly the documented keys, in canonical order", () => {
    expect(Object.keys(V.battle.leaves[0]!).sort()).toEqual(["b", "eq", "fh", "fin", "h", "id", "k", "out", "pct", "rank", "tr", "u", "v"]);
    expect(V.battle.sortedLeaves[0]!.canonical).toMatch(/^\{"b":"[0-9a-f-]{36}","eq":"[0-9.]+","fh":"[0-9a-f]{64}","fin":(true|false),"h":"[0-9a-f]{64}","id":"2026-10-19T04","k":"battle","out":(true|false),"pct":"-?[0-9.]+","rank":[1-9][0-9]*,"tr":[0-9]+,"u":"[0-9a-f]{64}","v":1\}$/);
  });
});

describe("fills hash fh (SPEC 7.2.1)", () => {
  for (const v of V.fillsHash) {
    it(v.name, async () => {
      expect(fillsCanonical(v.fills)).toBe(v.canonical);
      expect(await fillsHash(v.fills)).toBe(v.hash);
      expect(createHash("sha256").update(v.canonical, "utf8").digest("hex")).toBe(v.hash);
    });
  }
  it("the empty list is [] and hashes to the documented value", () => {
    expect(V.fillsHash[0]).toMatchObject({ canonical: "[]", hash: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945" });
  });
});

describe("memo parsing", () => {
  for (const m of V.memos.valid) {
    it(`accepts ${m.text.slice(0, 40)}...`, () => {
      expect(parseMemo(m.text)).toEqual(m.fields);
      expect(formatMemo(m.fields!)).toBe(m.text);
    });
  }
  for (const m of V.memos.invalid) {
    it(`rejects: ${m.name}`, () => {
      expect(parseMemo(m.text)).toBeNull();
      expect(parseMemoStrict(m.text).ok).toBe(false);
    });
  }
});

describe("legacy cr1 parsing", () => {
  for (const m of V.legacyCr1.valid) it(`accepts ${m.text.slice(0, 24)}...`, () => expect(parseLegacyCr1(m.text)).toEqual(m.fields));
  for (const m of V.legacyCr1.invalid) it(`rejects: ${m.name}`, () => expect(parseLegacyCr1(m.text)).toBeNull());
});

describe("cup registration leaf (SPEC 7.6)", () => {
  for (const v of V.cupReg) {
    it(`rebuilds: ${v.name}`, async () => {
      const leaf = await cupRegLeaf(v.rules);
      expect(leaf).toEqual(v.leaf);
      expect(serializeRow(leaf)).toBe(v.canonical);
      expect(cupRegLeafProblem(leaf, v.rules.cupId)).toBeNull();
      expect(await merkleRoot([leaf])).toEqual({ root: v.root, count: 1 });
      expect(formatMemo({ kind: "cupreg", id: v.rules.cupId, root: v.root, count: 1 })).toBe(v.memo);
    });
  }
  it("any changed rule gives another root", async () => {
    const v = V.cupReg[3]!;
    const changes: Partial<typeof v.rules>[] = [
      { markets: ["ETHUSDT"] }, { startBalance: "10000.000001" }, { durationS: 901 }, { maxLeverage: 21 }, { maxParticipants: 9 }, { startsAt: v.rules.startsAt + 1 }, { entry: "invite" },
      { stage: "final", qualifierId: "q" }, { badge: true }, { mode: "real" }, { copyAllowed: true }, { termsSha256: null }, { geoBlock: ["US"] }, { prize: { kind: "none" } }, { prize: { kind: "host", text: "x" } },
    ];
    for (const c of changes) expect((await merkleRoot([await cupRegLeaf({ ...v.rules, ...c })])).root, JSON.stringify(c)).not.toBe(v.root);
    const same = await cupRegLeaf({ ...v.rules, geoBlock: ["GB", "US", "DE", "US"] });
    expect(same).toEqual(v.leaf);
  });
  it("refuses values outside the schema", async () => {
    const r = V.cupReg[0]!.rules;
    for (const c of [{ markets: ["A,B"] }, { markets: [] }, { startBalance: "10000" }, { durationS: 0 }, { maxLeverage: 1.5 }, { startsAt: 0 }, { finalSize: 4 }, { stage: "qualifier" as const }, { stage: "final" as const }, { qualifierId: "q" }, { startBalance: "-1.000000" }, { startBalance: "01.000000" }, { prize: { kind: "host" as const, text: "" } }, { termsSha256: "x" }, { geoBlock: ["de"] }])
      await expect(cupRegLeaf({ ...r, ...c }), JSON.stringify(c)).rejects.toThrow(/invalid cupreg leaf/);
    const leaf = V.cupReg[3]!.leaf;
    expect(cupRegLeafProblem({ ...leaf, geo: "US,DE" })).toMatch(/sorted/);
    expect(cupRegLeafProblem({ ...leaf, ph: null })).toMatch(/ph/);
    expect(cupRegLeafProblem({ ...leaf, extra: 1 })).toMatch(/exactly the keys/);
    expect(cupRegLeafProblem(leaf, "another-cup")).toMatch(/id/);
    expect(cupRegLeafProblem(null)).toMatch(/flat object/);
  });
  for (const c of V.cupRegTiming.cases) {
    it(`${c.counts ? "counts" : "does not count"}: ${c.name}`, () => {
      const p = cupRegTimingProblem({ start: V.cupRegTiming.start }, c.blockTime, c.actualStart ?? undefined);
      expect(p === null).toBe(c.counts);
    });
  }
});

describe("cup field leaf (SPEC 7.7)", () => {
  it("rebuilds the root from the players, and from the frozen standings of the same cup", async () => {
    const d = V.cupField;
    const leaves = await cupFieldLeavesFromStandings(d.cupId, d.players);
    expect(leaves).toEqual(d.leaves);
    for (const l of leaves) expect(cupFieldLeafProblem(l, d.cupId)).toBeNull();
    expect(await merkleRoot(leaves)).toEqual({ root: d.root, count: d.count });
    expect(formatMemo({ kind: "cupfield", id: d.cupId, root: d.root, count: d.count })).toBe(d.memo);
    expect(await merkleRoot(await cupFieldLeavesFromStandings(d.cupId, V.cup.standings))).toEqual({ root: d.root, count: d.count });
  });
  for (const c of V.cupFieldTiming.cases) {
    it(`${c.counts ? "counts" : "does not count"}: ${c.name}`, () => {
      expect(cupFieldTimingProblem(c.blockTime, V.cupFieldTiming.start, V.cupFieldTiming.end) === null).toBe(c.counts);
    });
  }
  it("a player left out of the results shows", async () => {
    const d = V.cupField;
    expect((await merkleRoot(await cupFieldLeavesFromStandings(d.cupId, d.players.slice(1)))).root).not.toBe(d.root);
  });
  it("checks a built leaf", () => {
    const l = V.cupField.leaves[0] as Record<string, unknown>;
    expect(cupFieldLeafProblem({ ...l, u: "x" })).toMatch(/u must/);
    expect(cupFieldLeafProblem({ ...l, k: "cup" })).toMatch(/cupfield/);
    expect(cupFieldLeafProblem(l, "another-cup")).toMatch(/id/);
  });
});

describe("cup payment leaf (SPEC 7.8)", () => {
  const d = V.cupPay;
  it("rebuilds the leaves and the root from the payments", async () => {
    const leaves = await Promise.all(d.payments.map((p) => cupPayLeaf(d.cupId, p)));
    expect(leaves).toEqual(d.leaves);
    expect(cupPayLeavesProblem(leaves, d.cupId)).toBeNull();
    expect(await merkleRoot(leaves)).toEqual({ root: d.root, count: d.count });
    expect(formatMemo({ kind: "cuppay", id: d.cupId, root: d.root, count: d.count })).toBe(d.memo);
  });
  it("refuses a leaf outside the schema", () => {
    const l = d.leaves[0] as Record<string, unknown>;
    for (const amt of ["0", "05", "-1", "1.5", 5, "18446744073709551616"]) expect(cupPayLeafProblem({ ...l, amt }), String(amt)).toMatch(/amt/);
    expect(cupPayLeafProblem({ ...l, to: "0OIl" })).toMatch(/to must/);
    expect(cupPayLeafProblem({ ...l, sig: "x" })).toMatch(/sig must/);
    expect(cupPayLeafProblem({ ...l, rank: 0 })).toMatch(/rank/);
    for (const salt of ["", "a".repeat(32), undefined]) expect(cupPayLeafProblem({ ...l, salt })).toMatch(/salt/);
    expect(cupPayLeafProblem({ ...l, extra: 1 })).toMatch(/exactly the keys/);
    expect(cupPayLeafProblem(l, "another-cup")).toMatch(/id/);
  });
  it("counts one transfer once, also under another player's name", () => {
    expect(cupPayLeavesProblem([d.leaves[0], { ...d.leaves[1], to: d.leaves[0]!.to }])).toMatch(/listed twice/);
  });
});
