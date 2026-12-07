// Scoring model — transparent, rule-based, fully documented.
// Six components, 100 points when all data is available. If a component
// cannot be computed (e.g. holder data blocked by the public RPC), it is
// excluded and the score is normalized over the remaining components,
// so a missing data point never silently drags the score down.
// Bands are computed on the normalized 0-100 score.
//
// Data completeness is tracked separately over 5 data groups
// (market data, liquidity, pool age, holder concentration, authorities).
// Turnover and price stability are derived from market data, so they
// fold into the market-data group. When a KEY group is missing
// (liquidity, holders or authorities — the risk-critical ones), the
// displayed risk band carries an "(INCOMPLETE DATA)" marker so a high
// normalized score is never misread as a clean bill of health.
//
//   Liquidity (25)      top-pool reserve, log scale
//   Holder concentration (25)  top-10 share, lower is better
//   Authorities (20)    mint revoked 12 + freeze revoked 8
//   Pool age (10)       older is more established
//   Turnover (10)       24h volume / FDV
//   Price stability (10) |24h change|, smaller is calmer

export function scoreToken(report, peers = null) {
  const components = [];
  const add = (key, label, points, max, detail, available = true) =>
    components.push({ key, label, points: available ? points : 0, max, detail, available });

  // Liquidity — 25
  const liq = report.liquidityUsd;
  if (liq == null) {
    add('liquidity', 'Liquidity (top pool reserve)', 0, 25, 'liquidity data unavailable', false);
  } else {
    const l = Math.log10(Math.max(liq, 1));
    const p = l < 4 ? 0 : l < 4.7 ? 8 : l < 5.4 ? 15 : l < 6 ? 20 : 25;
    add('liquidity', 'Liquidity (top pool reserve)', p, 25, `top-pool reserve $${fmtShort(liq)}`);
  }

  // Holder concentration — 25 (top-10 share includes DEX pool accounts,
  // so the share is an UPPER BOUND on insider concentration, not a point
  // estimate — see the memo's Holder section for the caveat)
  const h = report.holders;
  if (!h?.available) {
    add('holders', 'Holder concentration (top 10)', 0, 25, 'holder data unavailable (public RPC limit)', false);
  } else {
    const s = h.top10SharePct;
    const p = s > 60 ? 0 : s > 50 ? 5 : s > 40 ? 10 : s > 30 ? 15 : s > 20 ? 20 : 25;
    add('holders', 'Holder concentration (top 10)', p, 25, `top 10 hold ${s.toFixed(1)}% of supply — upper bound, includes DEX pool accounts`);
  }

  // Authorities — 20
  const a = report.authorities;
  if (!a?.available) {
    add('authorities', 'Mint / freeze authorities', 0, 20, 'mint account unreadable', false);
  } else {
    const mintPts = a.mintRevoked ? 12 : 0;
    const freezePts = a.freezeRevoked ? 8 : 0;
    add(
      'authorities',
      'Mint / freeze authorities',
      mintPts + freezePts,
      20,
      `mint ${a.mintRevoked ? 'revoked (+12)' : 'ACTIVE (+0)'}, freeze ${a.freezeRevoked ? 'revoked (+8)' : 'ACTIVE (+0)'}`,
    );
  }

  // Pool age — 10
  const age = report.poolAgeDays;
  if (age == null) {
    add('poolAge', 'Pool age', 0, 10, 'pool creation date unknown', false);
  } else {
    const p = age < 7 ? 0 : age < 30 ? 3 : age < 180 ? 6 : 10;
    add('poolAge', 'Pool age', p, 10, `top pool is ${age < 1 ? '<1 day' : `${Math.round(age)} days`} old`);
  }

  // Turnover — 10 (24h volume / FDV)
  const vol = report.volume24h;
  const fdv = report.fdv;
  if (vol == null || fdv == null || fdv <= 0) {
    add('turnover', 'Turnover (24h volume / FDV)', 0, 10, 'volume or FDV unavailable', false);
  } else {
    const t = vol / fdv;
    const p = t < 0.001 ? 0 : t < 0.01 ? 3 : t < 0.05 ? 6 : t < 0.2 ? 8 : 10;
    add('turnover', 'Turnover (24h volume / FDV)', p, 10, `24h volume is ${(t * 100).toFixed(2)}% of FDV`);
  }

  // Price stability — 10
  const chg = report.priceChange24h;
  if (chg == null) {
    add('stability', 'Price stability (24h)', 0, 10, '24h change unavailable', false);
  } else {
    const abs = Math.abs(chg);
    const p = abs > 50 ? 0 : abs > 25 ? 3 : abs > 10 ? 6 : 10;
    add('stability', 'Price stability (24h)', p, 10, `24h change ${chg > 0 ? '+' : ''}${chg.toFixed(2)}%`);
  }

  const available = components.filter((c) => c.available);
  const total = available.reduce((s, c) => s + c.points, 0);
  const maxPossible = available.reduce((s, c) => s + c.max, 0);
  const normalized = maxPossible > 0 ? Math.round((total / maxPossible) * 100) : 0;
  // `band` is the DISPLAYED risk band: it is capped at MEDIUM below
  // when key data is missing, so a high normalized score on partial
  // data never shows as LOW risk. The raw normalized score is unchanged.
  let band =
    normalized >= 75 ? 'LOW' : normalized >= 55 ? 'MEDIUM' : normalized >= 35 ? 'HIGH' : 'EXTREME';

  // ---- Data completeness (5 groups) -----------------------------------
  // Market data covers price / 24h change / volume / FDV / market cap
  // (turnover and price stability are derived from it). A group counts
  // as present only when the underlying fetch actually returned data.
  // The market group requires price, 24h volume, FDV and 24h change
  // ALL present: turnover is volume/FDV and price stability is the 24h
  // change, so if any of those is missing the group is not complete
  // even though a price alone was returned.
  const groups = [
    {
      key: 'market',
      label: 'Market data',
      available:
        report.priceUsd != null &&
        report.volume24h != null &&
        report.fdv != null &&
        report.priceChange24h != null,
    },
    { key: 'liquidity', label: 'Liquidity', available: liq != null },
    { key: 'poolAge', label: 'Pool age', available: age != null },
    { key: 'holders', label: 'Holder concentration', available: !!h?.available },
    { key: 'authorities', label: 'Authorities', available: !!a?.available },
  ];
  const completeness = {
    available: groups.filter((g) => g.available).length,
    total: groups.length,
    missing: groups.filter((g) => !g.available).map((g) => g.label),
    // Key groups gate the risk reading: without holders, authorities or
    // liquidity the band must not be read as a clean verdict.
    keyMissing: ['liquidity', 'holders', 'authorities'].some(
      (k) => !groups.find((g) => g.key === k)?.available,
    ),
  };
  // Cap the band at MEDIUM when key data is missing: a high normalized
  // score on partial data must not display as LOW risk. The marker is
  // kept as well, so the display reads e.g. "MEDIUM (INCOMPLETE DATA)".
  if (completeness.keyMissing && band === 'LOW') band = 'MEDIUM';
  // Floor the band at HIGH when the mint authority is still active: a
  // live mint means new tokens can be printed at any time, which is a
  // first-order risk no amount of pool age or turnover offsets. A token
  // that would otherwise read LOW or MEDIUM on an open mint shows HIGH
  // instead (e.g. CAT: 59/100 MEDIUM -> HIGH). Already-HIGH/EXTREME
  // bands are untouched, and the (INCOMPLETE DATA) marker still applies.
  if (a?.available && !a.mintRevoked && (band === 'LOW' || band === 'MEDIUM')) {
    band = 'HIGH';
  }
  const bandLabel = completeness.keyMissing ? `${band} (INCOMPLETE DATA)` : band;

  const flags = [];
  if (a?.available && !a.mintRevoked) {
    flags.push({ code: 'MINT_AUTHORITY_ACTIVE', text: 'Mint authority is still active — new tokens can be minted.' });
  }
  if (a?.available && !a.freezeRevoked) {
    flags.push({ code: 'FREEZE_AUTHORITY_ACTIVE', text: 'Freeze authority is still active — token accounts can be frozen.' });
  }
  if (h?.available && h.top10SharePct > 50) {
    flags.push({ code: 'HOLDER_CONCENTRATION', text: `Top 10 holders own ${h.top10SharePct.toFixed(1)}% of supply (includes DEX pool accounts).` });
  }
  if (liq != null && liq < 50000) {
    flags.push({ code: 'LOW_LIQUIDITY', text: `Top-pool liquidity is only $${fmtShort(liq)} — thin markets move fast.` });
  }
  if (age != null && age < 7) {
    flags.push({ code: 'NEW_POOL', text: 'Top pool is less than 7 days old.' });
  }
  if (chg != null && Math.abs(chg) > 25) {
    flags.push({ code: 'HIGH_VOLATILITY_24H', text: `Price moved ${chg > 0 ? '+' : ''}${chg.toFixed(1)}% in 24h.` });
  }

  // Peer valuation (watchlist runs only)
  let valuation = null;
  if (peers?.fdvMedian && report.fdv) {
    const ratio = report.fdv / peers.fdvMedian;
    valuation = {
      fdvVsMedian: ratio,
      volumeVsMedian:
        report.volume24h && peers.volumeMedian ? report.volume24h / peers.volumeMedian : null,
      label:
        ratio > 3
          ? 'Richly valued vs watchlist peers'
          : ratio > 1.5
            ? 'Above peer median FDV'
            : ratio >= 0.5
              ? 'In line with peer median FDV'
              : 'Below peer median FDV',
    };
  }

  return {
    total,
    maxPossible,
    normalized,
    band,
    bandLabel,
    completeness,
    components,
    flags,
    valuation,
    scoredAt: new Date().toISOString(),
  };
}

export function peerMedians(reports) {
  const med = (arr) => {
    const a = arr.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
    if (!a.length) return null;
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  return {
    fdvMedian: med(reports.map((r) => r.fdv)),
    volumeMedian: med(reports.map((r) => r.volume24h)),
    liquidityMedian: med(reports.map((r) => r.liquidityUsd)),
  };
}

function fmtShort(v) {
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return v.toFixed(0);
}
