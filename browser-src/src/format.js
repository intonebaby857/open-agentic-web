// Number formatting helpers shared by the memo generator and dashboard.

export function fmtUsd(v, digits = 2) {
  if (v == null || !Number.isFinite(v)) return 'n/a';
  const abs = Math.abs(v);
  if (abs >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(v / 1e3).toFixed(2)}K`;
  if (abs >= 1) return `$${v.toFixed(digits)}`;
  if (abs >= 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toExponential(2)}`;
}

export function fmtNum(v, digits = 0) {
  if (v == null || !Number.isFinite(v)) return 'n/a';
  return v.toLocaleString('en-US', { maximumFractionDigits: digits });
}

export function fmtPct(v, digits = 2) {
  if (v == null || !Number.isFinite(v)) return 'n/a';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}%`;
}

export function fmtPrice(v) {
  if (v == null || !Number.isFinite(v)) return 'n/a';
  if (v >= 1) return `$${v.toFixed(4)}`;
  if (v >= 0.01) return `$${v.toFixed(6)}`;
  // Small prices: 3 significant figures in plain notation when possible.
  return `$${Number(v.toPrecision(3)).toString()}`;
}

export function fmtAge(days) {
  if (days == null || !Number.isFinite(days)) return 'n/a';
  if (days < 1) return `${Math.round(days * 24)}h`;
  if (days < 365) return `${Math.round(days)}d`;
  return `${(days / 365).toFixed(1)}y`;
}

export function shortAddr(addr, len = 6) {
  if (!addr) return 'n/a';
  return `${addr.slice(0, len)}…${addr.slice(-4)}`;
}

export function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
