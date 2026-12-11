---
name: vault-integration
description: Plan and reference for integrating Agent Vault (agentvault.io, by Self) into makbots through its hosted MCP server, so agents can pay x402 services from the Agent Vault wallet, place Quick checkout orders, sign in to sites and check out with the user's card without seeing it. Use when starting or continuing the Agent Vault integration.
---

# Agent Vault integration (via hosted MCP)

Researched 7 Dec 2026 from https://docs.agentvault.io (llms.txt, mcp/setup, mcp/tool-reference, dashboard/api-keys, dashboard/wallet, dashboard/destinations, reference/limits, reference/webhooks) and the live OAuth metadata. Nothing is built yet. Items marked **unverified** must be checked in Phase 0 before relying on them; docs may have changed, so re-read the tool reference before writing each tool.

## What Agent Vault is

- Lets an agent pay and sign in on ordinary websites without seeing the real card number or password. The vault (Basis Theory, PCI-DSS L1) holds cards, identity, addresses, logins; the CVV is never stored.
- The agent only gets mock tokens (`av_card_1_number_…`, `av_login_github_password_…`). The proxy types the real value into the page at fill time, after checking rules.
- **Agent card** = spending rules on a funding card: per transaction / day / week / 30 days, merchant rules, an approval threshold, pause switch.
- **Destinations**: a new site pauses a fill until the owner approves (about 15 min window).
- **Agent wallet** (preview): Celo mainnet, USDC / USDT / USAT. Pays **only x402 services sold on Buy (usebuy.ai)**, not website checkouts.
- **Quick checkout** (preview): Amazon, Walmart, Best Buy, Target, Home Depot, Lowe's, with no browser. US addresses only; the owner approves every order.
- Not Browser Use: Browser Use drives a browser; Agent Vault keeps secrets and enforces spending rules (and also drives a browser to do so).
- Does **not** require Self Agent ID. Signup is Google or email at https://app.agentvault.io/register.
- Plans: Free = 1 agent card, 5 payments per rolling 30 days, 2 live browser sessions. Plus $19/mo = 5 cards, 100 payments, daily limits, webhooks.

## Hosted MCP server: auth

- Server: `https://mcp.agentvault.io/mcp` (streamable HTTP). **OAuth only**; `av_` API keys are for the self-run MCP / SDK / REST API, not the hosted server.
- Protected resource metadata: `https://mcp.agentvault.io/.well-known/oauth-protected-resource` → auth server `https://auth.agentvault.io`.
- Auth server metadata `https://auth.agentvault.io/.well-known/oauth-authorization-server`:
  - authorize `https://auth.agentvault.io/oauth2/authorize`, token `https://auth.agentvault.io/oauth2/token`
  - dynamic client registration `https://auth.agentvault.io/oauth2/register`; `client_id_metadata_document_supported: true`
  - PKCE `S256` only; grants include `authorization_code`, `refresh_token`
  - scopes: `openid email profile offline_access` (no MCP-specific scope)
  - token auth methods: `none`, `client_secret_post`, `client_secret_basic`; revocation and introspection endpoints exist
- **After sign-in nothing is granted**: every call except `get_checkout_recipes` returns `access_not_chosen` until the user chooses access in the Agent Vault dashboard → **Connected apps** (cards all/selected, logins all/selected, "create and change its own logins", "Ask me before every purchase from this app", "Fill a test card instead of my card", "Also let this app pay from the agent wallet"). makbots cannot set this; link the user there.
- Each sign-in creates a new connection (max 200 per account, revoked ones count). A connection unused for 31 days is revoked. Signing out doesn't revoke; only "Revoke" in Connected apps (or the revocation endpoint) does.
- Expired token → HTTP 401 `error="invalid_token"`: refresh, else the user signs in again.
- **Unverified:** whether a third-party web app can register its own redirect URI (via DCR or a client ID metadata document), token and refresh lifetimes.

## Hosted MCP tools (names and key params)

Discover: `get_token_catalog` (`url?`; lists identity, addresses, cards, logins, `wallets`), `get_checkout_recipes` (`url`), `submit_checkout_recipe`, `get_recipe_submission`.

Accounts: `create_login` (`website`, `email`, password rules; needs signup permission), `get_signup_request`, `wait_for_signup_approval` (≤45 s), `set_login_username`, `rotate_login_password`.

Page: `open_page` (`url`; without `session` it starts a new signed-out browser), `click` (`selector`), `press` (`selector`, `key`, `frame?`), `wait_for_selector`, `count`, `wait_for_popup`, `close_popup`.

Fill: `fill_checkout` (`fields[]` of `{selector, value, kind?, frame?, cardField?, timeout?}`; billing first, then card number, then security code immediately after), `fill_login` (`usernameSelector`, `usernameToken`, `passwordSelector`, `passwordToken`, `confirmPasswordSelector`; email-first sign-ins take two calls), `declare_page_hint` (mainly `order.total`), `list_page_hint_kinds`.

Look: `observe_page` (flags such as `passwordField`, `error`, `signInPrompt`, plus `actions`), `snapshot_page` (`depth`, `cursor`; **refused after any token fill**), `list_frames`, `detect_challenge` (`three_ds` / `otp` / `captcha` / `blocked`), `get_network_log`.

Hand off: `request_challenge_handoff` (blocks up to about 10 min; owner gets a live-page link by email, desktop or dashboard; the agent never sees it).

Finish: `get_session_outcome` (`successSelector`, `failureSelector?`, `timeout`, `confirmsCheckout?`, `submitSelector`), `get_run_report` (read before saying whether a card was charged), `close_session`.

Wallet: `pay_request` (`card` = `av_wallet_<userId>` from the catalog's `wallets`, `url`, `maxAmount` USD string ≤6 decimals, `method?`, `body?`, `contentType?`, `token?`, `idempotencyKey?`). Results: `status=ok paid=true amount=… token=… http=…`, `status=ok paid=false` (no payment asked), `status=pending waiting_on_owner=true idempotency_key=…`, `paid=true replay=true` (same key). Errors: `payment_rejected`, `payment_outcome_unknown` (it was sent: don't retry blindly), `payment_released`, `no_wallet`, `scope_denied`, `merchant_blocked`, `host_not_allowed`, `token_not_accepted`. **Unverified:** the field holding the transaction hash.

Pending: `get_pending_result` (`wait`; hosted only, waits about 25 s per call).

Quick checkout (preview; **unverified**, from a summary): `search_products` (`query`, `retailer` default Amazon), `quote_order` (`productUrl`, `quantity`), `place_order` (`products[]` 1–10, `maxPriceCents`, `cardToken`, `shipTo`, `idempotencyKey`), `get_order` (`orderId`, `waitSeconds` ≤15), `cancel_order`.

## Sessions, waits and limits

- The browser `session` handle is only in the result text (no `Mcp-Session-Id`); pass it back on every call and keep it per task.
- Hosted browser runs on Agent Vault's side. It closes after 13 min with no successful browser call, or 56 min after opening.
- A call still running after 25 s, or waiting on the owner, returns `status=pending` with a `wait` id. **Don't repeat the call**; poll `get_pending_result`. Pending reasons: `new_destination`, `over_threshold`, `every_purchase`, `amount_*`, `cvv_entry`, `challenge_handoff`, `signup_approval`.
- Owner windows: purchase 5 min, new site 15 min, live CVV about 3 min, challenge about 10 min, signup 24 h. Wallet: pay within 15 min of approval.
- Tool call ceiling 4 min (12 for challenge handoff); past it the outcome is unknown.
- Repeating a state-changing call with the same args, session and JSON-RPC id within 2 min returns the first answer.
- Free plan: 2 live sessions per account (`session_limit`), 10 new sessions per key per minute. A gateway restart forgets every session.
- Webhooks (`approval_required`, `approval_expired`) exist but carry no approval link; Plus plan only.

## makbots facts that shape the design

- Tool runner is `@nestjs/ai` 0.0.2 (`backend/src/ai/ai.module.ts`). `streamText({ tools })` only takes `@AgentFunction` names or classes found at startup; **it can't take a dynamic MCP tool set**. So wrap the Agent Vault tools we need as our own `@AgentFunction`s in `integrations/agentvault/agentvault.tools.ts`.
- Tool set per run: `backend/src/conversations/agent-reply.service.ts` (about lines 188–249); access is enforced by the global `ToolPermissions` interceptor (`tools/tool-permissions.ts`).
- New app = folder `integrations/agentvault/` (integration, client, tools, actions, module), add to `INTEGRATIONS` in `integrations/registry.ts`, import the module in `src/app.module.ts`. `Integration.category` is `'calendar' | 'email' | 'code' | 'wallet' | 'dapp'`: add one (e.g. `'shopping'`).
- Providers: `PROVIDERS` / `PROVIDER_NAMES` / `providerConfigured()` in `integrations/connections/connections.service.ts`; client `CONNECTION_PROVIDERS` in `client/src/lib/api/types.ts`.
- OAuth pattern to copy: `integrations/github/github-oauth.ts` and `github.controller.ts` (start → signed `state` from `connections/oauth-state.ts` → `@Public()` callback → `finish*` upserts `Connection` with encrypted tokens → redirect `APP_URL + returnTo?connected=`). Token refresh: `ConnectionsService.accessToken` / `freshToken`. Add PKCE (store the verifier in the signed state or a short-lived row).
- `connections` is unique on `[userId, provider]`; tokens in `encryptedAccessToken` / `encryptedRefreshToken` / `accessTokenExpiresAt`; `settings Json` for extras (e.g. registered client info).
- Approvals: tool calls `approvals.request(currentReply(), {toolCallId, toolName, input, title, detail})`; the action is registered in the module's `onModuleInit` with `approvals.registerExternal(name, run, { atMostOnce: true })` (see `integrations/altana/altana.actions.ts`). The run waits through Inngest `waitForEvent` (`conversations/agent-reply.function.ts`), then settles and starts a follow-up.
- Spending limits: `SpendingService.check(userId, agentId, provider, token, units)` (`integrations/spending/spending.service.ts`), called on review and again on execute (as in `altana.service.ts`).
- Client: `client/src/components/apps/apps-catalog.tsx` (`APPS`, `LIVE_APPS`, `ICONS`), `use-connect-app.ts` (switch on provider), `trpc/routers/integrations.ts`, approval cards picked in `components/agents/chat-view.tsx` `groupParts`, receipts with links in `components/agents/transaction-approval.tsx`, tool labels in `lib/tool-labels.ts`.
- No MCP client exists. `ai` is 7.0.176.

## Plan

**Phase 0: test the unknowns (about half a day; needs the user's Agent Vault account).** A script that registers makbots as a client (DCR, or a hosted client ID metadata document), runs the sign-in with PKCE to a local redirect, then `tools/list`, `get_token_catalog`, and if possible a tiny `pay_request`. It records: whether a third-party redirect works, token and refresh lifetimes, the exact result shapes, the transaction hash field, and whether a 4-minute tool call survives our Inngest step → Cloudflare container path.

**Phase 1: connecting (backend).** App `agentvault`, category `shopping`. Permissions:
- `view`: `agentvault_catalog`
- `browse`: open, look, click, press, fill login
- `buy`: fill checkout, Quick checkout order
- `pay`: wallet payments

Start and callback routes like GitHub's, plus PKCE. Tokens are encrypted, refreshed and revoked on disconnect. The client ID is either a hosted metadata JSON URL or one registered once and kept as a Cloudflare secret (`npx wrangler secret put`); no client secret.

**Phase 2: MCP client service.** It calls the hosted server per user. On 401 it refreshes once and retries. It maps refusals to plain messages: `access_not_chosen` (link to Connected apps), `session_limit`, `destination_unauthorized`, `scope_denied`, `payment_outcome_unknown`. It uses `@modelcontextprotocol/sdk`, pinned exactly to a release at least two weeks old (**needs the user's OK**; the alternative is a small hand-written JSON-RPC client).

**Phase 3: agent tools, smallest first.**
1. `agentvault_catalog`, then `agentvault_pay`. Pay gets a makbots approval card and a spending-limit check, then runs `pay_request` with an idempotency key (`atMostOnce`). If Agent Vault returns pending, poll `get_pending_result`.
2. Quick checkout: `agentvault_search_products`, `agentvault_quote`, then `agentvault_order` (makbots approval card with `maxPriceCents`).
3. Browsing and sign-in: open, look (`observe_page` / `snapshot_page`), click, press, `fill_login`. Tools return the `session` handle and take it back.
4. Card checkout: `agentvault_fill_checkout`, then `agentvault_finish` (`get_session_outcome` and `get_run_report`).

Recommended: browser checkouts **don't** get a makbots approval card, because the browser closes after 13 min idle while the user decides. Require Agent Vault's "Ask me before every purchase" instead, and show "Waiting for you in Agent Vault". Wallet payments and Quick checkout keep a makbots approval card.

**Phase 4: client.** A catalog entry with connect, disconnect and a "Choose access in Agent Vault" link; approval cards for pay and order (reuse the payment card); tool labels and icons.

**Phase 5: tests.** E2E against a fake MCP server, like the Altana chain stub: connect, refresh, `access_not_chosen`, pay approved then paid, a duplicate payment, owner-pending, spending limit.

**Risks.**
- Long waits vs Inngest and HTTP timeouts: fall back to returning "still waiting" with an `agentvault_check` tool.
- Free plan quotas.
- Wallet and Quick checkout are previews.
- Agent Vault payments don't carry ERC-8021 attribution tags.

**Open decisions for the user.**
- Phase 3 order: wallet payments first is recommended.
- Approving `@modelcontextprotocol/sdk`.
- Card-checkout approval: Agent Vault's own (recommended) or also makbots'.
- An Agent Vault account for Phase 0.
