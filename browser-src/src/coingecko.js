// CoinGecko API client (Data by CoinGecko API).
// Works with no key on the public endpoints. No API key support in
// this browser build, deliberately: a key would have to be sent as a
// custom request header, which triggers a browser preflight that has
// not been tested against CoinGecko, and there is no key input on the
// page. If a key is ever wanted, it must be tested from a real
// browser origin first — do not re-add it untested.
// Throttle: ~1 call / 2s (public free tier ~30 calls/min).

import { fetchJSON, createThrottler } from './http.js';

export class CoinGecko {
  constructor() {
    this.base = 'https://api.coingecko.com/api/v3';
    this.headers = {};
    this.throttle = createThrottler(2000);
  }

  async ping() {
    await this.throttle();
    return fetchJSON(`${this.base}/ping`, { headers: this.headers, label: 'CoinGecko ping' });
  }

  // Resolve a ticker/name to CoinGecko coin entries.
  async search(query) {
    await this.throttle();
    const d = await fetchJSON(`${this.base}/search?query=${encodeURIComponent(query)}`, {
      headers: this.headers,
      label: 'CoinGecko search',
    });
    return d.coins || [];
  }

  // Address -> CoinGecko coin (null when the token is not listed).
  async coinByContract(address) {
    await this.throttle();
    try {
      return await fetchJSON(`${this.base}/coins/solana/contract/${address}`, {
        headers: this.headers,
        label: 'CoinGecko contract lookup',
      });
    } catch (e) {
      if (/HTTP 404/.test(e.message)) return null;
      throw e;
    }
  }

  // Full coin object incl. market_data (price, mcap, FDV, volume, 24h change).
  async coinMarket(id) {
    await this.throttle();
    return fetchJSON(
      `${this.base}/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`,
      { headers: this.headers, label: `CoinGecko coin ${id}` },
    );
  }
}
