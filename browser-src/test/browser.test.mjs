// Test harness for the browser port — runs under Node with a mocked
// global fetch. It does NOT hit the network: every external call is
// answered from canned fixtures, so this verifies the module logic
// (mint parsing, supply math, holder gating, endpoint selection),
// not live CORS behaviour. A real-browser / GitHub Pages retest is
// still needed (see README.md).
//
//   node test/browser.test.mjs
//
// Scenarios (BONK: DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263):
//   (a) getAccountInfo returns a hand-built 82-byte mint — check
//       supply / decimals / authorities parse correctly.
//   (b) No custom RPC -> holders unavailable, report still completes
//       with market data; getTokenLargestAccounts is never called.
//   (c) Custom RPC supplied -> getTokenLargestAccounts is called on
//       that URL only, and the top-10 share is computed.
//   Plus: getTokenSupply and mainnet-beta are never called anywhere.

import { createClients, analyzeOne } from '../src/index.js';
import {
  parseMintAuthorities,
  uiAmountFromRaw,
  base58Encode,
  scrubRpcError,
} from '../src/solana.js';
import { fetchJSON } from '../src/http.js';
import { DexScreener } from '../src/dexscreener.js';

const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const PUBLICNODE = 'https://solana-rpc.publicnode.com';
const CUSTOM_RPC = 'https://example-custom-rpc.test';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${extra}`);
  }
}
function approx(a, b, tol = 1e-6) {
  return Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
}

// ---- Fixture: hand-built 82-byte SPL mint ----------------------------
// Layout: u32 mint_auth option | 32B mint auth | u64 supply |
// u8 decimals | u8 initialized | u32 freeze_auth option | 32B freeze auth
//   mint authority: REVOKED (option 0)
//   freeze authority: PRESENT, bytes 0x01..0x20
//   supply raw: 9285712345678901234 (u64), decimals 5
//   -> uiAmount 92857123456789.01234
const RAW_SUPPLY = 9285712345678901234n;
const DECIMALS = 5;
const FREEZE_BYTES = new Uint8Array(32);
for (let i = 0; i < 32; i++) FREEZE_BYTES[i] = i + 1;

function buildMintBytes() {
  const buf = new Uint8Array(82);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, 0, true); // mint authority option: none (revoked)
  dv.setBigUint64(36, RAW_SUPPLY, true);
  dv.setUint8(44, DECIMALS);
  dv.setUint8(45, 1); // initialized
  dv.setUint32(46, 1, true); // freeze authority option: present
  buf.set(FREEZE_BYTES, 50);
  return buf;
}
const MINT_B64 = Buffer.from(buildMintBytes()).toString('base64');
const EXPECTED_SUPPLY = 92857123456789.01234;
const EXPECTED_FREEZE = base58Encode(FREEZE_BYTES);

// ---- Fixture: market data --------------------------------------------
const GT_TOKEN = {
  data: {
    id: `solana_${BONK}`,
    attributes: {
      address: BONK,
      name: 'Bonk',
      symbol: 'BONK',
      decimals: 5,
      coingecko_coin_id: 'bonk',
      price_usd: '0.00001234',
      fdv_usd: '1146000000',
      market_cap_usd: '900000000',
      volume_usd: { h24: '45000000' },
    },
    relationships: {
      top_pools: { data: [{ id: 'solana_81nHvUo3qD8r3yGvW8fF7QmK1xYvZ9aBcDeFgHiJk' }] },
    },
  },
};
const CG_COIN = {
  id: 'bonk',
  symbol: 'bonk',
  name: 'Bonk',
  market_cap_rank: 42,
  platforms: { solana: BONK },
  market_data: {
    current_price: { usd: 0.00001234 },
    price_change_percentage_24h: 3.5,
    total_volume: { usd: 45000000 },
    fully_diluted_valuation: { usd: 1146000000 },
    market_cap: { usd: 900000000 },
    circulating_supply: 73000000000000,
  },
};
const GT_POOL = {
  data: {
    id: 'solana_81nHvUo3qD8r3yGvW8fF7QmK1xYvZ9aBcDeFgHiJk',
    attributes: {
      address: '81nHvUo3qD8r3yGvW8fF7QmK1xYvZ9aBcDeFgHiJk',
      name: 'BONK / SOL',
      pool_created_at: '2023-01-05T00:00:00Z',
      reserve_in_usd: '12000000',
      volume_usd: { h24: '40000000' },
      price_change_percentage: { h24: '3.5' },
      fdv_usd: '1146000000',
      transactions: { h24: { buys: 5000, sells: 4800 } },
    },
  },
};
// 10 largest accounts, uiAmountString summing to 30,000,000,000,000
// -> top-10 share = 30e12 / 92857123456789.01234 * 100 ≈ 32.307%
const LARGEST = Array.from({ length: 10 }, (_, i) => ({
  address: `Holder${String(i + 1).padStart(2, '0')}11111111111111111111111111111111`,
  amount: String(3000000000000),
  decimals: 5,
  uiAmount: 3000000000000,
  uiAmountString: '3000000000000',
}));
const EXPECTED_TOP10_PCT = (30000000000000 / EXPECTED_SUPPLY) * 100;

// ---- Mock fetch -------------------------------------------------------
const calls = []; // { url, method, body }
function mockResponse(json) {
  return { ok: true, status: 200, json: async () => json };
}
globalThis.fetch = async (url, opts = {}) => {
  const body = opts.body ? JSON.parse(opts.body) : null;
  calls.push({ url, method: opts.method || 'GET', rpcMethod: body?.method || null });
  if (url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/tokens/')) {
    return mockResponse(GT_TOKEN);
  }
  if (url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/pools/')) {
    return mockResponse(GT_POOL);
  }
  if (url.startsWith('https://api.coingecko.com/api/v3/coins/bonk')) {
    return mockResponse(CG_COIN);
  }
  if (url === PUBLICNODE) {
    if (body?.method === 'getAccountInfo') {
      return mockResponse({
        jsonrpc: '2.0',
        id: 1,
        result: { value: { data: [MINT_B64, 'base64'], owner: TOKEN_PROGRAM } },
      });
    }
    throw new Error(`unexpected RPC method on PublicNode: ${body?.method}`);
  }
  if (url === CUSTOM_RPC) {
    if (body?.method === 'getTokenLargestAccounts') {
      return mockResponse({ jsonrpc: '2.0', id: 1, result: { value: LARGEST } });
    }
    throw new Error(`unexpected RPC method on custom RPC: ${body?.method}`);
  }
  throw new Error(`unexpected fetch URL: ${url}`);
};

// ---- Unit checks: parsing + supply math -------------------------------
console.log('(0) parseMintAuthorities / uiAmountFromRaw');
{
  const parsed = parseMintAuthorities(buildMintBytes());
  check('mint revoked', parsed.mintAuthorityPresent === false);
  check('mint authority null', parsed.mintAuthority === null);
  check('freeze present', parsed.freezeAuthorityPresent === true);
  check('freeze authority base58', parsed.freezeAuthority === EXPECTED_FREEZE, `got ${parsed.freezeAuthority}`);
  check('supply raw string', parsed.supply === RAW_SUPPLY.toString());
  check('decimals', parsed.decimals === 5);
  check('initialized', parsed.initialized === true);
  check('short buffer -> null', parseMintAuthorities(new Uint8Array(10)) === null);
  check('uiAmountFromRaw exact', approx(uiAmountFromRaw(RAW_SUPPLY.toString(), 5), EXPECTED_SUPPLY, 1e-9), `got ${uiAmountFromRaw(RAW_SUPPLY.toString(), 5)}`);
  check('uiAmountFromRaw whole', uiAmountFromRaw('1000000', 6) === 1);
  check('uiAmountFromRaw zero-decimals', uiAmountFromRaw('42', 0) === 42);
}

// ---- (a)+(b) No custom RPC --------------------------------------------
console.log('\n(a)+(b) analyzeOne(BONK), no custom RPC');
{
  calls.length = 0;
  const clients = createClients();
  const { report, score } = await analyzeOne(BONK, clients);

  check('address resolved', report.address === BONK);
  check('name/symbol', report.name === 'Bonk' && report.symbol === 'BONK');
  check('totalSupply from mint', approx(report.totalSupply, EXPECTED_SUPPLY, 1e-9), `got ${report.totalSupply}`);
  check('decimals from mint', report.decimals === 5);
  check('totalSupply source is getAccountInfo', report.sources.totalSupply?.includes('getAccountInfo') === true, `got ${report.sources.totalSupply}`);
  check('authorities available', report.authorities?.available === true);
  check('mint revoked', report.authorities?.mintRevoked === true);
  check('freeze active', report.authorities?.freezeRevoked === false);
  check('freeze authority matches', report.authorities?.freezeAuthority === EXPECTED_FREEZE);
  check('market data present', report.priceUsd === 0.00001234 && report.volume24h === 45000000);
  check('liquidity present', report.liquidityUsd === 12000000);
  check('holders unavailable', report.holders?.available === false);
  check('holders reason names custom RPC', report.holders?.reason?.includes('custom RPC') === true, `got ${report.holders?.reason}`);
  check('score computed', Number.isFinite(score.normalized) && score.normalized > 0, `got ${score.normalized}`);
  check('holders excluded from score', score.components.find((c) => c.key === 'holders')?.available === false);
  check('completeness 4/5', score.completeness.available === 4 && score.completeness.total === 5, `got ${score.completeness.available}/${score.completeness.total}`);
  check('completeness missing holders', score.completeness.missing.includes('Holder concentration'));
  check('band carries INCOMPLETE DATA', score.bandLabel.includes('(INCOMPLETE DATA)'), `got ${score.bandLabel}`);

  const rpcCalls = calls.filter((c) => c.rpcMethod);
  check('getAccountInfo went to PublicNode only', rpcCalls.filter((c) => c.rpcMethod === 'getAccountInfo').every((c) => c.url === PUBLICNODE) && rpcCalls.some((c) => c.rpcMethod === 'getAccountInfo'));
  check('getTokenLargestAccounts NEVER called', !rpcCalls.some((c) => c.rpcMethod === 'getTokenLargestAccounts'));
  check('getTokenSupply NEVER called', !rpcCalls.some((c) => c.rpcMethod === 'getTokenSupply'));
  check('mainnet-beta NEVER called', !calls.some((c) => c.url.includes('mainnet-beta')));
}

// ---- (c) Custom RPC supplied ------------------------------------------
console.log('\n(c) analyzeOne(BONK), custom RPC supplied');
{
  calls.length = 0;
  const clients = createClients({ customRpcUrl: CUSTOM_RPC });
  const { report, score } = await analyzeOne(BONK, clients);

  check('holders available', report.holders?.available === true);
  check('top-10 share', approx(report.holders?.top10SharePct, EXPECTED_TOP10_PCT, 1e-6), `got ${report.holders?.top10SharePct}, expected ${EXPECTED_TOP10_PCT}`);
  check('top10 rows = 10', report.holders?.top10?.length === 10);
  check('holders source names custom RPC', report.sources.holders?.includes('custom RPC') === true, `got ${report.sources.holders}`);
  check('holders scored', score.components.find((c) => c.key === 'holders')?.available === true);
  check('completeness 5/5', score.completeness.available === 5, `got ${score.completeness.available}/5`);

  const largestCalls = calls.filter((c) => c.rpcMethod === 'getTokenLargestAccounts');
  check('getTokenLargestAccounts called once', largestCalls.length === 1, `got ${largestCalls.length}`);
  check('... on the custom URL only', largestCalls.every((c) => c.url === CUSTOM_RPC));
  check('getAccountInfo still on PublicNode', calls.filter((c) => c.rpcMethod === 'getAccountInfo').every((c) => c.url === PUBLICNODE));
  check('getTokenSupply NEVER called', !calls.some((c) => c.rpcMethod === 'getTokenSupply'));
  check('mainnet-beta NEVER called', !calls.some((c) => c.url.includes('mainnet-beta')));
}

// ---- (d) getAccountInfo failure degrades gracefully -------------------
console.log('\n(d) getAccountInfo fails -> market data still renders');
{
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (url === PUBLICNODE && body?.method === 'getAccountInfo') {
      return { ok: false, status: 503, json: async () => ({}) };
    }
    return realFetch(url, opts);
  };
  calls.length = 0;
  const clients = createClients();
  const { report, score } = await analyzeOne(BONK, clients);
  globalThis.fetch = realFetch;

  check('authorities unavailable', report.authorities?.available === false);
  check('totalSupply null', report.totalSupply == null);
  check('missing records getAccountInfo', report.missing.some((m) => m.includes('getAccountInfo')));
  check('market data still present', report.priceUsd === 0.00001234 && report.liquidityUsd === 12000000);
  check('score still computed', Number.isFinite(score.normalized));
  check('completeness missing authorities', score.completeness.missing.includes('Authorities'));
}

// ---- (e) Custom RPC error echoing the keyed URL must be scrubbed -----
console.log('\n(e) provider error echoing the custom RPC URL is scrubbed');
{
  check('scrub strips a keyed URL whole', scrubRpcError('Invalid API key at https://example-custom-rpc.test/SECRETKEY', CUSTOM_RPC) === 'Invalid API key at [address hidden]');
  check('scrub strips any URL', scrubRpcError('see https://evil.test/x?k=1', '') === 'see [address hidden]');
  check('scrub leaves clean text alone', scrubRpcError('request blocked', CUSTOM_RPC) === 'request blocked');
  // Claude's 6 leak variants (plus normal / empty cases): the key
  // must not survive as a bare host, a lone path segment, a query
  // value, a wss:// URL, or on its own.
  {
    const custom1 = 'https://mainnet.example-rpc.com/v2/KEY123456';
    check('scrub: bare host without scheme', scrubRpcError('Failed at mainnet.example-rpc.com/v2/KEY123456', custom1) === 'Failed at [address hidden]');
    check('scrub: lone key on its own', scrubRpcError('Invalid API key KEY123456', custom1) === 'Invalid API key [address hidden]');
    const custom2 = 'https://example-custom-rpc.test/?api_key=Qwerty98765';
    check('scrub: query-param value alone', scrubRpcError('bad key Qwerty98765', custom2) === 'bad key [address hidden]');
    const custom3 = 'wss://example-custom-rpc.test/v2/SECRETKEY123';
    check('scrub: wss:// URL whole', scrubRpcError('connect wss://example-custom-rpc.test/v2/SECRETKEY123 failed', custom3) === 'connect [address hidden] failed');
    check('scrub: normal text untouched', scrubRpcError('mint authority revoked', custom1) === 'mint authority revoked');
    check('scrub: empty string', scrubRpcError('', custom1) === '');
    check('scrub: null -> empty', scrubRpcError(null, custom1) === '');
    check('scrub: no custom, clean text', scrubRpcError('request blocked', '') === 'request blocked');
  }

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (url.startsWith(CUSTOM_RPC) && body?.method === 'getTokenLargestAccounts') {
      return mockResponse({
        jsonrpc: '2.0', id: 1,
        error: { code: -32000, message: `Invalid API key at ${CUSTOM_RPC}/SECRETKEY` },
      });
    }
    return realFetch(url, opts);
  };
  const clients = createClients({ customRpcUrl: `${CUSTOM_RPC}/SECRETKEY` });
  const { report } = await analyzeOne(BONK, clients);
  globalThis.fetch = realFetch;

  check('holders unavailable after RPC error', report.holders?.available === false);
  check('holder reason hides the keyed URL', !report.holders?.reason?.includes('SECRETKEY') && !report.holders?.reason?.includes('example-custom-rpc'), `got ${report.holders?.reason}`);
  check('holder reason hides the URL', report.holders?.reason?.includes('[address hidden]') === true, `got ${report.holders?.reason}`);
  check('missing never carries the keyed URL', !report.missing.some((m) => m.includes('SECRETKEY') || m.includes('example-custom-rpc')));
}

// ---- (f) DexScreener failure is a visible data gap, not silent -------
console.log('\n(f) DexScreener failure is recorded in missing');
{
  const realFetch = globalThis.fetch;
  let dsCalls = 0;
  globalThis.fetch = async (url, opts = {}) => {
    if (url.startsWith('https://api.dexscreener.com/')) {
      dsCalls++;
      throw new TypeError('Failed to fetch');
    }
    // No top pool, so the DexScreener fallback is actually attempted.
    if (url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/tokens/')) {
      const noPool = JSON.parse(JSON.stringify(GT_TOKEN));
      noPool.data.relationships.top_pools.data = [];
      return mockResponse(noPool);
    }
    return realFetch(url, opts);
  };
  const { report } = await analyzeOne(BONK, createClients());
  globalThis.fetch = realFetch;

  check('DexScreener was attempted', dsCalls === 1, `got ${dsCalls}`);
  check('DexScreener failure recorded in missing', report.missing.some((m) => m.includes('DexScreener')), `got ${JSON.stringify(report.missing)}`);
  check('liquidity stays null, not invented', report.liquidityUsd == null);

  // Unit: pairsByToken throws instead of silently returning [].
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  let threw = false;
  try { await new DexScreener().pairsByToken(BONK); } catch { threw = true; }
  globalThis.fetch = realFetch;
  check('pairsByToken throws on failure', threw);
}

// ---- (g) fetchJSON: TypeError (incl. CORS) fails fast, no retry ------
console.log('\n(g) fetchJSON does not retry network failures');
{
  const realFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => { attempts++; throw new TypeError('Failed to fetch'); };
  let threw = false;
  try { await fetchJSON('https://example.test/x', { retries: 3 }); } catch (e) { threw = e.name === 'TypeError'; }
  globalThis.fetch = realFetch;
  check('TypeError throws after 1 attempt, not 4', threw && attempts === 1, `attempts=${attempts}`);

  attempts = 0;
  globalThis.fetch = async () => { attempts++; return { ok: false, status: 404, json: async () => ({}) }; };
  threw = false;
  try { await fetchJSON('https://example.test/x', { retries: 3 }); } catch (e) { threw = /HTTP 404/.test(e.message); }
  globalThis.fetch = realFetch;
  check('HTTP 404 throws after 1 attempt, not 4', threw && attempts === 1, `attempts=${attempts}`);

  attempts = 0;
  globalThis.fetch = async () => { attempts++; return { ok: false, status: 429, json: async () => ({}) }; };
  threw = false;
  try { await fetchJSON('https://example.test/x', { retries: 2, timeoutMs: 1000 }); } catch (e) { threw = /HTTP 429/.test(e.message); }
  globalThis.fetch = realFetch;
  check('HTTP 429 still retries (3 attempts)', threw && attempts === 3, `attempts=${attempts}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
