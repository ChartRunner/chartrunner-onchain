// ChartRunner's daily minigame boards on Solana devnet, as bytes: account addresses, layout, player hash.
// Plain Node, no dependencies, no keys. The layout is described in README.md next to this file.
import { createHash } from "node:crypto";

export const PROGRAM = "hfWG7Ci2XjF9ywAZKdv2HqnwYsMV3xDxxoeeTUqZCVP";
/** Owner of a board on Solana while the board is delegated to the MagicBlock Ephemeral Rollup. */
export const DELEGATION_PROGRAM = "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh";
export const APPS = { run: 0, race: 1, duel: 2, rider: 3, heist: 4, packs: 5, draft: 6, tilt: 7 };
export const BOARD_SIZE = 20;

const sha256 = (...parts) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Encode(bytes) {
  let n = BigInt("0x" + (Buffer.from(bytes).toString("hex") || "0"));
  let out = "";
  for (; n > 0n; n /= 58n) out = ALPHABET[Number(n % 58n)] + out;
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}
export function base58Decode(text) {
  let n = 0n;
  for (const c of text) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error("not base58");
    n = n * 58n + BigInt(i);
  }
  const hex = n.toString(16);
  const body = n === 0n ? Buffer.alloc(0) : Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex");
  return Buffer.concat([Buffer.alloc(/^1*/.exec(text)[0].length), body]);
}

// A program address must NOT be a point on Ed25519. y is on the curve when (y² - 1) / (d·y² + 1) is a square mod p.
const P = 2n ** 255n - 19n;
const mod = (a) => ((a % P) + P) % P;
const pow = (base, exp) => {
  let r = 1n;
  for (let b = mod(base), e = exp; e > 0n; e >>= 1n, b = mod(b * b)) if (e & 1n) r = mod(r * b);
  return r;
};
const D = mod(-121665n * pow(121666n, P - 2n));
function onCurve(bytes) {
  const y = mod(BigInt("0x" + Buffer.from(bytes).reverse().toString("hex")) & (2n ** 255n - 1n));
  const x2 = mod((y * y - 1n) * pow(D * y * y + 1n, P - 2n));
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}

function programAddress(seeds) {
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(...seeds, Uint8Array.of(bump), base58Decode(PROGRAM), "ProgramDerivedAddress");
    if (!onCurve(h)) return base58Encode(h);
  }
  throw new Error("no program address");
}

const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};

/** Address of a day's board: seeds "board", app id (u8), day as YYYYMMDD (u32, little endian). */
export const boardAddress = (app, day) => programAddress([Buffer.from("board"), Uint8Array.of(app), u32(day)]);
/** Address of the seed of a day: seeds "day_seed", day as YYYYMMDD (u32, little endian). */
export const daySeedAddress = (day) => programAddress([Buffer.from("day_seed"), u32(day)]);
/** A player on a board. The app user id is not public; a player who knows their own id can find their row. */
export const playerHash = (userId) => sha256(`chartrunner-arcade:player:${userId}`).toString("hex");

/** Decodes a DayBoard account. Throws on anything else. */
export function decodeBoard(data) {
  const b = Buffer.from(data);
  if (b.length < 39 || !b.subarray(0, 8).equals(sha256("account:DayBoard").subarray(0, 8))) throw new Error("not a DayBoard account");
  const count = b.readUInt32LE(35);
  if (count > BOARD_SIZE || 39 + count * 41 > b.length) throw new Error("board entries out of range");
  return {
    app: b[8],
    day: b.readUInt32LE(9),
    lowerWins: b[13] === 1,
    closed: b[14] === 1,
    submissions: b.readUInt32LE(15),
    updatedAt: Number(b.readBigInt64LE(19)),
    updatedSlot: b.readBigUInt64LE(27),
    entries: Array.from({ length: count }, (_, i) => {
      const at = 39 + i * 41;
      return { player: b.subarray(at, at + 32).toString("hex"), value: b.readBigUInt64LE(at + 32), flags: b[at + 40] };
    }),
  };
}
