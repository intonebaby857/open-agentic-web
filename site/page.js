// Shared page object for the Long-Tail Due Diligence site.
//
// The page's own Run button and the agent actions both call this one
// object, so the assistant and the manual UI share one set of rules
// (the pattern in the official pizza example's site-actions.js, which
// wraps App.page). The RPC address is read from the page field at run
// time and is never stored anywhere.
//
// State kept here is in-memory only: the last compact report, so
// get_last_report can answer without re-running the analysis.
import { createClients, analyzeOne, scrubRpcError } from '../browser-src/src/index.js';

let lastReport = null;

function customRpcUrl() {
  const field = document.getElementById('rpc');
  return field ? field.value.trim() : '';
}

// Run every string in a value through scrubRpcError, so the visitor's
// custom RPC address (or any key echoed in an error) can never reach
// the model, the page, or the demo video through an action return.
function scrubDeep(value, custom) {
  if (typeof value === 'string') return scrubRpcError(value, custom);
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, custom));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubDeep(v, custom);
    return out;
  }
  return value;
}

// The compact report the actions return: everything the analyst needs,
// nothing it does not. Aims for under ~3 KB so the model's context
// stays small. bandLabel is included exactly as the page shows it
// (for example "MEDIUM (INCOMPLETE DATA)").
function compact({ report, score }) {
  const custom = customRpcUrl();
  const out = {
    ok: true,
    address: report.address,
    name: report.name,
    symbol: report.symbol,
    fetchedAt: report.fetchedAt,
    score: {
      normalized: score.normalized,
      total: score.total,
      maxPossible: score.maxPossible,
      band: score.band,
      bandLabel: score.bandLabel,
    },
    completeness: {
      available: score.completeness.available,
      total: score.completeness.total,
      missing: score.completeness.missing,
      keyMissing: score.completeness.keyMissing,
    },
    components: score.components.map((c) => ({
      key: c.key,
      label: c.label,
      points: c.points,
      max: c.max,
      available: c.available,
      detail: c.detail,
    })),
    flags: score.flags.map((f) => ({ code: f.code, text: f.text })),
    market: {
      priceUsd: report.priceUsd,
      marketCap: report.marketCap,
      fdv: report.fdv,
      volume24h: report.volume24h,
      liquidityUsd: report.liquidityUsd,
      poolAgeDays: report.poolAgeDays,
    },
    authorities: {
      available: report.authorities?.available ?? false,
      mintRevoked: report.authorities?.mintRevoked ?? null,
      freezeRevoked: report.authorities?.freezeRevoked ?? null,
      mintAuthority: report.authorities?.mintAuthority ?? null,
      freezeAuthority: report.authorities?.freezeAuthority ?? null,
    },
    holders: report.holders?.available
      ? { available: true, top10SharePct: report.holders.top10SharePct }
      : { available: false },
    missing: report.missing,
    sources: report.sources,
    links: report.links,
  };
  return scrubDeep(out, custom);
}

export const page = {
  // Analyze one token (mint address or ticker) and remember the compact
  // report. Throws only when the input cannot be resolved to a Solana
  // address — the actions module turns that into {ok: false, reason}.
  async analyzeToken(token) {
    const clients = createClients({ customRpcUrl: customRpcUrl() });
    const result = await analyzeOne(token, clients);
    lastReport = compact(result);
    return { result, compact: lastReport };
  },

  getLastReport() {
    return lastReport || { ok: false, reason: 'no report yet' };
  },

  // The scrubber, for the actions module's error path.
  scrubError(message) {
    return scrubRpcError(message, customRpcUrl());
  },
};
