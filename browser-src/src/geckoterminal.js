// GeckoTerminal API client — CoinGecko's on-chain data API.
// No key required. This is the primary source for on-chain prices,
// FDV, reserves and pool metadata. Every figure taken from here is
// attributed as "Data by CoinGecko API".

import { fetchJSON, createThrottler } from './http.js';

const BASE = 'https://api.geckoterminal.com/api/v2';

export class GeckoTerminal {
  constructor() {
    this.throttle = createThrottler(400);
  }

  // Token overview: price, FDV, market cap, 24h volume, top pools.
  async token(address) {
    await this.throttle();
    try {
      const d = await fetchJSON(`${BASE}/networks/solana/tokens/${address}`, {
        label: 'GeckoTerminal token',
      });
      return d.data || null;
    } catch (e) {
      if (/HTTP 404/.test(e.message)) return null;
      throw e;
    }
  }

  // Pool detail: reserve, volume, price changes, txns, created_at.
  async pool(poolAddress) {
    await this.throttle();
    try {
      const d = await fetchJSON(`${BASE}/networks/solana/pools/${poolAddress}`, {
        label: 'GeckoTerminal pool',
      });
      return d.data || null;
    } catch (e) {
      if (/HTTP 404/.test(e.message)) return null;
      throw e;
    }
  }

  // Search pools by token name/symbol (used for ticker resolution).
  async searchPools(query) {
    await this.throttle();
    const d = await fetchJSON(
      `${BASE}/search/pools?query=${encodeURIComponent(query)}&page=1`,
      { label: 'GeckoTerminal pool search' },
    );
    return d.data || [];
  }
}
