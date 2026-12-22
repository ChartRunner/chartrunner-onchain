# chartrunner-onchain: Regeln für Agenten

Stand: 20.12.2026. Spezifikation (`SPEC.md`) und Referenz-Verifier (`@chartrunner/verify`) für ChartRunners On-Chain-Ergebnisanker (Memo `chartrunner:v1:…`, Merkle-Wurzeln), dazu die Handelsbelege unter `trading-proofs/`.

Teil von ChartRunner (gamifiziertes Trading auf Solana, app.chartrunner.xyz). Für alles, was die App betrifft, gelten
die Regeln im privaten App-Repo; bei Widerspruch gilt die App.

## Arbeitsweise

- Branch von `main`, PR nach `main`. Nie direkt auf `main` pushen. **Julian** (`ssjjul3`) reviewt und merged.
- Prüfen: `pnpm test`; CI in `.github/workflows/ci.yml`, Veröffentlichung des Pakets in `publish.yml` (nur Julian).
- **Rote Tests gezielt nachtesten** (Julian 22.12.2026): zuerst nur den roten Test, dreimal hintereinander, nicht gleich alles.
  3 von 3 grün: er wackelt, im PR mit Namen nennen und die Ursache suchen. Sonst beheben. Ändert der Fix Code außerhalb der
  Tests, läuft vor dem Merge wieder alles. Tests nie abschwächen.
- Keinen Test abschalten oder abschwächen, damit CI grün wird. Neue Abhängigkeiten nur nach Rückfrage.
- Dieses Repo ist öffentlich: keine Namen oder Inhalte privater Repos, keine internen Hosts, Projekt-IDs oder App-Pfade hineinschreiben, auch nicht in Commit-Nachrichten.

## Für dieses Repo

- **`SPEC.md` ist ein Vertrag.** Eine Formatänderung braucht eine neue Version im Memo-Präfix und Testvektoren unter `test-vectors/`; alte Anker müssen weiter prüfbar bleiben.
- Der Verifier bleibt ohne Laufzeit-Abhängigkeiten.
- Belege unter `trading-proofs/` nennen Signatur, Wallet-Art und Datum aus der Kette, nie aus einem Screenshot abgeschrieben.

## Immer

- Ein Agent handelt nie: kein Swap, keine Order, keine Überweisung, keine Signatur mit echtem Geld.
- Schlüssel und `.env`-Werte nie ins Repo, in Logs oder in den Chat. Variablennamen lesen ist in Ordnung, Werte nicht.
- Ein Bericht über Code ist eine Beschreibung, keine Messung. Lieber ein Strich als eine Zahl ohne Quelle.
