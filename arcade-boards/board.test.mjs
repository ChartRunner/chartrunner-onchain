import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { base58Decode, base58Encode, boardAddress, daySeedAddress, decodeBoard, playerHash, PROGRAM } from "./board.mjs";

// Written by a run of the program itself in a local Solana VM.
const vector = JSON.parse(readFileSync(new URL("./board-vector.json", import.meta.url), "utf8"));

test("addresses match the program and the accounts on devnet", () => {
  assert.equal(vector.program, PROGRAM);
  assert.equal(base58Encode(base58Decode(PROGRAM)), PROGRAM);
  assert.equal(boardAddress(vector.app, vector.day), vector.board);
  assert.equal(boardAddress(0, 20261217), "CAaF2YRZYUrBUGHcAXXbJsKJ8CFmW9XMUmWFeAGQNJhe");
  assert.equal(daySeedAddress(20261223), "3vg5Ef2mnA3VC4EsymxhD9WqCMmWp72bcL2FdaEFA4fi");
});

test("decodes the account the program wrote", () => {
  const b = decodeBoard(Buffer.from(vector.account, "hex"));
  assert.deepEqual([b.app, b.day, b.lowerWins, b.closed, b.submissions], [1, 20261216, true, false, 5]);
  assert.deepEqual(b.entries.map((e) => [e.player, e.value]), [
    [playerHash("user-a"), 4700n],
    [playerHash("user-b"), 4800n],
    [playerHash("user-c"), 6000n],
  ]);
});

test("refuses anything that is not a board", () => {
  const bytes = Buffer.from(vector.account, "hex");
  assert.throws(() => decodeBoard(bytes.subarray(0, 30)), /not a DayBoard/);
  assert.throws(() => decodeBoard(Buffer.concat([Buffer.from([0]), bytes.subarray(1)])), /not a DayBoard/);
  const tooMany = Buffer.from(bytes);
  tooMany.writeUInt32LE(21, 35);
  assert.throws(() => decodeBoard(tooMany), /out of range/);
});
