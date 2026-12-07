# Browser port — Long Tail due-diligence agent

Browser-runnable ES modules for the Open Agentic Web Challenge static
site. Ported from `~/workspace/long-tail-due-diligence-agent/` (do not
edit the original — this copy is the browser build). No Node APIs, no
build step, no `.env`: the site imports `src/index.js` directly.

```js
import { createClients, analyzeOne } from './src/index.js';

const clients = createClients({ customRpcUrl }); // customRpcUrl optional
const { report, score, memo, memoHtml, slug } = await analyzeOne('BONK', clients);
```

`createClients({ coingeckoApiKey, coingeckoKeyType, customRpcUrl })` —
all three options are visitor-supplied and optional. There is no
server, no key storage, and no wallet/signing anywhere.

## Browser data flow

| Data | Source | Call |
|---|---|---|
| Price, 24h change, volume, FDV, market cap, circulating supply, rank | CoinGecko (`/coins`, market data) | `GET api.coingecko.com` |
| Token overview, top pool, pool age, reserves | GeckoTerminal (CoinGecko on-chain API) | `GET api.geckoterminal.com` |
| Liquidity / pool-age / price fallback | DexScreener | `GET api.dexscreener.com` |
| **Total supply + decimals + mint/freeze authorities** | PublicNode `getAccountInfo` on the mint account — **one call** | `POST solana-rpc.publicnode.com` |
| Holder concentration (top-10 share, 25 pts) | Visitor's own RPC only — see below | `POST <custom RPC URL>` |

### Supply + authorities from one `getAccountInfo`

The 82-byte SPL mint account already carries everything:

- raw supply: u64 at offset 36
- decimals: u8 at offset 44
- mint authority option: u32 at offset 0 (+ 32 bytes at 4)
- freeze authority option: u32 at offset 46 (+ 32 bytes at 50)

`parseMintAuthorities()` in `src/solana.js` reads this with
`DataView`/`Uint8Array` (same layout as the Node build's `Buffer`
version), and `uiAmountFromRaw()` converts raw supply → uiAmount with
`BigInt` math so no precision is lost. `analyze.js` derives
`report.totalSupply` and `report.decimals` from the parsed mint (the
mint's decimals fill in when GeckoTerminal gives none), and the mint
account must still be owned by the SPL Token / Token-2022 program and
initialized before the parsed bytes are trusted.

If that one call fails, supply **and** authorities are both recorded
in `report.missing` as unavailable — never invented — while the market
data above still renders and scores normally.

## What is intentionally NOT called

- **`getTokenSupply`** — PublicNode rejects it from browsers
  (`-32602`, "indexed request needs a personal token"). Supply comes
  from the mint account bytes instead (see above).
- **`api.mainnet-beta.solana.com`** — returns HTTP 403 from browsers
  (Origin-based blocking). It is not in any fallback list; PublicNode
  is the only built-in RPC endpoint, used for `getAccountInfo` only.
- **`getTokenLargestAccounts` against any built-in endpoint** — free
  public RPCs block it from browsers. It is only attempted against a
  visitor-supplied custom RPC URL (see below). With no custom RPC the
  code makes **no network call at all** for holders.

## Custom-RPC input contract

The page should offer an **optional** text input, e.g. "Your own
Solana RPC URL (optional — enables the holder-concentration check)".

- Empty / omitted → holder data is unavailable. `report.holders` is
  `{ available: false, reason: 'no custom RPC supplied — holder data
  needs a visitor-supplied RPC endpoint …' }`, the holder component
  (25 pts) is excluded from the score, completeness reads 4/5, and
  the risk band carries the `(INCOMPLETE DATA)` marker via the
  existing scoring-cap rule. This is by design, not an error.
- Filled → the URL is passed as `customRpcUrl` to `createClients()`.
  `getTokenLargestAccounts` is called **only** on that URL (3 attempts
  with backoff, then unavailable with the error as the reason).
  Nothing else is ever sent to the custom URL — `getAccountInfo`
  stays on PublicNode.
- The URL is the visitor's own endpoint (e.g. a personal Helius /
  QuickNode / Alchemy key, or a self-hosted node). It is used only in
  the visitor's browser session; the static site never sees it, and
  no key should ever be baked into the site as a default. The demo
  video may use the team's own RPC so holders show fully — that is a
  recording-time choice, not a site default.
- Holder math is unchanged from the Node build: all-or-nothing on
  null balances (a null `uiAmountString`/`uiAmount` in any of the top
  10 makes the whole holder group unavailable — partial sums are
  never used, so the share is never understated).

## Files

| File | Notes vs Node build |
|---|---|
| `src/index.js` | **New.** Browser entry: `createClients()`, `analyzeOne()`. |
| `src/solana.js` | **Rewritten.** `DataView` mint parsing, `atob` base64, PublicNode-only `getAccountInfo`, custom-RPC-only `getTokenLargestAccounts`, no `getTokenSupply`, no mainnet-beta. `scrubRpcError()` strips a visitor-supplied RPC URL (and any URL) from every error before it can reach a report/memo — providers can echo the keyed URL in error text. |
| `src/analyze.js` | Supply + authorities from the single `getAccountInfo` parse; holder reason/missing text updated for the custom-RPC case. Holder all-or-nothing + scoring-cap behaviour unchanged. |
| `src/http.js` | `User-Agent` header dropped (forbidden in browsers). `fetchJSON` retries ONLY 429 / 5xx — network failures (TypeError, incl. CORS blocks) and other 4xx fail fast instead of retrying ~12s. |
| `src/coingecko.js`, `src/geckoterminal.js`, `src/dexscreener.js` | CoinGecko key support REMOVED (a key header needs an untested browser preflight; page has no key input). DexScreener failure now throws so analyze.js can record it in `missing` instead of silently returning []. |
| `src/scoring.js`, `src/format.js`, `src/dashboard.js` | Unchanged (pure functions). |
| `src/memo.js` | Methodology + holder-unavailable text updated to the browser flow. |
| `src/watchlist.js` | **Rewritten for browser:** takes an array of inputs, returns results/memos/leaderboard data instead of writing files. |
| `src/env.js`, `cli.js` | **Not ported.** No `.env`, no `process`, no `fs` in the browser. |
| `test/browser.test.mjs` | Mocked-fetch harness, `node test/browser.test.mjs` (or `npm test`). |

## Verification (mocked fetch, Node)

`node test/browser.test.mjs` — **50 checks, all passing** — using a
hand-built 82-byte BONK mint (mint revoked, freeze present, raw supply
`9285712345678901234`, decimals 5) and canned CoinGecko /
GeckoTerminal / DexScreener responses:

- (a) Mint parses exactly: supply `92857123456789.01234`, decimals 5,
  mint revoked, freeze authority base58 matches the constructed bytes.
- (b) No custom RPC → report completes with market data, holders
  unavailable with the custom-RPC reason, score 4/5 completeness,
  band capped with `(INCOMPLETE DATA)`; `getTokenLargestAccounts`,
  `getTokenSupply` and mainnet-beta are never called.
- (c) Custom RPC supplied → `getTokenLargestAccounts` called once, on
  that URL only; top-10 share computed (≈32.31% on the fixture);
  completeness 5/5; `getAccountInfo` still on PublicNode.
- (d) `getAccountInfo` HTTP 503 → authorities + supply unavailable
  and recorded in `missing`, market data still renders, score still
  computed.
- Memo generation smoke-tested end-to-end (score 84 → `MEDIUM
  (INCOMPLETE DATA)` on the no-custom-RPC fixture).

## Still untested — needs a real browser / human step

- **GitHub Pages origin retest:** all of the above was verified with
  mocked `fetch` under Node. The CORS behaviour was measured from
  `localhost` on 2026-12-04; it must be re-run from the real GitHub
  Pages origin (some providers gate by Origin).
- **PublicNode is not guaranteed forever:** if `getAccountInfo`
  starts failing from browsers, the site degrades to market-data-only
  with authorities + supply marked unavailable (see (d) above). A
  fallback RPC with browser-friendly CORS is still an open question.
- **GeckoTerminal top-holders endpoint:** not yet checked as an
  alternative holder source (see the parent task's open items).
- **CoinGecko rate limits from a shared static-site origin:** the
  public tier (~30 calls/min) is per-IP, so this is a per-visitor
  limit; a visitor-supplied Demo/Pro key raises it.
