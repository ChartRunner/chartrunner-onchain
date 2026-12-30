# ChartRunner on-chain anchor format, v1

Status: **frozen**. Anchors in this format are on Solana and cannot be changed, so nothing in this document that
affects bytes on chain or hashes may change. Section 9 describes how the format may grow.

This document is derived from the reference implementation in [`packages/verify`](packages/verify) (the same code the
ChartRunner app runs to build and check anchors). If this document and that code ever disagree, the code that produced
the anchors already on chain is the ground truth, and this document is the bug. The golden vectors in
[`test-vectors/v1.json`](test-vectors/v1.json) pin the behavior byte for byte.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Overview

ChartRunner commits to a frozen result set (one Trading Cup, one UTC day of a leaderboard, or the battles frozen in one
4-hour UTC window) by writing a single
line of text to Solana with the SPL Memo program:

```
chartrunner:v1:<kind>:<id>:<root>:<count>
```

`root` is the root of a Merkle tree over the result rows, `count` the number of rows. There is no custom on-chain
program. Every kind has a signer model (2.2): result sets (cups, leaderboard days) are authenticated by the
transaction's fee payer, which is ChartRunner's published operator address (2.6); planned user kinds (maps, strategies,
bots, backtests) are authenticated by the user's own wallet signing the transaction.

Anyone holding the rows (or a single row and its Merkle proof) can recompute the root and compare it with the memo,
without trusting the ChartRunner server.

## 2. The memo

### 2.1 Grammar

The memo is the UTF-8 data of one SPL Memo instruction. It MUST match this regular expression exactly, over the whole
string, with no trimming or normalization of any kind:

```
^chartrunner:v1:([a-z]+):([A-Za-z0-9._-]{1,64}):([0-9a-f]{64}):([1-9][0-9]{0,8})$
```

and the first group MUST be one of the kinds in the registry (2.2). For a kind whose count rule is "one" (every user
kind, and `cupreg`), the count MUST be exactly `1`. For `battle`, the id MUST be a battle window (2.2: `YYYY-MM-DDTHH` on a real
date, `HH` one of `00`, `04`, `08`, `12`, `16`, `20`) and the count MUST NOT exceed `10000`. No other kind has a rule
beyond the shared grammar, so these rules change the meaning of no memo of an earlier kind.

| field   | rule |
| ------- | ---- |
| prefix  | the literal `chartrunner:v1:` (lowercase, version `v1`) |
| `kind`  | one of the kinds in the registry (2.2) |
| `id`    | 1 to 64 characters from `A-Z a-z 0-9 . _ -` (no `:`, no whitespace). An identifier, never a free-text name |
| `root`  | the Merkle root, 64 lowercase hexadecimal characters (32 bytes) |
| `count` | the number of leaves, decimal, 1 to 999999999, no sign, no leading zeros; exactly `1` for user kinds and `cupreg` |

A parser MUST reject anything else, including: leading or trailing whitespace or newline, an uppercase kind or root,
a shorter or longer root, a count of `0`, a count with a leading zero, a count of ten or more digits, a count other than
`1` for a user kind or a `cupreg`, an empty or over-long id, an id containing `:` or a space, a `battle` id that is not a battle
window (an hour outside the six, a date that does not exist, a missing or lowercase `T`) or a `battle` count over
`10000`, extra or missing fields, any version other than `v1`, and any other prefix. The longest valid memo is 164 bytes
(a 9-character kind such as `dailyrace`, a 64-character id and a 9-digit count); before `dailyrace` was registered it
was 163. A `battle` memo is at most 106 bytes (a 13-character id and a count of at most 5 digits), so registering
`battle` leaves the maximum at 164. A battle window's characters (`0-9`, `-`, `T`) are all in the id alphabet.

A writer MUST only emit text that this parser accepts and that formats back to the same text (the reference operator
code parses the memo, re-formats it, and refuses to sign unless the two are identical).

### 2.2 Kinds registry

Every kind is listed in a registry (`KINDS` in `packages/verify/src/kinds.ts`). Each entry declares its **signer
model**, its **leaf schema**, its **id**, and its **count rule**. A kind that is not in the registry is not a ChartRunner
anchor.

Signer models:

- `operator`: the transaction's fee payer is the published operator address (2.6). Operator kinds commit to a result
  set; `count` is the number of leaves.
- `user`: the user's own wallet is among the transaction's signers. User kinds commit to one entity: `id` is an opaque
  entity id (never a free-text name), `root` is a single-leaf root (the leaf hash of that entity's leaf, section 4) and
  `count` is always `1`. The fee payer may be someone else.

| kind       | signer   | `id`                | leaves                                                              | count | status |
| ---------- | -------- | ------------------- | ------------------------------------------------------------------- | ----- | ------ |
| `freeplay` | operator | `YYYY-MM-DD` (UTC)  | board leaf (7.1): best free-play run per player on that UTC day      | any   | active |
| `daily`    | operator | `YYYY-MM-DD` (UTC)  | board leaf (7.1): best run per player on that day's shared chart, runs without a mode | any   | active |
| `cup`      | operator | the cup id          | cup leaf (7.2): one per final standing                               | any   | active |
| `dailyrun` | operator | `YYYY-MM-DD` (UTC)  | Daily Run leaf (7.3): best Daily Run per player on that day's chart  | any   | active |
| `dailyrace`| operator | `YYYY-MM-DD` (UTC)  | Daily Race leaf (7.4): best arrived Daily Race per player that day   | any   | active |
| `battle`   | operator | `YYYY-MM-DDTHH` (UTC 4-hour window, `HH` in `00 04 08 12 16 20`) | battle leaf (7.5): one per final standing of every battle frozen in that window | any, at most 10000 | active |
| `cupreg`   | operator | the cup id          | cup registration leaf (7.6): the cup's rules, written before it starts | 1    | active |
| `cupfield` | operator | the cup id          | cup field leaf (7.7): one per player in the cup when it started      | any   | active |
| `cuppay`   | operator | the cup id          | cup payment leaf (7.8): one per prize that was paid                  | any   | active |
| `xp`       | operator | not defined yet     | XP ledger daily totals, schema not defined yet                       | any   | reserved |
| `map`      | user     | opaque entity id    | one entity leaf, schema not defined yet                              | 1     | planned |
| `strategy` | user     | opaque entity id    | one entity leaf, schema not defined yet                              | 1     | planned |
| `bot`      | user     | opaque entity id    | one entity leaf, schema not defined yet                              | 1     | planned |
| `backtest` | user     | opaque entity id    | one entity leaf, schema not defined yet                              | 1     | planned |

Status: `active` kinds are produced today. `reserved` and `planned` kinds are accepted by the grammar but not produced
yet; their leaf schema (and, for `xp`, its id) is specified here and frozen before the first mainnet anchor of that kind
(section 9). Until then nobody can rebuild such a root from data, so a verifier can check only the memo, the signer and
a leaf-plus-proof that the caller already holds.

A day board is anchored only after its UTC day has ended. A cup is anchored after its results are frozen.

A cup can have up to four anchors under the same `id`, one per kind: `cupreg` before it starts, `cupfield` once it has
started, `cup` after its results are frozen, `cuppay` once its prizes are paid. Each stands on its own. A cup without a `cupreg` was not registered; that
says nothing against its result, but its rules are then not on chain. A `cupreg` written at or after the start does
not count as a registration (7.6).

The daily chart has three boards per date. Since the Daily Run and Daily Race modes were introduced, a run on the daily
chart is played in one mode, `run` or `race`, or, for runs from before the modes, in none. `daily` covers the runs
without a mode (the board from before the modes), `dailyrun` the Daily Run board and `dailyrace` the Daily Race
board. The three never share a run, and the same date can be anchored under all three. Kind names follow the memo
grammar (`[a-z]+`): no separator, so `dailyrun`, not `daily-run` or `daily_run`.

A battle window is the 4-hour UTC interval `[HH:00, HH+4:00)` of its date: `2026-10-19T04` is 04:00:00.000 up to, not
including, 08:00 UTC on 2026-10-19, and `2026-10-19T20` ends at 00:00 UTC on 2026-10-20. The id is valid only when the
date exists in the Gregorian calendar (year `0001` to `9999`, leap years included) and `HH` is one of the six window
starts; the separator is an uppercase `T`, and there are no minutes, seconds or zone suffix. A battle belongs to the
window in which its results were frozen, wherever it started. One anchor covers every battle frozen in that window,
with one leaf per final standing, and is written only after the window has ended. A window in which no battle was
frozen is not anchored (there is no anchor of zero rows, section 4). A `battle` anchor carries at most 10000 leaves.
How a window with more standings than that would be split is not defined in v1; such a window cannot be anchored
under `battle` until a later revision of this document defines it.

The pair (`kind`, `id`) names the snapshot. Verifiers SHOULD pin both (the reference verifier's `expect` option and the
CLI's `--kind` / `--id`) so that a valid memo for one snapshot cannot be presented as the anchor of another.

### 2.3 Transaction

- Program: the SPL Memo program, **`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`**. Instructions of any other memo
  program (including the legacy Memo v1 program) are not anchors.
- The memo instruction carries no accounts. It is authenticated by the transaction's signers: for an operator kind the
  fee payer MUST be the operator address ChartRunner publishes; for a user kind the user's wallet MUST be among the
  signers.
- Transactions written by the operator contain exactly one Memo instruction plus, optionally, two ComputeBudget
  instructions (`SetComputeUnitLimit`, `SetComputeUnitPrice`), and nothing else: one signer (the fee payer), no other
  programs, no account references, no address lookup tables. This is a property of the writer. The reference verifier
  does not reject a transaction for carrying other instructions; it requires exactly one Memo instruction (2.4).

### 2.4 Verification rules (on chain)

A verifier reading an anchor transaction from an RPC node MUST apply all of the following. The reference implementation
is `fetchMemo` / `verifyAgainstSignature` in `packages/verify/src/rpc.ts`.

1. **The caller chooses the RPC.** There is no default endpoint. Use an RPC you trust for the cluster the anchor lives on.
2. **Commitment.** Read the transaction at `finalized` (the default) or, if the caller accepts rollback risk,
   `confirmed`. Nothing below those levels counts. (The operator marks its own anchor confirmed when the signature
   status is `confirmed` or `finalized` with no error.)
3. **Right transaction.** The returned transaction's first signature MUST equal the signature that was requested.
4. **Executed successfully.** Execution metadata MUST be present and `meta.err` MUST be `null`. Missing metadata is
   a failure, never a success.
5. **Exactly one memo.** The transaction MUST contain exactly one instruction of the Memo program in 2.3, counting
   every such instruction whether or not the RPC could parse its data, and that one instruction's parsed data MUST be a
   string. Zero (or one that is not readable text) is `no_memo`; more than one is `multiple_memos`. A verifier MUST NOT
   pick "the first" memo of a transaction that has several.
6. **Signer, by the kind's signer model.** Anyone can post a memo with any text, so a root match without this check
   proves nothing.
   - Operator kinds, and any text that is not a valid `chartrunner:v1` memo: the fee payer (`accountKeys[0]`) MUST
     equal a published operator address (2.6), and the transaction's slot MUST lie within that address's term (at
     most its last slot, if it has one). Another account co-signing is not enough.
   - User kinds: the expected wallet MUST be among the transaction's signers, read from the signer flags of the
     `jsonParsed` account keys. Account keys without signer flags prove only the fee payer.

   The reference CLI refuses to run an on-chain check without `--signer`. The library's `expectSigner` option applies
   exactly this rule for one address, and `expectOperators` applies it for the full list of 2.6 with their last slots; it is optional only so that a caller can compare the returned `feePayer` / `signers` itself. A
   caller that does neither has not verified anything.
7. **Strict parse.** The memo text MUST pass the grammar in 2.1 exactly as stored on chain.
8. **Then** run the offline checks in section 6 against that memo.
9. **Equivocation (operator kinds).** A single transaction cannot show that it is the only anchor for its (kind, id).
   A verifier that needs that assurance runs the scan in 2.5 and applies its rule to the transaction in hand
   (reference CLI: `--check-equivocation`, limit `--max-signatures`). When another anchor has a different root or
   count, a checked anchor that does not match the first finalized anchor's root and count is a mismatch (exit `1`),
   and one that matches passes with a prominent warning; a duplicate passes with a warning; a scan that could not
   complete, or that did not find the checked transaction, is an error (exit `2`) and the result MUST be presented as
   "root verified, uniqueness not checked", never as plainly verified.
10. **Local signature check (optional, recommended where available).** Rules 3 to 6 take the RPC's word for the
   transaction's contents. A verifier MAY also fetch the wire transaction (`encoding: "base64"`), verify every required
   Ed25519 signature over the message bytes itself, and require the signed bytes to carry the requested signature, the
   same fee payer, the same signers and exactly one Memo instruction with the same text. A mismatch (`tx_mismatch`),
   an invalid signature (`bad_signature`) or undecodable bytes (`tx_undecodable`) MUST fail. Execution status
   (`meta.err`) is not signed and still comes from the RPC. A runtime without Ed25519 MUST report the check as not
   performed, never as passed. Reference: `fetchMemo(..., { verifySignature: true })` (`signatureCheck`:
   `verified` / `unsupported` / `not_requested`), `sigcheck.ts`, CLI `--verify-signature`.

**An outage is not an answer.** Any RPC failure (unreachable, HTTP error, JSON-RPC error, unreadable body, transaction
not found) MUST be reported as an error with a reason. It MUST NOT be reported as "verified", and it MUST NOT be read as
"there is no anchor" or as an empty result. The reference CLI exits `2` for these, `1` for a mismatch, `0` only when
verified.

### 2.5 Equivocation: the first finalized operator memo wins

For an operator kind, the anchor of a (kind, id) on a cluster is the **first finalized** transaction (lowest slot) that
passes 2.4 rules 3 to 7 with the fee payer equal to an operator address in effect at that slot (2.6). After a key
rotation the scan covers every listed address, each only up to its last slot. Any later operator memo for the same (kind, id)
is void, whatever it says.

The operator's writer is idempotent per (kind, id, cluster) and never sends a second anchor on purpose. If one exists
anyway:

- same root and count as the first: a **duplicate**. Harmless, but it should not happen.
- a different root or count: **equivocation**. The operator committed to two different result sets under one name.
  Verifiers SHOULD report it prominently, and the first finalized memo still wins.
- two different memos in the same lowest slot: equivocation with **no winner**, since slot order cannot decide.

Applied to one transaction being verified (the "checked" anchor), the verifier looks it up among the anchors a
completed scan found, by signature, and uses the scan's own reading of it (its slot comes from the scan's finalized
read, never from whoever supplied the signature). Then:

| situation | verdict |
| --------- | ------- |
| the scan could not complete, or completed without finding the checked transaction (or read other content for it) | not a pass: "root verified, uniqueness not checked" (the checked anchor is never added to the scan's result by hand) |
| it is the only anchor | pass |
| others with the same root and count (duplicate) | pass, with a warning naming the first finalized |
| others with a different root or count, and it has the same root and count as the first finalized (it is that anchor, or a duplicate of it) | pass, with a prominent equivocation warning: that result counts, the different later ones are void |
| others with a different root or count, and it does not match the first finalized (or there is no winner) | fail: this anchor is void |

The scan reads the history until the node returns an **empty** page; a page shorter than the requested limit is not the
end of history. A page whose cursor does not advance (its last signature was already seen) ends the scan as incomplete.
Anyone can send transactions to the operator address, so the history can be long; the reference default reads up to
100000 signatures and the limit is configurable.

The reference helper `checkEquivocation({ rpcUrl, operators, kind, id })` (or `operator` for a single address) in
`packages/verify/src/equivocation.ts` pages through each operator address's finalized signature history (`getSignaturesForAddress`), skips failed
transactions and those whose reported memo does not name the (kind, id), re-reads every remaining candidate with the
rules in 2.4, and returns `none`, `unique`, `duplicate` or `equivocation` together with every anchor found and the
winner. A history it could not read completely (outage, pruned transaction, more signatures than its limit, a cursor that
does not advance, an entry whose memo the RPC did not report) is a failure with a reason, never `none` or `unique`. `anchorStanding(result, checked)` applies the
table above to a checked anchor (`not_in_scan`, `sole`, `duplicate`, `equivocation_first`, `not_first`).

The rule covers operator kinds. For user kinds it is not defined yet; it will be specified with their leaf schemas.

### 2.6 Operator addresses

Verification is independent only if the operator address is published somewhere other than the app being checked.
This section is that place.

| cluster        | operator address                               | in effect from | last slot |
| -------------- | ---------------------------------------------- | -------------- | --------- |
| `mainnet-beta` | `68tWAPfHGkfVzNK1D7PxzVrBrDbtiyqmW2wddwqEmVhy` | 2026-10-06     | `476515136` (retired 2026-12-02) |
| `mainnet-beta` | `HXsZqAU3YDNpdBaQ8vcvzENaMSB3iCMGjeaBr9ny2FdL` | 2026-12-02     | none: current |
| `devnet`       | none: ChartRunner does not anchor on devnet     |                |           |

An address listed here is a public key only. The private key is never in this repository.

**Key rotation.** Rotating the operator key adds a row for the new address with the date it took effect, and gives the
old row a **last slot**: the highest slot in which the old address was the operator, at least the slot of its last
anchor and below the new address's first. Old rows stay, so anchors signed by an earlier key remain valid. A memo the
old address pays for in a later slot is **not** an operator anchor, whatever it says: a retired key, even a leaked one,
cannot add or replace results. Only the current row has no last slot, and every listed address appears once.

Verifiers apply this to the slot of the transaction as read under 2.4 (never a slot supplied by the caller) and treat
an unknown slot as outside every bounded term. Reference: `OperatorTerm`, `parseOperatorTerm`, `paidByOperator` in
`packages/verify/src/operators.ts`; CLI: one `--signer` per listed address, retired ones as `<address>@<last slot>`.

## 3. Canonical row serialization

Each result row is a flat JSON object. Its canonical text is what gets hashed.

- Values MUST be one of: a string, a boolean, `null`, or a number that is a safe integer
  (`-(2^53 - 1)` to `2^53 - 1`). Floats, `NaN`, infinities, unsafe integers, objects, arrays and `undefined` MUST be
  rejected. Money and percentages are therefore carried as fixed-decimal strings (for example `"10500.123457"`).
- Keys are sorted ascending by **UTF-16 code unit** (the default JavaScript string sort). This differs from Unicode
  code point order for characters outside the Basic Multilingual Plane: `"😀"` (U+1F600, code units D83D DE00) sorts
  before `"～"` (U+FF5E). The vectors include this case.
- Output is `{` + `"key":value` pairs joined by `,` + `}`, with no whitespace anywhere.
- Keys and string values are encoded exactly as ECMAScript `JSON.stringify` encodes a string: `"` and `\` are escaped
  as `\"` and `\\`; U+0008, U+0009, U+000A, U+000C, U+000D as `\b`, `\t`, `\n`, `\f`, `\r`; every other code point
  below U+0020 as `\u00xx` with lowercase hex; lone surrogates as `\udxxx` with lowercase hex; everything else
  (including U+007F, U+2028, U+2029 and all non-ASCII) literally, encoded as UTF-8.
- Integers are written in plain decimal, with a leading `-` when negative and no exponent. `-0` is written `0`.

Example: `{"s": 1, "id": "a"}` serializes to `{"id":"a","s":1}`.

## 4. Merkle tree

```
leaf_hash = SHA-256( 0x00 || UTF-8(canonical_row_text) )
node_hash = SHA-256( 0x01 || left || right )        left and right are the raw 32-byte child hashes
```

1. Serialize each row (section 3) and compute its leaf hash.
2. Reject an empty set. There is no anchor of zero rows.
3. Sort the leaves ascending by leaf hash (lowercase hex comparison, which equals byte-wise comparison).
4. Reject the set if two leaves have the same hash. Two rows that differ only in key order are the same row.
5. Build levels bottom up. Pair nodes left to right; a pair becomes `node_hash(left, right)`. If a level has an odd
   number of nodes, the last one is **promoted unchanged** to the next level (never duplicated, never hashed alone).
6. The root is the single node left. A one-row tree's root is that row's leaf hash.

The `0x00` / `0x01` prefixes separate leaves from inner nodes, so an inner node can never be presented as a leaf.
Sorting makes the root independent of the order the rows are supplied in. Rejecting duplicates and promoting lone
nodes removes the duplicate-leaf ambiguity of trees that copy the last node.

The root does not hash the count in. The count is committed next to the root in the memo (section 5).

Informative: the operator also stores `leaves_hash = SHA-256( UTF-8( sorted leaf hashes as hex, joined by "\n" ) )` so
a data export can be checked cheaply. It is not on chain and not part of the anchor.

## 5. Count semantics

`count` is the number of distinct leaves in the tree.

- When verifying a full row set, the number of leaves rebuilt from the rows MUST equal `count`, and the rebuilt root
  MUST equal `root`. Adding, removing or changing any row changes the root; the reference verifier reports a root
  difference as `root_mismatch` before it compares counts (`count_mismatch`).
- When verifying one row with a proof, the proof MUST NOT have more than `ceil(log2(count))` steps (zero steps for
  `count = 1`).
- The count makes omission visible: the number of entries in a snapshot is fixed on chain. A player who cannot obtain a
  proof of their own row from a snapshot of `count` rows was left out, publicly.

The memo grammar allows up to 999999999. The reference operator caps a snapshot at 10000 leaves; that cap is an
operating limit, not part of the format, except for `battle`, whose kind rule (2.1, 2.2) makes 10000 the maximum count.

## 6. Proofs and offline verification

A proof is an ordered list of steps from the leaf up to the root:

```json
{ "leaf": "<canonical row text>", "proof": [ { "side": "L", "hash": "<64 lowercase hex>" }, ... ] }
```

`side` is the side the **sibling** is on. Levels where the node was promoted contribute no step. Fold:

```
cur = leaf_hash(leaf)
for step in proof:
    cur = step.side == "L" ? node_hash(step.hash, cur) : node_hash(cur, step.hash)
verified  <=>  cur == root
```

`leaf` is hashed exactly as given. It MUST already be canonical text; a verifier MUST NOT re-serialize it. A step whose
`side` is not `L` or `R`, or whose `hash` is not 64 lowercase hex characters, makes the proof invalid.

Offline verification of a memo text against data:

1. Parse the memo strictly (2.1). If the caller pinned a kind or id, they MUST match.
2. Either rebuild the tree from all rows (section 4) and compare root and count (section 5), or fold one leaf through
   its proof (above), check the proof length bound, and compare with the root.

The memo text used offline MUST be taken exactly as stored on chain. The verifier MUST NOT trim it.

## 7. Leaf schemas (v1)

Raw account ids and handles never appear in a leaf. They are replaced by pseudonyms:

```
u (user)    = hex SHA-256( UTF-8( "chartrunner:user:"   + account id ) )
h (handle)  = hex SHA-256( UTF-8( "chartrunner:handle:" + lowercase(handle) ) )      handles are case-insensitive
r (run)     = hex SHA-256( UTF-8( "chartrunner:run:"    + run id ) )
```

These are plain SHA-256 (no `0x00` prefix). Lowercasing is JavaScript `toLowerCase()`.

### 7.1 Board leaf (`freeplay`, `daily`)

```json
{"d":"2026-10-02","dist":20,"h":"<hex>","k":"daily","r":"<hex>","rank":1,"s":90,"u":"<hex>","v":1}
```

| key    | value |
| ------ | ----- |
| `v`    | `1` |
| `k`    | the kind, `"freeplay"` or `"daily"` |
| `d`    | the UTC date, equal to the memo `id` |
| `rank` | standard competition rank by score (ties share a rank: 1, 2, 2, 4) |
| `u`    | user pseudonym |
| `h`    | handle pseudonym |
| `s`    | score (integer) |
| `dist` | distance (integer) |
| `r`    | run pseudonym |

One leaf per player: their best run of that day (highest score; the earliest run wins a tie).

### 7.2 Cup leaf (`cup`)

```json
{"dq":false,"eq":"10500.123457","fh":"<hex>","h":"<hex>","id":"<cup id>","k":"cup","pct":"5.0012","rank":1,"tr":2,"u":"<hex>","v":1}
```

| key    | value |
| ------ | ----- |
| `v`    | `1` |
| `k`    | `"cup"` |
| `id`   | the cup id, equal to the memo `id` |
| `rank` | the standing's rank in the frozen results |
| `u`    | user pseudonym of the account |
| `h`    | handle pseudonym of the displayed name |
| `eq`   | final equity, the results document's fixed-decimal string, verbatim |
| `pct`  | return in percent, the results document's fixed-decimal string, verbatim |
| `tr`   | number of exits (integer) |
| `dq`   | the host's disqualification flag (boolean) |
| `fh`   | `fillsHash` of the standing: the hash of the player's validated fills, defined in 7.2.1 |

One leaf per standing, built from the frozen results document only (never from live data). `cupLeavesFromStandings`
reads exactly the fields `rank, userId, name, equity, pnlPct, trades, disqualified, fillsHash` from each standing and
ignores every other field.

#### 7.2.1 The fills hash `fh`

`fh` is the same function for a cup standing (7.2) and a battle standing (7.5):

```
fh = hex SHA-256( UTF-8( fills_text ) )        lowercase hex, plain SHA-256 (no 0x00 prefix)
fills_text = "[" + canonical text of fill 1 + "," + ... + "," + canonical text of fill n + "]"
```

The list holds one object per fill of the player, in the order the server accepted the fills (submission order),
followed by every liquidation the operator's final sweep applied when the results were frozen. Each object is
serialized with the canonical serialization of section 3 (keys sorted, no whitespace); the objects are joined by `,`
with no whitespace. A player with no fills has the list `[]`, so `fh` is
`4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945`.

Fill number `i` (counting from 1) has exactly these keys and no others (no client ids, no internal flags):

| key         | value |
| ----------- | ----- |
| `seq`       | `i` (integer): its position in the list, 1 to n with no gaps, not a stored id |
| `t`         | the time of the fill, integer epoch milliseconds |
| `symbol`    | the traded symbol (string) |
| `side`      | `"long"` or `"short"` |
| `kind`      | `"open"`, `"add"`, `"reduce"`, `"close"` or `"liquidation"` |
| `orderType` | cups: `"market"`, `"limit"`, `"stop"` or `"liquidation"`; battles: `"market"` or `"liquidation"` |
| `qty`       | quantity, a fixed-decimal string with exactly 10 decimals |
| `price`     | fill price, a fixed-decimal string with exactly 8 decimals |
| `fee`       | fee, a fixed-decimal string with exactly 8 decimals |
| `realized`  | realized profit or loss, a fixed-decimal string with exactly 8 decimals, or `null` |
| `net`       | the fill's net result as the server stored it, a fixed-decimal string with exactly 8 decimals, or `null` |
| `leverage`  | leverage (integer) |

A fixed-decimal string (section 3) here is the value written with exactly the stated number of decimals, rounded half
away from zero as ECMAScript `Number.prototype.toFixed` does on the stored number: a leading `-` only when negative,
no `+`, no exponent, no leading zeros. A value that rounds to zero is written without a sign (`"0.00000000"`, never
`"-0.00000000"`). The vectors include an empty list, a three-fill list and a negative-zero case
(`fillsHash` in `test-vectors/v1.json`); the reference is `fillsHash` / `fillsCanonical` in `leaves.ts`.

This is the hash the app has computed for every cup standing since the first cup anchor, over the stored fills plus the
final sweep's liquidations: writing it down clarifies 7.2 and changes no cup anchor, leaf or vector. `fh` lets a
published fill list be checked for consistency with a standing; it is not proof of fair execution (section 8).

### 7.3 Daily Run leaf (`dailyrun`)

```json
{"d":"2026-10-12","dist":41,"fin":true,"h":"<hex>","hc":true,"k":"dailyrun","r":"<hex>","rank":1,"s":120,"u":"<hex>","v":1}
```

The board leaf of 7.1 with two booleans added. Every key that 7.1 also has means exactly what it means there.

| key    | value | why it is in the leaf |
| ------ | ----- | --------------------- |
| `v`    | `1` | leaf schema version, as in every leaf |
| `k`    | `"dailyrun"` | binds the leaf to this board, so a Daily Race or old daily leaf of the same date never hashes the same |
| `d`    | the UTC date of the daily chart, equal to the memo `id` | binds the leaf to its day |
| `rank` | standard competition rank by score (ties share a rank: 1, 2, 2, 4) | the position the board shows |
| `u`    | user pseudonym | one leaf per account; lets a player find their own leaf without the raw id |
| `h`    | handle pseudonym (the handle the board shows, `guest-` + the first 4 characters of the account id for a player without one) | lets a player look up their leaf by handle, as on the other boards |
| `s`    | score (integer) | what the board ranks by |
| `dist` | distance (integer) | shown on the board, as in 7.1 |
| `hc`   | `true` when the run was played in HARDCORE (boolean) | HARDCORE runs share the board and are marked; the mark is part of the result |
| `fin`  | `true` when that run survived the 2:00 timer (boolean; the run's `finished`) | the board marks a survived run; it decides the Daily Run reward |
| `r`    | run pseudonym of the best run | ties the entry to one stored, server-replayed run |

One leaf per player: their best Daily Run of that date (highest score; the earliest run wins a tie, then the lowest run
id). Every Daily Run counts for the score, whether it survived or not; `fin` describes the run that is the best. All runs
of a board share one rules version (the version the modes run under); like 7.1, the leaf does not carry it.

### 7.4 Daily Race leaf (`dailyrace`)

```json
{"d":"2026-10-12","dist":60,"ft":5400,"h":"<hex>","hc":false,"k":"dailyrace","r":"<hex>","rank":1,"u":"<hex>","v":1}
```

| key    | value | why it is in the leaf |
| ------ | ----- | --------------------- |
| `v`    | `1` | leaf schema version |
| `k`    | `"dailyrace"` | binds the leaf to this board |
| `d`    | the UTC date of the daily chart, equal to the memo `id` | binds the leaf to its day |
| `rank` | standard competition rank by finish tick, lowest first (ties share a rank) | the position the board shows |
| `u`    | user pseudonym | as in 7.3 |
| `h`    | handle pseudonym (same fallback as 7.3) | as in 7.3 |
| `ft`   | finish tick (integer, 1 or more): the simulation tick (60 per second) at which the run crossed the line | what the board ranks by; the race time is `ft / 60` seconds. An integer, because the format has no floats |
| `dist` | distance (integer) | shown on the board, as in 7.1 |
| `hc`   | `true` when the run was played in HARDCORE (boolean) | as in 7.3 |
| `r`    | run pseudonym of the best run | as in 7.3 |

One leaf per player: their best ARRIVED race of that date (lowest finish tick; the earliest run wins a tie, then the
lowest run id). A race that timed out or died is stored but never ranked, so it has no leaf. There is no score key: a
race collects no coins, so its score carries no information, and every leaf on this board is an arrived race, so there
is no `fin` key either.

### 7.5 Battle leaf (`battle`)

```json
{"b":"<battle uuid>","eq":"10842.120000","fh":"<hex>","fin":false,"h":"<hex>","id":"2026-10-19T04","k":"battle","out":false,"pct":"8.4212","rank":1,"tr":8,"u":"<hex>","v":1}
```

The keys above are in canonical order (section 3); a battle leaf has exactly these thirteen keys.

| key    | value | why it is in the leaf |
| ------ | ----- | --------------------- |
| `v`    | `1` | leaf schema version |
| `k`    | `"battle"` | binds the leaf to this kind |
| `id`   | the battle window, equal to the memo `id` (2.2) | binds the leaf to its window |
| `b`    | the battle's id, a lowercase UUID (`8-4-4-4-12` lowercase hex digits with `-`) | one window holds many battles; binds the standing to its battle. The battle's join code is private and never appears in a leaf |
| `rank` | the standing's rank in the battle's frozen results (integer, 1 or more) | the position the battle's results show |
| `u`    | user pseudonym of the account (7, as in 7.2) | lets a player find their own leaf without the raw id |
| `h`    | handle pseudonym of the displayed name (7, as in 7.2) | lets a player look up a leaf by name |
| `eq`   | final equity: a decimal string with exactly 6 decimals, no sign, no leading zeros (`0.000000` or more) | the final balance the results show |
| `pct`  | return in percent: a decimal string with exactly 4 decimals, `-` when negative and no sign otherwise, no leading zeros, never `-0.0000` (written as in the cup vectors: `"-50.0000"`, `"1.0000"`) | the return the results show |
| `tr`   | number of exits (integer, 0 or more) | as `tr` in 7.2 |
| `out`  | `true` when the player was knocked out (Last Man Standing) (boolean) | knock-out decides a Last Man Standing battle |
| `fin`  | `true` when the player reached the target (Profit Race) (boolean) | reaching the target decides a Profit Race battle |
| `fh`   | `fillsHash` of the standing, 64 lowercase hex: the fills hash of 7.2.1, the same function as the cup leaf's `fh`: the player's fills in submission order followed by the final sweep's liquidations, battle order types `market` and `liquidation` only | commits the standing to its fills (section 8) |

One leaf per final standing of each battle whose results were frozen in the window, built from the battle's frozen
results only (never from live data). A player who played two battles in one window has two leaves; they differ in `b`.
Numbers are integers and money and percentages are strings, because the format has no floats (section 3). A writer
MUST NOT anchor a leaf outside this table (the reference `battleLeaf` refuses one, `battleLeafProblem` names the first
violation); a verifier rebuilding a root needs no such check, because any other leaf yields a different root.

### 7.6 Cup registration leaf (`cupreg`)

```json
{"bal":"10000.000000","bdg":false,"copy":false,"dur":900,"entry":"open","fin":null,"geo":"","id":"<cup id>","k":"cupreg","lev":20,"max":8,"mk":"BTCUSDT","mode":"paper","ph":null,"pk":"none","qual":null,"stage":"single","start":1798000000000,"terms":null,"v":1}
```

The keys above are in canonical order (section 3); a registration leaf has exactly these twenty keys. The anchor has
this one leaf, so its root is the leaf hash and its count is `1`.

| key     | value |
| ------- | ----- |
| `v`     | `1` |
| `k`     | `"cupreg"` |
| `id`    | the cup id, equal to the memo `id` and to the `id` of the cup's `cup` anchor |
| `mk`    | the market symbols in the cup's order, joined by `,` (a symbol contains no comma and no whitespace) |
| `bal`   | starting balance of every player, a non-negative decimal string with exactly 6 decimals, no sign and no leading zeros (`0.500000`, `10000.000000`) |
| `dur`   | planned length in seconds (integer) |
| `lev`   | maximum leverage (integer) |
| `max`   | maximum number of players (integer) |
| `start` | the start planned when the cup was registered, integer epoch milliseconds |
| `entry` | `"open"` or `"invite"` |
| `stage` | `"single"`, `"qualifier"` or `"final"` |
| `fin`   | places in the final for a qualifier (integer), else `null` |
| `mode`  | `"paper"` (simulated trades) or `"real"` |
| `copy`  | whether copy trading inside the cup is allowed (boolean) |
| `bdg`   | whether the winner gets a badge in the app (boolean) |
| `qual`  | the cup id of the qualifier a final's players came from, for `"final"`; else `null` |
| `terms` | hex SHA-256 of the UTF-8 text of the cup's terms, or `null` when it has none |
| `geo`   | the countries this cup refuses on top of the platform's own list: ISO 3166-1 alpha-2 codes, sorted, each once, joined by `,`; `""` for none |
| `pk`    | the declared prize: `"none"`, `"host"` (the host's own text) or `"sponsor"` |
| `ph`    | hash of the declared prize, `null` exactly when `pk` is `"none"` |

```
ph = hex SHA-256( UTF-8( "chartrunner:prize:" + prize text ) )
prize text = the host's text verbatim, never empty (no text is "none")            for "host"
prize text = canonical text (section 3) of {name, url, pays, category}, strings   for "sponsor"
```

**Validity.** A root that matches is not enough: a verifier MUST reject a `cupreg` anchor whose leaf breaks a rule in this
section, or whose `id` is not the memo's. Reference: `cupRegLeafProblem`.

**Timing.** A registration counts only if it was written before the start: the transaction's block time (unix seconds,
times 1000) MUST be less than `start`, and, when the cup's actual start is known (the results document's start), less
than that too. A verifier that cannot read the block time MUST report the timing as not checked, never as passed.
`start` may differ from the actual start, because a host may start a cup earlier or later than planned. The block time
is reported by the RPC node and is not signed; it is an estimate of the cluster's clock that can be off by some
seconds. Reference: `cupRegTimingProblem`.

**Left out.** The leaf does not carry the cup's name, whether it is listed publicly, whether guests may join, who hosts
it, or which players of the qualifier go to a final (its `cupfield` shows them). ChartRunner registers public cups only.

The declared prize is a declaration by the host or the sponsor. Its hash proves what was declared, not that anybody
holds or paid it.

### 7.7 Cup field leaf (`cupfield`)

```json
{"h":"<hex>","id":"<cup id>","k":"cupfield","u":"<hex>","v":1}
```

One leaf per player who held a place in the cup when it started, written once no place can be taken any more. Exactly these five keys: `v` is `1`, `k` the kind, `id` the cup id, `u` and `h` the pseudonyms of 7.2.

A verifier MUST reject a `cupfield` anchor when a leaf it holds breaks these rules. Reference: `cupFieldLeafProblem`.

**Timing.** A field counts only if it was written while the cup ran: the transaction's block time (unix seconds, times
1000) MUST be at or after the cup's start and less than its end, both from the results document. A field written later
could have been built to fit the results. A verifier that cannot read the block time, or does not know the start and
the end, MUST report the timing as not checked, never as passed. Reference: `cupFieldTimingProblem`.

Every player of the field has a standing in the frozen results, disqualified ones included. The one exception is an
account that was deleted, or combined with another one, while the cup ran: its field leaf then has no matching
standing. (Two accounts combined while the cup ran leave two different `u` under one `h`, which anyone can see.) A
difference is therefore a question to the operator, not proof of tampering. A holder of the full
standings can rebuild the field root from their `userId` and `name` (`cupFieldLeavesFromStandings`) and compare: a
player added or left out between the start and the results gives a different root. A verifier that holds only `cup`
leaves can do the same with their `u` and `h`.

### 7.8 Cup payment leaf (`cuppay`)

```json
{"amt":"500000000","h":"<hex>","id":"<cup id>","k":"cuppay","mint":"<address>","rank":1,"salt":"<hex>","sig":"<signature>","to":"<address>","u":"<hex>","v":1}
```

One leaf per prize that was paid. Exactly these eleven keys:

| key    | value |
| ------ | ----- |
| `v`    | `1` |
| `k`    | `"cuppay"` |
| `id`   | the cup id, equal to the memo `id` |
| `rank` | the player's rank in the frozen results (integer, 1 or more) |
| `u`, `h` | the pseudonyms of 7.2 |
| `mint` | the token's mint address, base58 |
| `amt`  | the amount in the token's smallest unit: a decimal string of digits, no sign, no leading zeros, `1` to `18446744073709551615` |
| `to`   | the wallet that received it, base58: the owner, not its token account |
| `sig`  | the paying transaction's signature, base58 |
| `salt` | 32 random bytes as 64 lowercase hex, new for every payment |

A transfer counts once: a verifier MUST reject an anchor when two leaves it holds have the same `sig`, `to` and `mint`,
or when a leaf breaks these rules. References: `cupPayLeafProblem`, `cupPayLeavesProblem`.

**The payment itself.** The root shows only what the operator wrote down. The money is in the paying transaction, on
the same cluster as the anchor. A verifier that says a prize was paid MUST have read it, and all of this must hold:

- the transaction is finalized and succeeded;
- the token accounts owned by `to` hold exactly `amt` more of `mint` after it than before (their sum over
  `postTokenBalances` minus their sum over `preTokenBalances`);
- its block time is not later than the anchor's and, when the cup's end is known, not earlier than that.

A verifier that cannot read the transaction MUST report the payment as not checked, never as paid. Reference:
`checkCupPayments`.

**Once.** By 2.5 only the first finalized `cuppay` anchor of a cup counts, so it is written once, after the last
payment. A cup without one says nothing about its prizes: they may be unpaid, or paid and not recorded.

**Privacy.** A leaf links a player's name to a wallet. Who publishes leaves of this kind MUST have the player's consent;
otherwise a leaf and its proof go only to the player and to whoever paid. The `salt` keeps the hash from giving the link away:
names, ranks and transfers are public, so without it anybody could hash every combination and compare with the root, or with a
sibling in a proof. The issuer MUST take it from a cryptographic random source and MUST NOT publish it apart from the leaf.

### 7.9 All leaf schemas

Because every leaf schema in this section includes its kind and id (`k` and `d`, or `k` and `id`), a leaf from one
snapshot does not hash the same as a leaf from another.

## 8. What an anchor proves, and what it does not

It proves:

- The rows you hold (all of them, or one row and its proof) are exactly the rows whose root was written in that
  transaction. Any edit, addition or removal changes the root.
- The transaction succeeded, carries exactly one anchor memo, and was signed as its kind requires: paid by the operator
  address you checked for an operator kind, signed by the wallet you checked for a user kind (section 2.4). Only then
  does it say anything about ChartRunner or that user.
- The snapshot existed no later than the transaction's slot, and the operator cannot later swap it for another
  without that swap being visible against the original transaction.

It does not prove:

- **That a prize exists.** A `cupreg` anchor commits to the declared prize (7.6), not to money held or paid.
- **Who paid a prize, or that every prize was paid.** A `cuppay` leaf (7.8) leads to a transfer that anyone can read. It
  does not show whose wallet the receiving address is, on whose behalf the money was sent, or that the list is complete.
- **That a cup ran under its registered rules.** The root of a `cupreg` anchor says nothing about the results. Compare
  its leaf with the rules in the results document yourself.
- **Fair play or fair fills.** The anchor proves the published standings were not changed after anchoring. It does not
  prove the game server's rules, prices, fills or scoring were correct beyond what the server checked before it
  anchored. A self-consistent but wrong snapshot anchors and verifies like a correct one.
- **The fills themselves.** `fh` commits each cup standing (7.2) and each battle standing (7.5) to a hash of its fills
  (7.2.1, final-sweep liquidations included), so a published fills list can be checked for consistency with the
  standing. That is a consistency check, not proof of fair execution.
- **The cup results document as a whole.** The app also publishes `results_hash`, the SHA-256 of a cup's canonical
  results text. That hash is not on chain. Fields of the results document that are not in the cup leaf (section 7.2)
  are not covered by the anchor. In particular, the `final` block of a final-stage cup (`qualifierId`, the
  `finalists` in seed order, `pickedByHost`) is covered by `results_hash` but **not** by the Merkle anchor, whose leaves
  are the standings only.
- **A battle's results as a whole.** A battle leaf covers only the fields in 7.5. Anything else about a battle (its
  join code, its players' settings, its rules or target) is not covered by the anchor, and the battle's join code is
  never published by it.
- **Completeness by itself.** The root does not stop the operator from leaving a player out before anchoring. The
  on-chain count makes the number of entries public, and an excluded player can show they have no proof (section 5).
  Proof mode (one row and its proof, section 6) binds `count` only as an upper bound on the proof's length: it shows
  that the row is in the committed set, not that the set you were shown is complete. Only a full row-set check compares
  the number of rows with `count`.
- **Who the operator is.** The verifier checks the fee payer against an address you supply. Take it from section 2.6
  or ChartRunner's published documentation, not from the same place as the data you are checking.
- **That this is the only anchor.** One transaction cannot show that no other operator memo exists for its (kind, id).
  Run the equivocation scan (2.5) when that matters.
- **Anything about a source you do not trust.** If the memo text, the signature or the RPC come from an untrusted
  source, so does the answer. Use your own RPC or an explorer you trust.
- **Privacy.** Pseudonyms hide raw ids, but a handle is public, so anyone can test whether a known handle matches `h`.
- **Late data.** A run submitted after its day was anchored is not in that day's snapshot. A battle is in the window
  its results were frozen in, never in the window it started in.

## 9. Versioning policy

- Everything in format v1 (memo grammar, canonical serialization, hashing, tree construction, proof shape, the
  pseudonym derivations and the leaf schemas of the produced kinds) is frozen forever once any anchor using it is on
  mainnet. Old anchors must stay verifiable with the same code.
- The kinds registry (2.2) only grows. A kind is never removed, renamed, or given a different signer model, id or leaf
  schema once it has an anchor on mainnet.
- A new kind is a deliberate, documented change: it is added to the registry with its signer model, its `id`, its count
  rule and its leaf schema, and vectors are appended to `test-vectors/v1.json` before the first anchor of that kind is
  written. Adding a kind does not change any existing anchor. The `reserved` and `planned` kinds already in the registry
  get their leaf schemas the same way, frozen with their first mainnet anchor.
- Any change to hashing, serialization or the memo grammar requires a new version prefix (`chartrunner:v2:`) with its
  own specification and vectors. Verifiers keep accepting `v1` unchanged.
- Existing entries in `test-vectors/v1.json` are never edited, only appended to. New kinds go at the end of its
  `kinds` list (and of `ANCHOR_KINDS`), whatever their signer model, so the existing entries keep their positions. The ChartRunner app checks the same
  file, pinned by its SHA-256 (see the repository README), so the public SDK and the app cannot drift apart silently.

### 9.1 Registry changes

| date       | change |
| ---------- | ------ |
| 2026-10-06 | first mainnet anchors; format v1 frozen with `freeplay`, `daily`, `cup` (active), `xp` (reserved), `map`, `strategy`, `bot`, `backtest` (planned) |
| 2026-10-13 | `dailyrun` and `dailyrace` added: operator kinds, id the UTC date, count the number of leaves, leaves 7.3 and 7.4. Vectors appended (`dailyRun`, `dailyRace`, two valid and three invalid memos). No existing vector, hash or kind changed |
| 2026-11-03 | `battle` added: operator kind, id the 4-hour UTC window `YYYY-MM-DDTHH` (`HH` in `00 04 08 12 16 20`, a real date), count the number of leaves, at most 10000, leaf 7.5 (the former 7.5 is now 7.6). Vectors appended (`battle`, three valid and eleven invalid memos). No existing vector, hash or kind changed; the longest valid memo stays 164 bytes |
| 2026-11-03 | the fills hash `fh` of cup and battle standings written down (7.2.1): SHA-256 of the canonical fill list in submission order plus the final sweep's liquidations. A clarification of what the app has computed since the first cup anchor; no existing anchor, leaf, schema or vector changed. Vectors appended (`fillsHash`: empty list, three fills, negative zero) |
| 2026-12-02 | operator key rotation made safe (2.6): each retired operator address gets a last slot, and a memo it pays for after that slot is not an operator anchor; 2.4 rule 6 and the 2.5 scan apply it. No hash, memo, leaf, kind or vector changed; anchors so far all lie within the current operator's term |
| 2026-12-02 | mainnet operator rotated (2.6): `68tW…mVhy` retired with last slot 476515136 (its last anchor is in slot 473562668), `HXsZ…2FdL` current. Verify with `--signer 68tWAPfHGkfVzNK1D7PxzVrBrDbtiyqmW2wddwqEmVhy@476515136 --signer HXsZqAU3YDNpdBaQ8vcvzENaMSB3iCMGjeaBr9ny2FdL`. No anchor, hash or vector changed |
| 2026-12-22 | `cupreg` and `cupfield` added: operator kinds, id the cup id, leaves 7.6 (one leaf, count 1) and 7.7 (the former 7.6 is now 7.8). Vectors appended (`cupReg`, `cupRegTiming`, `cupField`, `cupFieldTiming`, two valid and three invalid memos). No existing vector, hash or kind changed; the longest valid memo stays 164 bytes. No anchor of either kind has been posted yet |
| 2026-12-22 | `cuppay` added: operator kind, id the cup id, count the number of payments, leaf 7.8 (the former 7.8 is now 7.9). Vectors appended (`cupPay`, one valid and two invalid memos). No existing vector, hash or kind changed; the longest valid memo stays 164 bytes. No anchor of this kind has been posted yet |

## 10. Legacy: the `cr1:` memo format

`cr1:` is the memo format of the earlier ChartRunner app. It is **frozen, legacy and read-only**: existing `cr1:` memos
stay readable, nothing new is written in it, and it gets no new kinds. New anchors, including maps, use
`chartrunner:v1` (the `map` user kind in 2.2).

```
cr1:<kind>:<name>:<hash-hex>
```

| field      | rule (as the legacy reader has always parsed it) |
| ---------- | ------------------------------------------------ |
| prefix     | the literal `cr1` |
| `kind`     | `map`, the only legacy kind |
| `name`     | free text chosen by the user: not empty, at most 64 bytes of UTF-8, no `:` |
| `hash-hex` | the content hash, exactly 64 lowercase hex characters (32 bytes), no `0x` |

The text is split on `:` and MUST have exactly four fields; nothing is trimmed. The legacy writer was stricter than this
reader (it also refused leading or trailing spaces and control characters in `name`), but the reader rule above is what
decides whether an existing memo is a legacy anchor. `parseLegacyCr1` in `packages/verify/src/legacy.ts` implements it.

How it differs from `chartrunner:v1`:

| | `cr1:map:...` (legacy) | `chartrunner:v1:...` |
| --- | --- | --- |
| signed by | the user's wallet (it must be among the signers) | operator kinds: the operator as fee payer; user kinds: the user's wallet |
| name / id | free-text name | `id` grammar only, never free text |
| commits to | one content hash | a Merkle root plus its leaf count |
| status | frozen, read-only, no new kinds | current |

Legacy memos were written with the SPL Memo program in 2.3; the legacy reader also accepted instructions of the older
Memo v1 program. A display name taken from a `cr1:` memo is user-chosen text and MUST be shown as untrusted. A `cr1:`
memo is never a `chartrunner:v1` anchor: `parseMemo` rejects it, and `verifyAgainstMemo` reports `memo_malformed`.

## Appendix A. Reference implementation map

| concern | `packages/verify/src` |
| ------- | --------------------- |
| canonical JSON, leaf/node hashing, tree, proofs, memo grammar | `merkle.ts` |
| pseudonyms, board, Daily Run, Daily Race, cup and battle leaf schemas, ranking | `leaves.ts` |
| cup registration and field leaves, their timing (7.6, 7.7) | `cup.ts` |
| offline verification and failure reasons | `verify.ts` |
| reading an anchor transaction over JSON-RPC, the rules in 2.4 | `rpc.ts` |
| wire-transaction decoding and local Ed25519 signature check (2.4 rule 10) | `sigcheck.ts` |
| command-line verifier and exit codes | `cli.ts` |
| kinds registry, signer models, id grammar, per-kind memo rules (battle window) | `kinds.ts` |
| equivocation scan (2.5) | `equivocation.ts` |
| operator addresses and their terms (2.6) | `operators.ts` |
| legacy `cr1:` parser (section 10) | `legacy.ts` |
