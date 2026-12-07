// Watchlist runner — BROWSER BUILD.
// Same analysis + peer-median + re-score flow as the Node CLI, but
// with no filesystem: it takes an array of token inputs and returns
// the results (reports, scores, memo markdown + HTML, leaderboard
// rows) for the page to render. The site decides what to display
// and whether to persist anything (e.g. localStorage).

import { analyzeToken } from './analyze.js';
import { scoreToken, peerMedians } from './scoring.js';
import { generateMemo, slugFor } from './memo.js';
import { memoPageHtml, indexHtml } from './dashboard.js';
import { sleep } from './http.js';

// inputs: [{ input, label? }, ...] — or plain strings.
// clients: { cg, gt, rpc, ds } from createClients() in index.js.
// onProgress: optional ({ index, total, label, report?, score?, error? }) callback.
// Returns { results, peers, rows, generatedAt, leaderboardJson, indexPageHtml }.
export async function runWatchlist(inputs, clients, { onProgress = null, pauseMs = 2500 } = {}) {
  const entries = inputs.map((e) => (typeof e === 'string' ? { input: e, label: e } : e));
  const results = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const label = entry.label || entry.input;
    onProgress?.({ index: i, total: entries.length, label, phase: 'start' });
    try {
      const report = await analyzeToken(entry.input, clients);
      const score = scoreToken(report);
      results.push({ entry, report, score });
      onProgress?.({ index: i, total: entries.length, label, phase: 'done', report, score });
    } catch (e) {
      results.push({ entry, error: e.message });
      onProgress?.({ index: i, total: entries.length, label, phase: 'error', error: e.message });
    }
    if (i < entries.length - 1) await sleep(pauseMs);
  }

  const ok = results.filter((r) => r.report);
  const peers = peerMedians(ok.map((r) => r.report));
  for (const r of ok) r.score = scoreToken(r.report, peers);
  ok.sort((a, b) => b.score.normalized - a.score.normalized);

  const generatedAt = new Date().toISOString();
  const rows = [];
  for (const r of ok) {
    const slug = slugFor(r.report);
    const memo = generateMemo(r.report, r.score);
    rows.push({
      slug,
      memo,
      memoHtml: memoPageHtml(r.report, r.score, memo),
      name: r.report.name,
      symbol: r.report.symbol,
      address: r.report.address,
      priceUsd: r.report.priceUsd,
      priceChange24h: r.report.priceChange24h,
      liquidityUsd: r.report.liquidityUsd,
      fdv: r.report.fdv,
      volume24h: r.report.volume24h,
      score: r.score.normalized,
      band: r.score.band,
      // bandLabel carries the "(INCOMPLETE DATA)" marker when key data is
      // missing — the leaderboard must not show a plain LOW for a
      // score computed on partial data.
      bandLabel: r.score.bandLabel || r.score.band,
      completeness: r.score.completeness
        ? {
            available: r.score.completeness.available,
            total: r.score.completeness.total,
            missing: r.score.completeness.missing,
          }
        : null,
      flags: r.score.flags.map((f) => f.code),
    });
  }

  const leaderboardJson = {
    generatedAt,
    peers,
    rows,
    failed: results.filter((r) => r.error).map((r) => ({ input: r.entry.input, error: r.error })),
  };

  return {
    results,
    peers,
    rows,
    generatedAt,
    leaderboardJson,
    indexPageHtml: indexHtml({ generatedAt, peers, rows }),
  };
}
