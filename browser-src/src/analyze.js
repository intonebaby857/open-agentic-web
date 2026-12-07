// Analysis orchestrator: resolves an input (Solana mint address or
// ticker) and merges CoinGecko, GeckoTerminal, Solana RPC and
// DexScreener data into one normalized report. Every figure carries
// its source; anything that could not be fetched is recorded in
// `missing` and shown as "unavailable" — never invented.
//
// BROWSER BUILD: same report shape as the Node CLI, with two changes
// in the on-chain section (see below):
//   - Supply + authorities come from ONE PublicNode getAccountInfo
//     call (the 82-byte mint data carries raw supply + decimals).
//     getTokenSupply is NOT called — PublicNode rejects it from
//     browsers (-32602, needs a personal token).
//   - Holder data is only fetched when the visitor supplied their own
//     RPC URL (rpc.getLargestAccounts handles that); otherwise the
//     holders group is unavailable and the scoring cap applies.

import { sleep } from './http.js';
import { parseMintAuthorities, uiAmountFromRaw, scrubRpcError } from './solana.js';

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// SPL Token and Token-2022 program ids. A mint account must be owned
// by one of these (and initialized) for its bytes to parse as a mint —
// anything else parsed as a mint would produce garbage authorities.
const TOKEN_PROGRAMS = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', // SPL Token
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', // Token-2022
]);

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function analyzeToken(input, clients) {
  const { cg, gt, rpc, ds } = clients;
  const report = {
    input,
    fetchedAt: new Date().toISOString(),
    sources: {},
    missing: [],
  };

  const trimmed = String(input).trim();
  let address = BASE58_RE.test(trimmed) ? trimmed : null;
  let ticker = address ? null : trimmed;

  let gtToken = null;
  let cgCoin = null;

  if (address) {
    // Address path: GeckoTerminal first (it also gives the CoinGecko id).
    gtToken = await gt.token(address);
    if (gtToken?.attributes?.coingecko_coin_id) {
      try {
        cgCoin = await cg.coinMarket(gtToken.attributes.coingecko_coin_id);
      } catch (e) {
        report.missing.push(`CoinGecko market data: ${e.message}`);
      }
    } else {
      try {
        cgCoin = await cg.coinByContract(address);
      } catch (e) {
        report.missing.push(`CoinGecko contract lookup: ${e.message}`);
      }
    }
  } else {
    // Ticker path: CoinGecko search -> coin -> Solana platform address.
    const coins = await cg.search(ticker);
    const match =
      coins.find((c) => c.symbol?.toLowerCase() === ticker.toLowerCase()) || coins[0] || null;
    if (match) {
      try {
        cgCoin = await cg.coinMarket(match.id);
      } catch (e) {
        report.missing.push(`CoinGecko market data: ${e.message}`);
      }
      address =
        cgCoin?.platforms?.solana ||
        cgCoin?.detail_platforms?.solana?.contract_address ||
        null;
    }
    if (!address) {
      // Fallback: GeckoTerminal pool search, take the top pool's base token.
      const pools = await gt.searchPools(ticker);
      const best = pools[0];
      const baseId = best?.relationships?.base_token?.data?.id || '';
      if (baseId.startsWith('solana_')) address = baseId.slice('solana_'.length);
    }
    if (address) gtToken = await gt.token(address);
  }

  if (!address) {
    throw new Error(`Could not resolve "${input}" to a Solana token address.`);
  }
  report.address = address;

  // ---- Identity -------------------------------------------------------
  const gtA = gtToken?.attributes || {};
  report.name = cgCoin?.name || gtA.name || null;
  report.symbol = (cgCoin?.symbol || gtA.symbol || '').toUpperCase();
  report.coingeckoId = cgCoin?.id || gtA.coingecko_coin_id || null;
  report.decimals = num(gtA.decimals);
  report.links = {
    geckoterminal: `https://www.geckoterminal.com/solana/tokens/${address}`,
    coingecko: report.coingeckoId
      ? `https://www.coingecko.com/en/coins/${report.coingeckoId}`
      : null,
    solscan: `https://solscan.io/token/${address}`,
  };

  // ---- Market data: CoinGecko first, GeckoTerminal as fallback -------
  const md = cgCoin?.market_data || {};
  report.priceUsd = num(md.current_price?.usd) ?? num(gtA.price_usd);
  report.sources.priceUsd = cgCoin?.market_data
    ? 'CoinGecko /coins market_data.current_price.usd'
    : 'GeckoTerminal token price_usd';
  report.priceChange24h = num(md.price_change_percentage_24h);
  report.sources.priceChange24h = 'CoinGecko market_data.price_change_percentage_24h';
  report.volume24h = num(md.total_volume?.usd) ?? num(gtA.volume_usd?.h24);
  report.sources.volume24h = cgCoin?.market_data
    ? 'CoinGecko market_data.total_volume.usd'
    : 'GeckoTerminal token volume_usd.h24';
  report.fdv = num(md.fully_diluted_valuation?.usd) ?? num(gtA.fdv_usd);
  report.sources.fdv = cgCoin?.market_data
    ? 'CoinGecko market_data.fully_diluted_valuation.usd'
    : 'GeckoTerminal token fdv_usd';
  report.marketCap = num(md.market_cap?.usd) ?? num(gtA.market_cap_usd);
  report.sources.marketCap = cgCoin?.market_data
    ? 'CoinGecko market_data.market_cap.usd'
    : 'GeckoTerminal token market_cap_usd';
  report.circulatingSupply = num(md.circulating_supply);
  report.marketCapRank = num(cgCoin?.market_cap_rank);

  // ---- Top pool (GeckoTerminal) ---------------------------------------
  let topPool = null;
  const topPoolIds = gtToken?.relationships?.top_pools?.data || [];
  if (topPoolIds.length) {
    const poolId = String(topPoolIds[0].id).replace(/^solana_/, '');
    const pool = await gt.pool(poolId);
    const pa = pool?.attributes;
    if (pa) {
      const buys = num(pa.transactions?.h24?.buys);
      const sells = num(pa.transactions?.h24?.sells);
      topPool = {
        address: pa.address,
        name: pa.name,
        createdAt: pa.pool_created_at || null,
        reserveUsd: num(pa.reserve_in_usd),
        volume24h: num(pa.volume_usd?.h24),
        priceChange24h: num(pa.price_change_percentage?.h24),
        fdvUsd: num(pa.fdv_usd),
        txns24h: buys != null || sells != null ? (buys || 0) + (sells || 0) : null,
      };
      report.sources.topPool = 'GeckoTerminal pool detail (Data by CoinGecko API)';
    }
  }
  report.topPool = topPool;
  report.liquidityUsd = topPool?.reserveUsd ?? null;
  if (report.liquidityUsd != null) {
    report.sources.liquidityUsd = 'GeckoTerminal top pool reserve_in_usd';
  }

  // ---- DexScreener fallback (liquidity / pool age / price change) -----
  if (report.liquidityUsd == null || !topPool?.createdAt || report.priceChange24h == null) {
    let pairs = [];
    try {
      pairs = await ds.pairsByToken(address);
    } catch (e) {
      // A failed fallback is a visible data gap, not a silent empty:
      // the liquidity / pool-age / price-change fields it would have
      // filled stay null, and the reason is recorded here.
      report.missing.push(`DexScreener fallback unavailable: ${e.message}`);
    }
    const best = [...pairs].sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
    if (best) {
      if (report.liquidityUsd == null && num(best.liquidity?.usd) != null) {
        report.liquidityUsd = num(best.liquidity.usd);
        report.sources.liquidityUsd = 'DexScreener best-pair liquidity.usd (fallback)';
      }
      if (!topPool?.createdAt && best.pairCreatedAt) {
        topPool = topPool || {};
        topPool.createdAt = new Date(best.pairCreatedAt).toISOString();
        topPool.name = topPool.name || `${best.baseToken?.symbol}/${best.quoteToken?.symbol}`;
        topPool.address = topPool.address || best.pairAddress;
        report.topPool = topPool;
        report.sources.topPool = (report.sources.topPool || '') + ' + DexScreener pairCreatedAt (fallback)';
      }
      if (report.priceChange24h == null && num(best.priceChange?.h24) != null) {
        report.priceChange24h = num(best.priceChange.h24);
        report.sources.priceChange24h = 'DexScreener pair priceChange.h24 (fallback)';
      }
      if (report.volume24h == null && num(best.volume?.h24) != null) {
        report.volume24h = num(best.volume.h24);
        report.sources.volume24h = 'DexScreener pair volume.h24 (fallback)';
      }
    }
  }
  report.poolAgeDays =
    topPool?.createdAt != null
      ? (Date.now() - new Date(topPool.createdAt).getTime()) / 86400000
      : null;

  // ---- On-chain: supply + mint / freeze authorities -------------------
  // BROWSER BUILD: one PublicNode getAccountInfo call supplies BOTH.
  // The 82-byte mint data carries raw supply (u64, offset 36) and
  // decimals (offset 44), so totalSupply is computed from the parsed
  // mint with BigInt math (uiAmountFromRaw) — getTokenSupply is never
  // called (PublicNode rejects it from browsers). If this one call
  // fails, BOTH the supply and the authorities are unavailable and
  // recorded in `missing`; the market data above still renders.
  try {
    const mint = await rpc.getMintAccount(address);
    const parsed = mint ? parseMintAuthorities(mint.data) : null;
    // A non-mint account (wrong owner, or never initialized) would parse
    // into garbage authorities — verify it is an initialized SPL Token /
    // Token-2022 mint before trusting the parsed bytes.
    if (parsed && (!TOKEN_PROGRAMS.has(mint.owner) || !parsed.initialized)) {
      report.authorities = {
        available: false,
        reason: 'account is not an initialized SPL Token / Token-2022 mint',
      };
      report.missing.push('Solana mint account: not an initialized SPL Token / Token-2022 mint — supply and authorities unavailable');
    } else if (parsed) {
      report.totalSupply = uiAmountFromRaw(parsed.supply, parsed.decimals);
      // Keep the mint's decimals when GeckoTerminal gave none.
      report.decimals = report.decimals ?? num(parsed.decimals);
      report.sources.totalSupply =
        'Solana RPC getAccountInfo (mint account supply, parsed on-chain)';
      report.authorities = {
        available: true,
        mintRevoked: !parsed.mintAuthorityPresent,
        // parseMintAuthorities already returns base58 strings — do NOT
        // re-encode them (Buffer.from(addr, 'hex') destroys a base58
        // address: it stops at the first non-hex char, e.g. 'Dez...' ->
        // 1 byte 0xDE -> "4q").
        mintAuthority: parsed.mintAuthorityPresent ? parsed.mintAuthority : null,
        freezeRevoked: !parsed.freezeAuthorityPresent,
        freezeAuthority: parsed.freezeAuthorityPresent ? parsed.freezeAuthority : null,
      };
      report.sources.authorities =
        'Solana RPC getAccountInfo (mint account, parsed on-chain)';
    } else {
      report.authorities = { available: false, reason: 'mint account not returned' };
      report.missing.push('Solana getAccountInfo: mint account not returned — supply and authorities unavailable');
    }
  } catch (e) {
    // callOne already scrubs, but scrub again here so no provider
    // error text (which may echo a keyed URL) can ever reach
    // report.missing / the memo through this path.
    const msg = scrubRpcError(e.message, rpc.customRpcUrl || '');
    report.authorities = { available: false, reason: msg };
    report.missing.push(`Solana getAccountInfo: ${msg} — supply and authorities unavailable`);
  }
  await sleep(400);

  // ---- On-chain: holder concentration (best effort) --------------------
  // getLargestAccounts never throws on network failure: it retries 3x
  // with backoff inside solana.js and returns { unavailable: true,
  // reason } instead, so no try/catch is needed here — a failed lookup
  // degrades to "holders data unavailable" rather than killing the run.
  const largest = await rpc.getLargestAccounts(address);
  // Prefer uiAmountString: the RPC is deprecating uiAmount and some
  // nodes return null for it. num(null) is 0, so a plain num() call
  // would silently turn a missing balance into a 0 balance — a 0%
  // top-10 share that is not real data. holderAmt therefore preserves
  // null (raw == null -> null) so the all-present check below can
  // tell a missing balance apart from a real zero balance.
  const holderAmt = (a) => {
    const raw = a.uiAmountString ?? a.uiAmount;
    return raw == null ? null : num(raw);
  };
  let top10Amount = 0;
  if (!largest.unavailable && largest.accounts.length && report.totalSupply) {
    // A null balance in ANY of the top 10 means the sum is incomplete:
    // adding the rest anyway would understate the share (e.g. 5 of 10
    // null -> 5% instead of the true share) and award holder points
    // for a partial picture. All-or-nothing: if any balance is null,
    // the whole holder group is unavailable (top10Amount stays 0 and
    // the unavailable branch below takes over).
    const top10 = largest.accounts.slice(0, 10);
    const amts = top10.map(holderAmt);
    const allPresent = amts.length > 0 && amts.every((v) => v != null);
    top10Amount = allPresent ? amts.reduce((s, v) => s + v, 0) : 0;
  }
  if (top10Amount > 0) {
    const top10 = largest.accounts.slice(0, 10);
    report.holders = {
      available: true,
      top10SharePct: (top10Amount / report.totalSupply) * 100,
      top10: top10.map((a) => ({
        address: a.address,
        uiAmount: holderAmt(a),
        sharePct: ((holderAmt(a) || 0) / report.totalSupply) * 100,
      })),
    };
    report.sources.holders = 'Solana RPC getTokenLargestAccounts (custom RPC) + getAccountInfo (supply)';
  } else {
    // Distinguish the cause: if getAccountInfo failed, totalSupply is
    // empty and the top-10 share cannot be computed even when the
    // largest-account data itself came back. If the accounts came back
    // but every balance read as zero, the amounts did not come back
    // (e.g. uiAmount deprecated to null) — that is missing data, not a
    // 0% concentration. Reporting either as "no largest-account data
    // returned" would mislead, so name the real failure instead.
    // In the browser build the common case is different again: with no
    // custom RPC supplied, getLargestAccounts is never attempted and
    // reports unavailable with that reason — the memo then tells the
    // visitor the holder check is an optional input away.
    const balancesNull =
      !largest.unavailable && largest.accounts.length > 0 && !!report.totalSupply;
    const supplyMissing = !report.totalSupply && !largest.unavailable;
    const reason = largest.unavailable
      ? largest.reason
      : balancesNull
        ? 'largest-account balances unavailable (uiAmount/uiAmountString null), so the top-10 share cannot be computed'
        : supplyMissing
          ? 'total supply unavailable (getAccountInfo failed), so the top-10 share cannot be computed'
          : 'no largest-account data returned';
    report.holders = {
      available: false,
      reason,
    };
    report.missing.push(
      largest.unavailable
        ? `Holder concentration unavailable — ${largest.reason}`
        : balancesNull
          ? 'Holder concentration unavailable — largest-account balances came back null, so the top-10 share cannot be computed'
          : supplyMissing
            ? 'Holder concentration unavailable — total supply lookup (getAccountInfo) failed, so the top-10 share cannot be computed'
            : 'Holder concentration unavailable — no largest-account data returned',
    );
  }

  return report;
}
