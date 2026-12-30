# Arcade boards: ChartRunner's daily minigame scoreboards on Solana devnet

This folder is separate from the anchor format and the verifier. Nothing here is a `chartrunner:v1` anchor and nothing here
changes [SPEC.md](../SPEC.md). It describes how to read the daily boards of ChartRunner's minigames
(<https://app.chartrunner.xyz/minigames>) straight from the chain, without asking ChartRunner.

**Devnet only, Chart Pts only.** Chart Pts are game points with no money value: earned in the app, never bought, never paid
out. The program behind the boards moves no money. Its source code is not public; this page covers what it writes.

## Read a board

Node 24, no install, no key:

```sh
node arcade-boards/read-board.mjs run 20261217
```

```
run 20261217  CAaF2YRZYUrBUGHcAXXbJsKJ8CFmW9XMUmWFeAGQNJhe
read from Solana devnet, closed, last write 2026-12-18T01:15:44.000Z
 1. 0  player 05934a25134e9df6dff8b71861a0a6712ad070ead671f1e76965dce70f471e8c
```

The first argument is the game, the second the UTC day. A day on which nobody finished a counted round has no board; the
script then says so and exits with `1`. If the chain cannot be read it exits with `2` and prints no rows.

## How a board comes about

1. ChartRunner's server opens one board per game and UTC day on Solana devnet and delegates it to a
   [MagicBlock](https://docs.magicblock.gg) Ephemeral Rollup.
2. While the day runs, the server writes results to the board on the rollup. Only its scorer key may write.
3. After the day the board is closed: its final state goes back to Solana devnet, where it stays readable.

One full life of a board (Daily Run, 17 December 2026):
[open on Solana](https://explorer.solana.com/tx/5u44RR1intwzZRt96mPAvQXyjgFkumr3HRTMuJ16W75hm9mQs684dB6EPdikW66dciv5w91hNZY5rJhUbYHmA5Vu?cluster=devnet),
[delegate to the rollup](https://explorer.solana.com/tx/F3qT5nRY28hd3cdhg2iDTD9cqgCDdKnwDb5Cqo4jWkvQN4LCUCis8w3yBZuCEGJtRRdRkvoYLk9wWcHi6gM5Lnh?cluster=devnet),
[close on the rollup](https://explorer.solana.com/tx/5qcRVCnGX7QU92H4ezFBdtz6sfuEbCZKNT9ose6tYZYHF9pMRWz54tJwXq4gxWBoRXye8NUbAbTLnXjppcDvFVuC?cluster=custom&customUrl=https%3A%2F%2Fdevnet.magicblock.app),
[board back on Solana](https://explorer.solana.com/address/CAaF2YRZYUrBUGHcAXXbJsKJ8CFmW9XMUmWFeAGQNJhe?cluster=devnet).
The rollup keeps its transactions only for a limited time, so that link may stop working; the board on Solana remains.

## What the values mean

| App id | Game | Value on the board |
|---|---|---|
| 0 | Daily Run | score of a run that the server replayed; higher is better |
| 1 | Daily Race | finish tick (60 per second) of a run that the server replayed; lower is better |
| 2 | Arcade Duel | Chart Pts the server booked for a win that day |
| 3 | Chart Rider | as above |
| 4 | Vault Heist | as above |
| 5 | Pack Battles | as above |
| 6 | Draft Night | as above |
| 7 | Tilt Run | as above |

For ids 2 to 7 the rounds run on the player's device. Those rows are recorded wins, not recomputed results.

## Accounts

| Account | Address |
|---|---|
| Program | [`hfWG7Ci2XjF9ywAZKdv2HqnwYsMV3xDxxoeeTUqZCVP`](https://explorer.solana.com/address/hfWG7Ci2XjF9ywAZKdv2HqnwYsMV3xDxxoeeTUqZCVP?cluster=devnet) |
| Config (holds the scorer's address) | [`7TYHcziXucfEt1X2gfRzDHWBomsG6TGNXBdhZ1UnWLcP`](https://explorer.solana.com/address/7TYHcziXucfEt1X2gfRzDHWBomsG6TGNXBdhZ1UnWLcP?cluster=devnet) |
| Scorer (the only key that may write) | [`76ecKf5hFRbGDHnzV9pyoS1pEh2MkyRBf6mgcQ847vum`](https://explorer.solana.com/address/76ecKf5hFRbGDHnzV9pyoS1pEh2MkyRBf6mgcQ847vum?cluster=devnet) |
| Board of a day | program address of the seeds `"board"`, app id (u8), day as `YYYYMMDD` (u32) |
| Seed of a day | program address of the seeds `"day_seed"`, day as `YYYYMMDD` (u32) |

The boards below are all that existed on Solana devnet on 30 December 2026, read with `getProgramAccounts`. All are closed.

| Day | Game | Board |
|---|---|---|
| 2026-12-15 | Daily Race | [`6H7k348s…3GYLD`](https://explorer.solana.com/address/6H7k348sgAEcgdKK45jSRVXe8LbqEoRs1LtPtSJ3GYLD?cluster=devnet) |
| 2026-12-16 | Pack Battles | [`CA7jAQeD…CU7Ec`](https://explorer.solana.com/address/CA7jAQeD8GCsboe1AV4Ytjp3MUmQnb4W9WqVSX3CU7Ec?cluster=devnet) |
| 2026-12-17 | Daily Run | [`CAaF2YRZ…QNJhe`](https://explorer.solana.com/address/CAaF2YRZYUrBUGHcAXXbJsKJ8CFmW9XMUmWFeAGQNJhe?cluster=devnet) |
| 2026-12-17 | Pack Battles | [`FN3zaFgM…i4gCT`](https://explorer.solana.com/address/FN3zaFgMDTXQ827Ad7xLMEsKKYNaEEfMeop9Uxgi4gCT?cluster=devnet) |
| 2026-12-17 | Tilt Run | [`HgGqyXSH…iUbDt`](https://explorer.solana.com/address/HgGqyXSHUDqgtzsrfEB5gs7Go6HzULMCsR9RZtCiUbDt?cluster=devnet) |
| 2026-12-19 | Tilt Run | [`CpzKVh9L…QVLPg`](https://explorer.solana.com/address/CpzKVh9LGuW2sVg18geMnNh2rgbYaJyziMR2XKfQVLPg?cluster=devnet) |
| 2026-12-21 | Daily Run | [`jjBi2AoC…EwF8`](https://explorer.solana.com/address/jjBi2AoCqpaDUUqtrzCZwhaDwzmHVkd9FHAoZHnEwF8?cluster=devnet) |
| 2026-12-21 | Tilt Run | [`Hisdc98w…zZF9Y`](https://explorer.solana.com/address/Hisdc98wmagc3mkcchA1vTZCtmRTUbgRNVzDscKzZF9Y?cluster=devnet) |
| 2026-12-22 | Daily Run | [`GEqu5Tdi…R8A7T`](https://explorer.solana.com/address/GEqu5TdiGsHXPZWNprSTHaEEd2bGKeQGByxNcBuR8A7T?cluster=devnet) |
| 2026-12-22 | Pack Battles | [`GAPizENv…zUAhq`](https://explorer.solana.com/address/GAPizENvMd6njUZrZs1o5BHQceVUSKwYhCGTigDzUAhq?cluster=devnet) |

## Layout of a board account

860 bytes, little endian:

| Offset | Type | Field |
|---|---|---|
| 0 | 8 bytes | `sha256("account:DayBoard")[0..8]` |
| 8 | u8 | app id |
| 9 | u32 | day, `YYYYMMDD` (UTC) |
| 13 | bool | lower value wins |
| 14 | bool | closed |
| 15 | u32 | number of results written, including ones that did not change the board |
| 19 | i64 | time of the last write, unix seconds |
| 27 | u64 | slot of the last write |
| 35 | u32 | number of rows, at most 20 |
| 39 | 41 bytes each | rows, best first: player hash (32 bytes), value (u64), flags (u8, `1` = hardcore) |

After the rows comes one byte, the bump of the address; the rest is unused. A player has one row per board, their best value.
The player hash is `sha256("chartrunner-arcade:player:" + app user id)`. No wallet is needed to play, and no user id is public.

A seed account (61 bytes) holds, after its 8-byte discriminator `sha256("account:DaySeed")[0..8]`: day (u32), 32 random bytes
from MagicBlock's VRF, request time (i64), fill time (i64, `0` until the answer has arrived) and the bump.

[`board.mjs`](board.mjs) implements this page in plain Node. [`board-vector.json`](board-vector.json) holds an account that the
program itself wrote in a local Solana VM; `pnpm test` checks the decoder against it.

## What a board does not prove

- That a round was played fairly. The server decides what it writes; the chain shows what was written, by which key and when.
- That a result is missing for a reason. A result the server never sent does not show up here.
- Anything with lasting weight: devnet is a test network and can be reset.
