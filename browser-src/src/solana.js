// Solana JSON-RPC client — BROWSER BUILD (ES modules, no Node APIs).
// Read-only calls only. No wallet, no signing, no SOL. Used for:
//   - getAccountInfo        -> mint account -> mint & freeze authorities
//                              AND total supply / decimals (parsed from
//                              the 82-byte mint data, see below)
//   - getTokenLargestAccounts -> top-holder concentration, ONLY when
//                              the visitor supplies their own RPC URL.
//
// What is intentionally NOT called in this build:
//   - getTokenSupply: PublicNode rejects it from the browser (-32602,
//     "indexed request needs a personal token"). The mint account's
//     82-byte data already carries raw supply (u64) + decimals, so
//     supply is derived from getAccountInfo instead — one call.
//   - api.mainnet-beta.solana.com: it returns HTTP 403 from browsers
//     (Origin-based blocking). It is NOT tried as a fallback here.
//     PublicNode (https://solana-rpc.publicnode.com) is the only
//     built-in endpoint, used for getAccountInfo only.
//   - getTokenLargestAccounts against any built-in endpoint: free
//     public RPCs block it from browsers. It is only attempted against
//     a visitor-supplied custom RPC URL (see getLargestAccounts).

import { sleep } from './http.js';

// Scrub a visitor-supplied RPC URL (which may contain a secret key)
// out of any error text before that text can reach a report, memo or
// page: some providers echo the full request URL back inside their
// error message (e.g. "Invalid API key at https://…/SECRETKEY").
// Strip any URL with a scheme first (whole thing, path included), then
// strip the visitor's own address's pieces when they appear on their
// own (bare host, lone key, query value, wss:// address).
// The built-in PublicNode URL is public and contains no secret, but
// the same pass keeps provider error text from leaking addresses.
export function scrubRpcError(s, custom = '') {
  let out = String(s ?? '');
  // 1) Any URL with a scheme (http/https/ws/wss/...), whole thing gone.
  out = out.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[address hidden]');
  // 2) Pieces of the visitor's own address, so they are scrubbed even
  //    when they appear on their own: bare host without a scheme, a
  //    lone key in a path segment or query value, a wss:// address,
  //    or just the key itself. Longest pieces first so a short piece
  //    cannot cut a longer one in half.
  if (custom) {
    const pieces = new Set([custom, custom.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')]);
    try {
      const u = new URL(custom);
      pieces.add(u.host);
      for (const seg of u.pathname.split('/')) if (seg.length >= 6) pieces.add(seg);
      for (const [, v] of u.searchParams) if (v.length >= 6) pieces.add(v);
      if (u.password) pieces.add(u.password);
      if (u.username && u.username.length >= 6) pieces.add(u.username);
    } catch { /* not a valid URL: the whole-string replace above already ran */ }
    for (const p of [...pieces].sort((a, b) => b.length - a.length)) {
      if (p) out = out.split(p).join('[address hidden]');
    }
  }
  return out;
}

// The only built-in RPC endpoint. Used for getAccountInfo only.
const PUBLICNODE_URL = 'https://solana-rpc.publicnode.com';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

// base58-encode a Uint8Array (same algorithm as the Node build; works
// on raw bytes, no Buffer needed).
export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = '';
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  let leading = 0;
  for (const b of bytes) {
    if (b === 0) leading++;
    else break;
  }
  return '1'.repeat(leading) + s;
}

// Decode a base64 string to a Uint8Array. `atob` is available in
// browsers and in Node >= 16, so no Buffer is needed.
export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Parse a Solana SPL mint account (82 bytes) with DataView — the exact
// same layout as the Node build (which used Buffer.readUInt32LE etc.):
//   u32 mint_authority option | 32B mint authority | u64 supply |
//   u8 decimals | u8 initialized | u32 freeze_authority option |
//   32B freeze authority
export function parseMintAuthorities(bytes) {
  if (!bytes || bytes.length < 82) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mintOpt = dv.getUint32(0, true);
  const freezeOpt = dv.getUint32(46, true);
  return {
    mintAuthorityPresent: mintOpt === 1,
    mintAuthority:
      mintOpt === 1 ? base58Encode(bytes.subarray(4, 36)) : null,
    // Raw supply as a decimal string (u64) — kept as a string so no
    // precision is lost before the BigInt conversion in analyze.js.
    supply: dv.getBigUint64(36, true).toString(),
    decimals: dv.getUint8(44),
    initialized: dv.getUint8(45) === 1,
    freezeAuthorityPresent: freezeOpt === 1,
    freezeAuthority:
      freezeOpt === 1 ? base58Encode(bytes.subarray(50, 82)) : null,
  };
}

// Convert a raw integer supply (string, u64) and decimals into a
// uiAmount-style number, using BigInt math so no precision is lost:
//   uiAmount = raw / 10^decimals, rendered as a decimal string first,
//   then Number(). (Total supplies of real tokens fit in a JS number;
//   the string step is what keeps the fractional part exact.)
export function uiAmountFromRaw(rawSupply, decimals) {
  const raw = BigInt(rawSupply);
  const divisor = 10n ** BigInt(decimals);
  const intPart = raw / divisor;
  const fracPart = raw % divisor;
  if (fracPart === 0n) return Number(intPart);
  const fracStr = fracPart.toString().padStart(decimals, '0').replace(/0+$/, '');
  return Number(`${intPart}.${fracStr}`);
}

export class SolanaRpc {
  // options.customRpcUrl: visitor-supplied JSON-RPC endpoint (optional).
  // It is the ONLY endpoint ever used for getTokenLargestAccounts.
  // When empty, holder data is unavailable — never attempted against
  // the built-in PublicNode endpoint.
  constructor({ customRpcUrl = '' } = {}) {
    this.customRpcUrl = (customRpcUrl || '').trim();
  }

  // POST one JSON-RPC call to a single URL (no endpoint fallback list:
  // mainnet-beta 403s from browsers, so trying it would only waste a
  // request and confuse the failure reason).
  async callOne(url, method, params, { timeoutMs = 25000 } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: ctrl.signal,
      });
      // Check the status before parsing JSON: a rate-limited (429) or
      // error response is often an HTML page, and res.json() on it
      // would throw a confusing parse error.
      if (!res.ok) throw new Error(this.scrub(`Solana RPC ${method}: HTTP ${res.status}`));
      const json = await res.json();
      if (json.error) {
        throw new Error(this.scrub(`Solana RPC ${method}: ${json.error.message} (code ${json.error.code})`));
      }
      return json.result;
    } catch (e) {
      // Scrub before the error leaves this client: a provider may
      // echo the request URL (with a key) inside its error text, and
      // fetch/network errors can carry the URL too.
      throw new Error(this.scrub(e.message || 'unknown RPC error'));
    } finally {
      clearTimeout(t);
    }
  }

  // Scrub with this client's custom RPC URL (empty for PublicNode
  // calls, so nothing is hidden there that needs hiding).
  scrub(s) {
    return scrubRpcError(s, this.customRpcUrl);
  }

  // Mint account via PublicNode getAccountInfo. Returns
  // { data: Uint8Array, owner } or null when the account has no data.
  // This single call supplies BOTH the authorities and the supply.
  async getMintAccount(address) {
    const r = await this.callOne(PUBLICNODE_URL, 'getAccountInfo', [
      address,
      { encoding: 'base64' },
    ]);
    const v = r?.value;
    if (!v || !v.data || !v.data[0]) return null;
    return { data: base64ToBytes(v.data[0]), owner: v.owner };
  }

  // Top holders — ONLY against the visitor's own RPC URL. With no
  // custom RPC this returns unavailable immediately without making
  // any network call: public RPCs block this method from browsers,
  // so attempting it against PublicNode would only fail.
  async getLargestAccounts(address, { attempts = 3 } = {}) {
    if (!this.customRpcUrl) {
      return {
        accounts: [],
        unavailable: true,
        reason:
          'no custom RPC supplied — holder data needs a visitor-supplied RPC endpoint (optional input on the page)',
      };
    }
    let lastErr;
    for (let i = 0; i < attempts; i++) {
      try {
        const r = await this.callOne(this.customRpcUrl, 'getTokenLargestAccounts', [address]);
        return {
          accounts: (r?.value || []).map((a) => ({
            address: a.address,
            amount: a.amount,
            decimals: a.decimals,
            uiAmount: a.uiAmount,
            // Keep the string form too: the RPC is deprecating uiAmount
            // and some nodes return null for it, while uiAmountString
            // still carries the value.
            uiAmountString: a.uiAmountString,
          })),
          unavailable: false,
        };
      } catch (e) {
        lastErr = e;
        if (i < attempts - 1) await sleep(5000 * (i + 1));
      }
    }
    return { accounts: [], unavailable: true, reason: this.scrub(lastErr?.message || 'unknown RPC error') };
  }
}
