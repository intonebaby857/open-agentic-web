// Browser entry point for the Open Agentic Web Challenge static site.
// ES modules, no Node APIs, no build step: the site imports this file
// (or the modules under src/) directly and runs everything in the
// visitor's browser.
//
//   import { createClients, analyzeOne } from './src/index.js';
//   const clients = createClients({ customRpcUrl }); // optional
//   const { report, score, memo, memoHtml } = await analyzeOne('BONK', clients);
//
// Data flow (see README.md for the full picture):
//   market data  — CoinGecko + GeckoTerminal (+ DexScreener fallback)
//   supply + authorities — ONE PublicNode getAccountInfo call on the mint
//   holders    — ONLY when the visitor supplies their own RPC URL;
//                otherwise the holder group is unavailable and the
//                scoring cap / (INCOMPLETE DATA) marker applies.

import { CoinGecko } from './coingecko.js';
import { GeckoTerminal } from './geckoterminal.js';
import { SolanaRpc } from './solana.js';
import { DexScreener } from './dexscreener.js';
import { analyzeToken } from './analyze.js';
import { scoreToken, peerMedians } from './scoring.js';
import { generateMemo, slugFor } from './memo.js';
import { memoPageHtml } from './dashboard.js';

export { analyzeToken, scoreToken, peerMedians, generateMemo, slugFor, memoPageHtml };
export { runWatchlist } from './watchlist.js';
export { parseMintAuthorities, uiAmountFromRaw, base58Encode, scrubRpcError } from './solana.js';

// options:
//   customRpcUrl     — optional visitor-supplied Solana JSON-RPC URL.
//                       The ONLY endpoint used for
//                       getTokenLargestAccounts. Without it, holder
//                       data is unavailable (by design, not an error).
// No CoinGecko key option: this build uses the public endpoints only
// (see coingecko.js — a key would need an untested preflight).
export function createClients({ customRpcUrl = '' } = {}) {
  return {
    cg: new CoinGecko(),
    gt: new GeckoTerminal(),
    rpc: new SolanaRpc({ customRpcUrl }),
    ds: new DexScreener(),
  };
}

// Analyze one token (mint address or ticker) and return the report,
// score, memo markdown and memo HTML page. Never throws for missing
// data — gaps are recorded in report.missing and shown as unavailable.
// It only throws when the input cannot be resolved to a Solana address.
export async function analyzeOne(input, clients) {
  const report = await analyzeToken(input, clients);
  const score = scoreToken(report);
  const memo = generateMemo(report, score);
  return {
    report,
    score,
    memo,
    memoHtml: memoPageHtml(report, score, memo),
    slug: slugFor(report),
  };
}
