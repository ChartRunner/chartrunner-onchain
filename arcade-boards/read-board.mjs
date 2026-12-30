// Reads one daily minigame board from the chain and prints it.
//
//   node arcade-boards/read-board.mjs run 20261217
//
// Solana devnet first. While a board is delegated, its live data is on the MagicBlock Ephemeral Rollup, so it is read there.
// Exit codes: 0 board printed, 1 there is no such board, 2 usage error or the chain could not be read.
import { APPS, boardAddress, decodeBoard, DELEGATION_PROGRAM, PROGRAM } from "./board.mjs";

const SOLANA = "https://api.devnet.solana.com";
const ROLLUP = "https://devnet.magicblock.app";

const [name, dayText] = process.argv.slice(2);
if (!Object.hasOwn(APPS, name ?? "") || !/^\d{8}$/.test(dayText ?? "")) {
  console.error(`Usage: node arcade-boards/read-board.mjs <${Object.keys(APPS).join("|")}> <YYYYMMDD>`);
  process.exit(2);
}

async function account(url, address) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [address, { encoding: "base64" }] }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body.error || !body.result) throw new Error(body.error?.message ?? "no result");
  const v = body.result.value;
  return v && { owner: v.owner, data: Buffer.from(v.data[0], "base64") };
}

const day = Number(dayText);
const address = boardAddress(APPS[name], day);
try {
  let from = "Solana devnet";
  let found = await account(SOLANA, address);
  if (!found) {
    console.error(`No board for ${name} on ${day} (${address})`);
    process.exit(1);
  }
  if (found.owner === DELEGATION_PROGRAM) {
    from = "MagicBlock Ephemeral Rollup (board still delegated)";
    found = await account(ROLLUP, address);
    if (!found) throw new Error("the board is delegated, but the rollup did not return it");
  }
  if (found.owner !== PROGRAM) throw new Error(`unexpected owner ${found.owner}`);
  const board = decodeBoard(found.data);
  if (board.app !== APPS[name] || board.day !== day) throw new Error("the account holds a different board");
  console.log(`${name} ${day}  ${address}`);
  console.log(`read from ${from}, ${board.closed ? "closed" : "open"}, last write ${new Date(board.updatedAt * 1000).toISOString()}`);
  board.entries.forEach((e, i) => console.log(`${String(i + 1).padStart(2)}. ${e.value}  player ${e.player}`));
  if (board.entries.length === 0) console.log("(no entries)");
} catch (e) {
  console.error(`Could not read the board: ${e.message}`);
  process.exit(2);
}
