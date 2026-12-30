# Trading proofs: real trades through ChartRunner on Solana mainnet

This folder is separate from the anchor format and the verifier. Nothing here is a `chartrunner:v1` anchor, nothing
here is checked by `@chartrunner/verify`, and nothing here changes [SPEC.md](../SPEC.md). The anchors prove that
published results were not edited after the fact; they do not prove that trades were fair or well executed (see
[What this does not prove](../README.md#what-this-does-not-prove)). This page is a different kind of evidence: a list of
real mainnet transactions that went through ChartRunner's two real-money paths, so that anyone can open them on an
explorer.

Both paths work the same way: ChartRunner prepares and inspects the transaction, the trader's own browser wallet signs
it, and ChartRunner checks the transaction again afterwards. Phantom and Solflare edit transactions when they sign
(they add Lighthouse instructions, change the priority fee and rebuild address lookup tables); ChartRunner compares the
signed or landed transaction on resolved accounts and accepts those edits as equivalent, and nothing else. ChartRunner
never holds keys and never signs for the trader.

All trades below were made on ChartRunner's hosted preview with small amounts and the team's own test wallets. Real
money is off for the public in production until the legal review and a jurisdiction policy are in place.

## Jupiter spot swaps

Built from Jupiter `/swap/v2/build`, inspected before signing, signed and sent by the wallet, then compared on chain
(`loaded_status = match` for every row). 50 bps integrator fee collected through ChartRunner's Jupiter referral account
on every row. All finalized with no error (checked Dec 8, 2026; read from the swap intent records, not from screenshots):

| UTC | Step | Signature |
|---|---|---|
| Dec 8 18:07 | **Phantom**: swap 0.008 SOL → 0.48073 USDC. Phantom added 2 Lighthouse instructions and rebuilt the lookups (8 → 10 instructions); accepted as equivalent | [`2t6jptWx…afRSHZ`](https://explorer.solana.com/tx/2t6jptWxGWXwMJmneH9r4ojw2D6jPc5ErSRvm7tmxwVvFQ2SdV5fHNurJjguPQK2DMh7o68N3eZ7No7akPafRSHZ) |
| Dec 8 18:40 | **Solflare**: swap 1 USDC → 0.016333 SOL. Solflare added 2 Lighthouse instructions, raised the priority fee and rebuilt the lookups (5 → 7 instructions); accepted as equivalent | [`5V4GZVqB…6GQqdz`](https://explorer.solana.com/tx/5V4GZVqBnMPkKsRHTBQMzWcC5uENQqrV4bTNniZJTdEVhgvv1ys3jpbJ7VUBE1J92pSc1Tb3VF5CDab1tY6GQqdz) |
| Dec 8 18:41 | Solflare: swap 1 USDC → 0.00069177 ETH (Wormhole). 3 Lighthouse instructions added (4 → 7); accepted | [`3A1q34bT…1sfegn`](https://explorer.solana.com/tx/3A1q34bT8Mk9PyBW8ubxz1tvr8dtGKe3576hHDLn7GeDi7mwX8dGjM9dZCpvpfr3v2ryqTW5MS33hAndg61sfegn) |
| Dec 8 18:41 | Solflare: swap 0.00069177 ETH → 0.989116 USDC. Only the priority fee changed (4 → 4); accepted | [`6XarGcJV…8PvKKj`](https://explorer.solana.com/tx/6XarGcJVoqAvavaBKDp6f6DWeCLUuHuvRMwRigigP8pCSefTfeBKRKSGJdUBGVjeaCgTBeq8sd68C8kfi8PvKKj) |
| Dec 8 18:42 | Solflare: swap 1 USDC → 0.016300 SOL. 2 Lighthouse instructions added, lookups rebuilt (5 → 7); accepted | [`5Ngu2mrs…fSZcgt`](https://explorer.solana.com/tx/5Ngu2mrs6VG7khP4R75F4RfLKDgatzbnvq2wg2T8tC5vLkiFD4Aps1PbvWLks7C8xh4YF8nqmvUNV8U1cifSZcgt) |
| Dec 8 18:49 | Solflare: swap 0.1 USDC → 52,488.08 BONK (memecoin from the radar); accepted as equivalent | [`BEHYBMZx…igbtHN`](https://explorer.solana.com/tx/BEHYBMZxTA8821tuwUEQyoNrr9ZxEAd7Z6pV1cumaTQdAMBwbQJ3NvgeK6jFvERgKDPck8U1k7264DutWigbtHN) |
| Dec 8 18:51 | Solflare: swap 0.1 SOL → 146.4666 PYTH; accepted as equivalent | [`5gALJ7F5…FeYyVh`](https://explorer.solana.com/tx/5gALJ7F52h7TYeijLfF8TJoM5BkwszUhcATGTpaEzpBDSr21nbbiFUE13hRe3crstCqSQQN6J4UycHMjrSFeYyVh) |
| Dec 8 18:52 | Solflare: swap 52,488.08 BONK → 0.001632 SOL; accepted as equivalent | [`21tTDCff…ng1Cjg`](https://explorer.solana.com/tx/21tTDCff22HmXgaGLALXSzUuiuw2GNvKprqJp1farDgypXi6D4KF2ngg31M7B5R8wEXVt493oBHshTRgnLng1Cjg) |
| Dec 8 18:52 | Solflare: swap 146.4666 PYTH → 0.098980 SOL; accepted as equivalent | [`27UFE383…NjAF4z`](https://explorer.solana.com/tx/27UFE3832FivuHYwFo7GTiEfNsnDhekcKD1KWZyAmfGRWmYcjjeBwfzEmUpELp2PCyXfZYJZi9ui7oQvDVNjAF4z) |

Every landed swap is logged on our server with what the wallet changed, e.g.
`swap landed: intent c35962ea… equivalent at finalized (added: lighthouse(d6,a1,signer,rw),lighthouse(d10,a1,nosigner,rw);
budget same; blockhash same; lookups rebuilt; instructions 8 -> 10)`.

How to check one yourself:

1. Open the explorer link. The transaction is finalized and successful.
2. The instructions show a Jupiter route and, for Phantom and Solflare rows, Lighthouse instructions
   (program `L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95`) that the wallet added.
3. The integrator fee goes to a referral token account owned by the Jupiter Referral program
   (`REFER4ZgmyYx9c6He5XfaTMiGfdLwRnkV4RPp9t9iF3`), referral account `D2BrFmDrFuzb9bQUaQkS9CBMqNdyFe8wX3BHA3KHzKvA`.

Not yet shown here: a Backpack swap (Backpack does not edit transactions), and a route that needed the smaller
`maxAccounts` retry.

## Phoenix perps

This page is the main record of these trades. Perps use leverage and can be liquidated. All prepared, inspected and sent by
ChartRunner, signed by the trader's wallet; all finalized with no error (checked Dec 8, 2026):

| UTC | Step | Signature |
|---|---|---|
| Dec 4 18:25 | **Backpack**: register a never-invited wallet (Phoenix onboarder co-signs) | [`3PpStaAh…H3Sryd`](https://explorer.solana.com/tx/3PpStaAhXTHaSAhX72HC4qeb8uctVa7kzke5G9B43HfnrBNEgHSjZxviueqYKZyxqW4dreXMBs438VZ6nGH3Sryd) |
| Dec 4 18:37 | Backpack: deposit 1 USDC | [`5LpicNS8…7me9sD`](https://explorer.solana.com/tx/5LpicNS8xb6zaqEvK9dAfEish4qeZZDrbZEZ3zSsA5YuwJby99HoVM77DokZnKtviAtCzpbaotmUKtbEsi7me9sD) |
| Dec 4 20:32 | Backpack: market short | [`WtHYa58F…foke7g`](https://explorer.solana.com/tx/WtHYa58FLFaBYZYjWX87KMVGQdw1qASkJepqZwEeWPtDzpTMiSMKHtRCHiveW4Pwe3puz3mtykEM7vaM1foke7g) |
| Dec 4 20:40 | Backpack: close | [`4ff31sji…VxzEFq`](https://explorer.solana.com/tx/4ff31sjiEwxQYCKdxgySsKg2TTWrrEHG5Ewj1AZRWkd7jgRNV6kboY6Wv6ceLxQMGdpDyPS3fdxKwSgKsdVxzEFq) |
| Dec 5 22:33 | Backpack: market long 0.02 SOL, fill @ 56.87, in the room feed ~14 s later | [`PmZA7nhG…uVS66C`](https://explorer.solana.com/tx/PmZA7nhGnAJpiSmVTfeoahHsFa1GX2em5Y7G7LbPS2a8NoLyaxArSUrsDM5WnYHNsPkEBX6f1LW4r1pePuVS66C) |
| Dec 5 22:36 | Backpack: close @ 56.60 | [`4M1LCJHM…yL3FAC`](https://explorer.solana.com/tx/4M1LCJHMuQ61bwvDXQ1CBFaSVwdZSPdEvRbsvjfsH4xYehK16CuoMmgcKRJrPpH9RT5aBS1bzeZuB5dRAqyL3FAC) |
| Dec 6 19:41 | **Phantom**: register a new wallet. Phantom added 5 Lighthouse instructions and its own compute budget (2 → 9 instructions); accepted as equivalent, Phoenix onboarder still co-signed | [`28TpVcQR…d1c8zd`](https://explorer.solana.com/tx/28TpVcQR8iRXzUHnPjQWw5PArMy8117DN2h3qkBBpG9a8fG3tF7zLWoqeCRsRKh9TcQnCksqJdn5apVhcod1c8zd) |
| Dec 6 19:41 | Phantom: deposit | [`39XPCdXE…WU6Kmt`](https://explorer.solana.com/tx/39XPCdXEQBCv1eXuwTQwgLe4W1pNzyJXGqX5AU4LUNDK3mmaUapDLTyeftNT73LNXfLf96AEx6jvQ6firzWU6Kmt) |
| Dec 6 19:42 | Phantom: market long | [`dmUrVnQj…b9mxZr`](https://explorer.solana.com/tx/dmUrVnQj2onfoxUMfVMxPBXAkC48G9tKPK7152FQd8c1PRf66ED2ZytdjVYGMdR74tKP4PQD9834JMFEkb9mxZr) |
| Dec 6 19:43 | Phantom: close | [`c1yCtD8B…xMyMtB`](https://explorer.solana.com/tx/c1yCtD8B1bxYdt4rfxboJou1Nb4wxz4U51aBAAQwynFj5vqFKqJxtu5PUHwsjuew4shaEhoo1E76VDujJxMyMtB) |
| Dec 6 20:29 | **Solflare**: market long (Lighthouse added, budget raised, lookups rebuilt; accepted) | [`5NkWuhQ8…tofCsu`](https://explorer.solana.com/tx/5NkWuhQ8N5svvvhRMFddk5Hx78NXDvLs3pA1DRjmwiPD4ScoD2wyULMjFJAeUKFWK2EJfm35o8Krq5pcDStofCsu) |
| Dec 6 20:29 | Solflare: close | [`4C1v2Jts…ELQAbk`](https://explorer.solana.com/tx/4C1v2JtsJzfBZ2ZgHvffRwGtLbCN51N1xYy9DTC24oFgEiUfDobEkpvhJR3H5A5t5UFoePv6zargQsuLzsELQAbk) |
| Dec 6 20:30 | Solflare: deposit | [`5sHHt8WH…UGvQGJ`](https://explorer.solana.com/tx/5sHHt8WHJbna6So4PftgzYWnPwvdTrWmvmxKFRxDwQH2W6RmrcezUN2zjVGVUui6FrkFqqdfb6xHSPrk6LUGvQGJ) |
| Dec 6 20:30 | Solflare: withdraw | [`4y3Zv6j9…4aKkzP`](https://explorer.solana.com/tx/4y3Zv6j9pwQ6xKBxWC1qMUACSt52f8ZuJK6kBVRF7QPdD8CysDDCaSzvcT8s3WFddd8E27xocm8JmDH4c84aKkzP) |
| Dec 8 11:24 | **Solflare**: deposit (recorded for the technical video) | [`5y1M3gMJ…Br8DsV`](https://explorer.solana.com/tx/5y1M3gMJQYLx7TWipDWSDXzZGuXbmTWJTqaAsxmHozr2kw4r9eRUr7mX3ppVybbVV6ALFnEnkW8Dd9SKAMBr8DsV) |
| Dec 8 11:25 | Solflare: market long 0.04 SOL, 3×, isolated | [`3nsQTwHp…abyU8a`](https://explorer.solana.com/tx/3nsQTwHpVN7wxBqjJkBbnsnfBaoMM5hEEsAus9hWehce3d22p8h23bUTPTgN7v3aBFQHtNHSNDheDUiGFuabyU8a) |
| Dec 8 11:28 | Solflare: close | [`4sr72bSK…oELXqc`](https://explorer.solana.com/tx/4sr72bSKcmLC6F2g8pmQ5pxPMcGTVqrHSLfycd5dUGVkDbX3Aiy4rmZSemL2WW7TTB69Ki4jExcG6awxQLoELXqc) |

Every wallet-edited transaction is logged on our server with what the wallet changed, e.g.
`[perps] wallet-edited transaction accepted: kind=order; added: lighthouse(d6,a1,signer,rw); budget changed (limit
294792, price 58519 -> limit 314792, price 100000); blockhash same; lookups rebuilt; instructions 6 -> 7`.

How an order gets on chain:

1. **Prepare.** Phoenix's API builds the instructions, ChartRunner assembles the transaction and decodes it again: allowed
   programs, exact accounts, amounts, builder fee, fee cap. It is simulated before the wallet sees it.
2. **Sign.** The trader's wallet signs. Backpack leaves the transaction unchanged, Phantom and Solflare add Lighthouse
   instructions. ChartRunner's server never signs.
3. **Send.** ChartRunner compares the signed transaction with the prepared one on resolved accounts and accepts only edits
   that do not change its meaning. Then it sends it until it lands or its blockhash expires. For a registration, Phoenix adds
   its own onboarder signature.

Builder fee collected on-chain by ChartRunner's builder account (authority
`FNPSXjS3WNkaHjwkeKNv3DF9xDbqsYriZJm7XTzbnZf9`): 2,314 raw USDC units (0.002314 USDC) at slot 478218853, from the test
trades above. Real money stays off for the public in production until geofencing and an allowlist are switched on; trades above were
made on our hosted preview with a $1–10 cap.
