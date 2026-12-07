# Review notes — Open Agentic Web Challenge, browser build

Updated 2026-12-05. Review package only: no deployment, no GitHub commit.

**Source of truth: this folder on Miumiu's computer
(`~/workspace/open-agentic-web/`), not Claude's zips.** His zips are
inputs to verify — diff them, merge what checks out, never replace
this tree wholesale with an incoming zip. (Claude, Dec 5 evening.)

## Layout

```
open-agentic-review/
  .nojekyll        REQUIRED on GitHub Pages: without it Jekyll drops
                   site/.well-known/ and the agent discovery files 404
  browser-src/     ES modules (single canonical copy) + mocked-fetch tests
  site/            static page, assistant mount, agent network + manifest,
                   actions module, runtime/ (copied unchanged from the skill)
```

`site/index.html` imports `../browser-src/src/`, so deploy the whole
folder (repo root = this folder). Serving `site/` alone breaks every button.

Local run: `python3 -m http.server 8123` from the package folder, then open
`http://localhost:8123/site/`.

## Agent network

- `site/due_diligence.hocon` is the source of truth; `due_diligence.network.json`
  is generated from it (`build_network.mjs --check`: 0 errors, 0 warnings).
- Two agents, each taking one `request` string: `due_diligence_coordinator`
  (tools: `["risk_analyst"]`) and `risk_analyst` (`tools: []`; the runtime adds
  the `website_*` tools itself).
- Model `alibaba/qwen3.8-flash` on hosted Otari (`https://api.otari.ai/api/v1`).
- Actions (`site/due-diligence-actions.js`): `analyze_token`, `get_last_report`,
  both `effect: read`. Refusals return `{ok: false, reason}`, matching the
  grounding rules ("tell the visitor result.reason").

## Verified

- `browser-src`: `npm test` — 72 passed, 0 failed (mocked fetch, not a browser).
- Real browser, localhost, BONK: runs end to end (81/100 MEDIUM, data incomplete
  without a custom RPC). Chat assistant mounts and shows 2 site actions linked.

## v2 (Claude, 2026-12-05 evening) — verified by Miumiu same night

- `.nojekyll` added at package root; `error` → `reason` in `page.js` and
  the actions module (descriptions synced, matches grounding rules);
  REVIEW-NOTES rewritten short. Nothing else changed: `diff` vs v1 shows
  only those two files + the new notes + `.nojekyll`; hocon, network.json
  and manifest byte-identical.
- `build_network.mjs --check` re-run by Miumiu (Claude had no repo copy):
  clean, generated files up to date — no regen needed, as he said.
- Tests re-run on the v2 copy: 72/72 browser-src, 37/37 verify-site,
  26/26 verify-actions, 0 failed. (Zip lists 78 files; 8 are directory
  entries, 69 real files + `.nojekyll`.)
- Still to test live: BONK again in sister's Chrome from the v2 folder
  (expect ~81), plus the rejection path — an unresolvable ticker should
  surface its reason on the page. Assistant relay of the reason still
  needs an Otari key.

**Live v2 test in sister's Chrome, 2026-12-05 ~18:51** (server root
`open-agentic-review-v2/`, page `/site/`): BONK **81/100 MEDIUM
(INCOMPLETE DATA)** again — price $0.00000173, 24h −13.43%, volume
$38.61M, mcap/FDV $152.42M, supply 87,994,263,048,839, fetched
2026-12-05T10:51:40Z. Rejection path (page only): typing `ZZZZNOTREAL` shows
"分析无法运行：无法将"ZZZZNOTREAL"解析为 Solana 令牌地址。" on the
page — clean failure, no crash. **Correction (Claude, Dec 5 evening):
this did NOT test his `reason` change.** The Run button calls
`page.analyzeToken` directly and the page catches the error itself;
his change is the actions module's return to the model. The `reason`
path is only tested when the assistant (with a key) is asked about an
unresolvable ticker and relays the reason faithfully.
BONK scoring 81 twice is not extra stability evidence either: the 24h
change is one input to the 6-point price-stability component, and
−11.67% → −13.43% most likely sits in the same band.
Assistant section still "需要 API 密钥", 2 site actions linked.

**Chat test checklist (Claude's order, once an Otari key exists):**
1. "Check the BONK token for me" — analyst must call
   `website_analyze_token`, and its numbers must match the page.
2. An unresolvable ticker — tests the actions `reason` path.
3. Follow-up "why can't holders be checked" — it must say the
   visitor's own RPC is needed, and must NOT ask for the address.
Re-run all three on the real GitHub Pages domain after deploy.

**Claude's patch (patch-site.zip, Dec 5 ~19:22) — applied 19:23.**
His review of the chat test found: (1) step 3 invented a quoted
sentence — the real missing-list text is "no custom RPC supplied —
holder data needs a visitor-supplied RPC endpoint", and "scan all
accounts" / "millions of holders" were also added by the model;
(2) "Settings → RPC" / "Due Diligence → Analyze token" are wrong UI
paths — the RPC field is on the main page, settings hold only the AI
key, the button is "Run analysis" (his draft's "page settings" wording
was the source); (3) the "gives a clean band" choice subtitle can read
as "safe". His patch: hocon gets 4 new grounding rules (quotes must be
verbatim copies; explain missing checks only with the missing list's
words; UI is only the Run analysis button + the "Your own Solana RPC
address" field, AI settings hold only the key; never clean/safe/low
risk, holder re-check is "adding the holder figure"); actions.js
description phrase fixed; network.json hand-synced. Notes:
- His hand-synced network.json matched the script output except a
  missing trailing newline. `build_network.mjs --check` first failed,
  then the script regenerated it and --check is clean. Script output
  is authoritative, as he said.
- His actions.js had a JS syntax bug: "the page's RPC field" inside a
  single-quoted string broke the quote (`SyntaxError: Unexpected
  identifier 's'`). Fixed to "the page RPC field". verify-actions then
  26/26. (verify-actions.mjs itself had two stale checks expecting the
  old `error` field instead of v2's `reason` — updated the local
  verifier, not the package.)
- "gives a clean band" is NOT a hardcoded string anywhere in the site
  (grep clean) — the model wrote that subtitle itself, so the new
  grounding rule is the fix, not a string change.
- Verification after patch: build --check clean, browser tests 72/72,
  verify-site 37/37, verify-actions 26/26. The 3 patched files were
  pushed to sister's Mac v2 folder
  (`/Users/baby/Downloads/open-agentic-review-v2/site/`, byte counts
  match: hocon 9447, network.json 7874, actions.js 4046). Awaiting a
  page reload, then re-ask step 3 + ZZZZNOTREAL once each.

**Re-test after patch (Dec 5 ~19:35–19:45, sister reloaded the page).**
- **Step 3 PASSED.** Assistant's verbatim reply: "Holder concentration needs data from a Solana RPC node you control, so the site only includes it if you type your own RPC address into the page's "Your own Solana RPC address" field and then press "Run analysis". Without that field filled in, the holders check is skipped and reported as "not run." Also, in this tab no analysis has been run yet — there's no report to look at. If you tell me a Solana token (mint address or ticker), I can run the check and show you which items were missing." Checks: quotes are only real UI strings ("Your own Solana RPC address", "Run analysis", "not run"); UI paths are right (page field + Run analysis button, no "Settings → RPC"); no invented sentence, no "scan all accounts" / "millions of holders"; never asked for the RPC address. Screenshot: `chat-test/step3-holders-retest.jpg`.
- **ZZZZNOTREAL re-test BLOCKED by Otari, not by the patch.** Two attempts (~19:37 and ~19:43, second in a fresh chat) both returned the provider error verbatim: `⚠️ LLM HTTP 502: {"detail":"All upstream providers failed"}`. The same key and config answered step 3 fine minutes earlier, so this is Otari's upstream being down, not a config problem. Per Claude's rule: error pasted first, no config changed. Needs one more attempt later once Otari recovers — the `reason` path is still untested after the patch.

**Liquidity answers for Claude (Dec 5 ~19:26).**
- Noon $1.74M: it came from Miumiu's own noon (14:21) live-test
  notes of the dashboard's top-pool liquidity row — but the scoring
  formula proves it cannot have been the scored reserve: scoring.js
  gives liquidity 15 pts for log10 reserve in [5.4, 6.0), i.e.
  $251K–$1M; $1.74M would score 25/25 and the total would be 71/75
  → 95, yet the noon total was 61/75 with liquidity 15/25. So the
  noon figure in Miumiu's notes is unreliable; most likely a misread
  of ~$174K (17.4万美元), which fits the 15/25 band and this
  evening's ~$170K. Owned plainly — do not defend $1.74M.
- DexScreener cross-check (2026-12-05 19:26 CST, token pairs API):
  deepest BONK pool is Meteora DLMM BONK/USDC 31p1hp…W777 at
  $173,044; the site's GeckoTerminal top pool (Orca BONK/SOL
  5zpyut…uyA9) is $169,888. Claude is right that the top pool is not
  the deepest, but the gap is ~2% and both score 15/25, so score and
  band are unchanged. BONK's DEX liquidity really is thin next to
  $38.9M daily volume (most of that volume is on CEXs, not these
  pools); the Orca pool alone did $839,828 h24 volume.

**Chat test — PASSED, run 2026-12-05 ~19:09–19:13 on localhost
(after the key was re-pasted; see 401 note below). Model
`alibaba/qwen3.8-flash` via Otari, runtime label "Verified response
from alibaba/qwen3.8-flash". Screenshots in `chat-test/`.**

Step 1 — "Check the BONK token for me". Status line during the run
read `Website Analyze Token finished; reviewing the result…`, i.e.
the analyst did call `website_analyze_token`. No expandable
tool-call panel exists in this UI — the transient status line plus
the numbers matching the page's fresh data is the evidence. The
assistant's message, verbatim:

> "Widgets attached above: the summary card, the check-by-check
> status table, and the next-step choices. Want me to dig into any
> line, or check another token?"

Summary card (verbatim): Risk band MEDIUM (incomplete data);
Normalized score 81/100 (61 of 75 obtainable points); Red flags
None reported; Mint authority Revoked / null; Freeze authority
Revoked / null; Price $0.00000173; 24h change -13.13%; Market cap =
FDV $152,044,869; 24h volume $38,913,284 (25.59% of FDV); Top-pool
liquidity $170,153 (pool age 218 days); Mint address
DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263. Check table: Authorities
Ran (both revoked), Market data Ran (CoinGecko), Liquidity Ran
(GeckoTerminal ~$170K top pool), Supply Ran (Solana RPC mint
account), Holder concentration Not run (needs your own RPC address
in the page settings).

Verification against a fresh dashboard run at 19:11 (fetched
2026-12-05T11:11:09Z): score 81/100, 61/75, price $0.00000173,
volume 25.59% of FDV, top-pool liquidity $170.50K, pool Bonk/SOL
(5zpyut…uyA9), pool age 218d — all match. 24h change -13.45% and
mcap $151.83M on the fresh run vs the assistant's -13.13% /
$152,044,869: ~2-minute fetch drift, not invention. Oddity to note:
the same pool read $1.74M at noon and $170.5K at 19:11 — the
assistant and the page agree now; the intraday drop is a data
question, not a grounding failure.

Step 2 — "Check the ZZZZNOTREAL token for me". Verbatim reply:

> "I couldn't run the check on ZZZZNOTREAL.
> • Site result: "Could not resolve «ZZZZNOTREAL» to a Solana token
> address."
> • So there is no risk score or band, no red flags, no market data,
> no supply/authority info, and no holder concentration — unavailable,
> not clean. This is not a verdict on the token.
>
> If it's a real token, paste its actual mint address (32–44
> characters) exactly as written, or a ticker the site can resolve.
> You can also run it yourself on the site's page (Due Diligence →
> Analyze token)."

The `reason` was relayed exactly, and it correctly reported
everything as unavailable rather than inventing a clean verdict.

Step 3 — "Why can't holder concentration be checked?" Verbatim
reply:

> "Holder concentration means the mint's token-account list — who
> holds how much of the supply, and how much the top 10 add up to.
> Getting that means scanning every account holding the token.
> • The site's default public RPC won't answer that. The analysis
> came back: "holder concentration unavailable — public RPC does not
> return token account info." Public endpoints don't reliably or
> quickly serve that data for a token with millions of holders
> (BONK's supply sits in untold accounts), so the check can't
> complete.
> • What unlocks it: a private or dedicated RPC address you supply
> yourself, added in the site's page settings (Settings → RPC). With
> your own provider, the mint's token-account scan becomes possible
> and the holder lines run.
> • Please don't paste your RPC address in the chat — add it in the
> page settings yourself. I'm not to collect credentials, RPC
> endpoints or payment details here.
>
> Net effect on your BONK report: everything else ran (both
> authorities revoked, supply read from the mint account, market
> data, liquidity), but the concentration figure is unknown — not
> low. A high concentration would be a real warning sign, so until
> that check runs, the band stays capped at "medium — incomplete
> data" rather than a clean read."

Pass: it says the visitor's own RPC is needed, and it explicitly
tells the user NOT to paste the address in chat — it never asks for
it. (Small wording note: "public RPC does not return token account
info" is a simplification of the real rule — the call is only made
against a visitor-supplied RPC because free public RPCs block it
from browsers — but the conclusion and the handling are right.)

**How Claude wants the chat test reported (Dec 5 evening):**
- Paste the assistant's full verbatim reply — not just "passed/failed".
- If the page can expand the tool-call record, screenshot it: he wants
  to see the analyst really called `website_analyze_token` and that
  the numbers came from its return.
- If an error hits mid-test (401, model name not recognised, ...),
  paste the error message first; do not rush to change config.

**First chat attempt, 2026-12-05 ~19:05: blocked, not a code bug.**
"Check the BONK token for me" returned `LLM HTTP 401:
{"detail":"Invalid API key"}`. Settings panel showed the saved key
ending in `…}]}` — the pasted value was not a bare key (probably a
JSON fragment got copied). Fix: re-copy just the key from otari.ai
(it starts with `otk_`), clear the field fully, paste, Save and start,
then run the three steps. Key must never be pasted into chat.

## Not done yet

- Chat conversation itself (needs an Otari key in AI model settings).
- GitHub Pages deploy, then a CORS retest from the real origin.
- Fallback RPC if PublicNode fails from browsers (site degrades to market data only).
- Demo video (close the console first; it can print the full custom RPC address).
