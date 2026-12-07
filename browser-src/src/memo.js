// Due-diligence memo generator (Markdown).
// Every number in the memo is paired with its data source, as required:
// CoinGecko figures link to the CoinGecko coin page, on-chain figures
// to GeckoTerminal / Solscan, and RPC-derived figures name the method.

import { fmtUsd, fmtNum, fmtPct, fmtPrice, fmtAge, shortAddr } from './format.js';

export function slugFor(report) {
  const sym = (report.symbol || 'token').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `${sym}-${report.address.slice(0, 6).toLowerCase()}`;
}

function row(label, value, source) {
  return `| ${label} | ${value} | ${source} |`;
}

export function generateMemo(report, score) {
  const s = report.symbol || 'TOKEN';
  const name = report.name || s;
  const lines = [];

  lines.push(`# Due-Diligence Memo — ${name} (${s})`);
  lines.push('');
  lines.push(`**Network:** Solana · **Mint:** \`${report.address}\``);
  lines.push(`**Generated:** ${report.fetchedAt} · **Input:** \`${report.input}\``);
  lines.push(
    `**Links:** [GeckoTerminal](${report.links.geckoterminal})${report.links.coingecko ? ` · [CoinGecko](${report.links.coingecko})` : ''} · [Solscan](${report.links.solscan})`,
  );
  lines.push('');
  // Data completeness — shown up top so a normalized score is never
  // read without knowing what it was scored on.
  const comp = score.completeness;
  if (comp) {
    lines.push(
      `**Data completeness: ${comp.available}/${comp.total}**${comp.missing.length ? ` — missing: ${comp.missing.join(', ')}` : ' — all data available'}`,
    );
    if (comp.keyMissing) {
      lines.push('> ⚠️ Key data is missing; the risk band carries an "(INCOMPLETE DATA)" marker. A high score is not a clean bill of health — check "Data gaps" and the missing items first.');
    }
    lines.push('');
  }
  lines.push('---');
  lines.push('');
  lines.push('## Verdict');
  lines.push('');
  lines.push(`**Diligence score: ${score.normalized}/100 — ${score.bandLabel || score.band} risk**`);
  lines.push(`(scored ${score.total}/${score.maxPossible} on available components)`);
  lines.push('');
  if (score.flags.length) {
    lines.push('**Red flags:**');
    lines.push('');
    for (const f of score.flags) lines.push(`- ⚠️ **${f.code}** — ${f.text}`);
    lines.push('');
  } else {
    lines.push('**Red flags:** none detected from available data.');
    lines.push('');
  }
  if (score.valuation) {
    lines.push(
      `**Valuation vs watchlist peers:** ${score.valuation.label} (FDV ${score.valuation.fdvVsMedian.toFixed(2)}× peer median${score.valuation.volumeVsMedian != null ? `, 24h volume ${score.valuation.volumeVsMedian.toFixed(2)}× peer median` : ''}).`,
    );
    lines.push('');
  }
  lines.push('> This memo is automated research, not financial advice. Figures are a snapshot at generation time.');
  lines.push('');

  lines.push('## Key metrics');
  lines.push('');
  lines.push('| Metric | Value | Source |');
  lines.push('|---|---|---|');
  lines.push(row('Price', fmtPrice(report.priceUsd), `[CoinGecko](${report.links.coingecko || report.links.geckoterminal})`));
  lines.push(row('24h change', fmtPct(report.priceChange24h), report.sources.priceChange24h || 'n/a'));
  lines.push(row('24h volume', fmtUsd(report.volume24h), report.sources.volume24h || 'n/a'));
  lines.push(row('Market cap', fmtUsd(report.marketCap), report.sources.marketCap || 'n/a'));
  lines.push(row('FDV', fmtUsd(report.fdv), report.sources.fdv || 'n/a'));
  lines.push(row('Circulating supply', fmtNum(report.circulatingSupply), 'CoinGecko market_data'));
  lines.push(row('Total supply', fmtNum(report.totalSupply), report.sources.totalSupply || 'n/a'));
  lines.push(row('Market-cap rank', report.marketCapRank != null ? `#${report.marketCapRank}` : 'n/a', 'CoinGecko'));
  lines.push(row('Top-pool liquidity', fmtUsd(report.liquidityUsd), report.sources.liquidityUsd || 'n/a'));
  lines.push(
    row(
      'Top pool',
      report.topPool ? `${report.topPool.name || 'n/a'} (${shortAddr(report.topPool.address)})` : 'n/a',
      report.sources.topPool || 'n/a',
    ),
  );
  lines.push(row('Pool age', fmtAge(report.poolAgeDays), report.topPool?.createdAt ? `pool created ${report.topPool.createdAt}` : 'n/a'));
  lines.push(row('24h txns (top pool)', report.topPool?.txns24h != null ? fmtNum(report.topPool.txns24h) : 'n/a', 'GeckoTerminal pool transactions.h24'));
  lines.push('');
  lines.push('*Data by CoinGecko API.*');
  lines.push('');

  lines.push('## Holder concentration');
  lines.push('');
  if (report.holders?.available) {
    lines.push(`Top 10 holders own **${report.holders.top10SharePct.toFixed(2)}%** of total supply — treat this as an **upper bound** on insider concentration.`);
    lines.push(`Source: ${report.sources.holders}. Note: the top holders usually include DEX liquidity-pool accounts (the pool's own token vaults), so the share overstates insider concentration. Pool accounts are NOT excluded — reliably identifying them needs per-program vault parsing (Raydium / Orca / Meteora each differ), so the memo labels the figure as an upper bound instead of guessing.`);
    lines.push('');
    lines.push('| # | Holder | Amount | Share |');
    lines.push('|---|---|---|---|');
    report.holders.top10.forEach((h, i) => {
      lines.push(`| ${i + 1} | \`${shortAddr(h.address, 8)}\` | ${fmtNum(h.uiAmount)} | ${h.sharePct.toFixed(2)}% |`);
    });
    lines.push('');
  } else {
    lines.push(`**Unavailable:** ${report.holders?.reason || 'no data'}.`);
    lines.push('Holder data is optional in the browser build: `getTokenLargestAccounts` is only called against a visitor-supplied RPC endpoint, because free public RPCs block it from browsers. Without a custom RPC the holder component was excluded from the score rather than estimated.');
    lines.push('');
  }

  lines.push('## Security flags (on-chain)');
  lines.push('');
  if (report.authorities?.available) {
    // Authority addresses are printed in full (base58, public on-chain
    // data) so anyone can verify them on Solscan without re-running.
    lines.push(`- **Mint authority:** ${report.authorities.mintRevoked ? 'REVOKED ✅' : `ACTIVE ⚠️ (\`${report.authorities.mintAuthority}\`)`}`);
    lines.push(`- **Freeze authority:** ${report.authorities.freezeRevoked ? 'REVOKED ✅' : `ACTIVE ⚠️ (\`${report.authorities.freezeAuthority}\`)`}`);
    lines.push(`- Source: ${report.sources.authorities}. Parsed directly from the mint account on Solana.`);
  } else {
    lines.push(`**Unavailable:** ${report.authorities?.reason || 'mint account unreadable'}.`);
  }
  lines.push('');

  lines.push('## Score breakdown');
  lines.push('');
  lines.push('| Component | Points | Detail |');
  lines.push('|---|---|---|');
  for (const c of score.components) {
    lines.push(`| ${c.label} | ${c.available ? `${c.points}/${c.max}` : `n/a (excluded)`} | ${c.detail} |`);
  }
  lines.push('');
  lines.push(`**Total: ${score.total}/${score.maxPossible} → normalized ${score.normalized}/100 (${score.bandLabel || score.band} risk)**`);
  lines.push('');
  lines.push('Risk bands: ≥75 LOW · 55–74 MEDIUM · 35–54 HIGH · <35 EXTREME. The score is a screening signal, not a buy/sell recommendation.');
  lines.push('');

  if (report.missing.length) {
    lines.push('## Data gaps');
    lines.push('');
    for (const m of report.missing) lines.push(`- ${m}`);
    lines.push('');
  }

  lines.push('## Methodology & limits');
  lines.push('');
  lines.push('- Market figures come from the CoinGecko API (`/coins` market data) with GeckoTerminal (CoinGecko on-chain API) as the source for pool-level data and as fallback.');
  lines.push('- On-chain figures come from Solana JSON-RPC read-only calls against a public endpoint; no wallet or signing is involved. Total supply and the mint/freeze authorities are parsed from a single `getAccountInfo` call on the mint account (the 82-byte mint data carries raw supply + decimals) — `getTokenSupply` is not used in the browser build. `getTokenLargestAccounts` is only called when the visitor supplies their own RPC endpoint.');
  lines.push('- DexScreener is used only as a fallback for pool liquidity/age when GeckoTerminal has no pool data.');
  lines.push('- Holder concentration counts DEX pool accounts among top holders; treat the top-10 share as an upper bound on insider concentration.');
  lines.push('- Peer medians are computed from the watchlist run and only appear in watchlist memos.');
  lines.push('');
  lines.push('---');
  lines.push('*Data by CoinGecko API · On-chain data via Solana public RPC · Not financial advice.*');

  return lines.join('\n');
}
