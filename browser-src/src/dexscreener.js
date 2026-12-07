// DexScreener public API — supplementary source only.
// Used as a fallback for top-pool liquidity and pool age when
// GeckoTerminal has no pool data for a token, and to cross-check
// price / 24h change. No key required. Figures from here are
// labelled as DexScreener in the memo, never mixed into the
// CoinGecko-attributed numbers.

import { fetchJSON, createThrottler } from './http.js';

export class DexScreener {
  constructor() {
    this.throttle = createThrottler(500);
  }

  // Throws on failure (instead of silently returning []): the
  // caller in analyze.js records the failure in report.missing, so
  // a dead DexScreener fallback is visible as a data gap rather
  // than silently looking like "no pairs".
  async pairsByToken(address) {
    await this.throttle();
    const d = await fetchJSON(
      `https://api.dexscreener.com/latest/dex/tokens/${address}`,
      { label: 'DexScreener pairs' },
    );
    return d.pairs || [];
  }
}
