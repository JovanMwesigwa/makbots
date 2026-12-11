---
name: privy-wallets
description: Plan and reference for moving makbots to a multichain agent wallet layer with Privy, bring-your-own-keys style (each user connects their own Privy app ID and secret; wallets live in the user's Privy app), keeping Altana where on-chain limits matter. Use when starting or continuing wallet-provider, multichain wallet or Privy work.
---

# Privy wallets for makbots (multichain wallet layer)

Researched 7 Dec 2026 from https://docs.privy.io (agent wallets, controls/policies, key quorums, signers, wallets create/update/export, gas, chains, API reference for aggregations and wallet_sendCalls) and https://www.privy.io/pricing. Nothing is built yet. **UNCONFIRMED** items must be checked before relying on them. makbots is multichain: never design around one chain.

## Decision so far

- **Bring your own Privy keys (decided by the user, 7 Dec 2026).** Each user creates their own Privy account and app and enters its **app ID and app secret** in makbots (Apps → Wallet). makbots stores them encrypted per user and creates and uses the wallet **in the user's Privy app**. makbots never holds funds in a Privy app of its own.
  - **Why:** the user doesn't want makbots to carry the burden of holding users' funds.
  - **Accepted trade-off:** a wallet created with just the app secret has **no owner**. Whoever holds the secret controls it fully, so makbots (holding it) can move everything, and the user can't export the key (Privy refuses export for ownerless wallets).
  - **The user's exit:** rotate the secret in their Privy dashboard, which cuts makbots off at once. Say this plainly in the setup UI.
  - **Optional later upgrade:** an owner key the user keeps (see "Ownership upgrade"), which limits makbots to a signer under a policy and enables export.
- Don't replace Altana outright. Build a **wallet layer**: one set of agent tools (balance, send, swap, lend, approve, sign typed data) over interchangeable providers.
  - **Privy** for broad chain coverage (EVM, Solana, Tron).
  - **Altana** (or other on-chain session keys) where limits must be enforced on-chain.
- makbots keeps **its own spend ledger** (`SpendingService`) as the per-user, per-token cap everywhere. Provider limits are a backstop.

## Built (7 Dec 2026): bring-your-own-keys Privy wallet, EVM and Solana

- `backend/src/integrations/wallet/`: app key `wallet` ("Privy wallet"), provider `privy`, back in `INTEGRATIONS` and `AppModule`.
  - `PUT /integrations/wallet/keys {appId, appSecret}` (`ConnectWalletDto`) checks the keys with Privy, then finds or creates the wallet (`external_id: makbots-<userId>`) and a policy allowing `eth_sendTransaction` only on `chain_id in` the networks.
  - The secret is encrypted in `connections.encryptedAccessToken`; `settings` holds `{ appId, secretHint }`.
  - `GET /integrations/wallet` (404 when not connected); disconnect is `DELETE /integrations/privy`.
  - Networks in `wallet-network.ts`: Ethereum, Base, Arbitrum, Optimism, Polygon, Base Sepolia (native ETH/POL plus USDC).
  - Tools: `wallet_get_balance` (every network) and `wallet_send {network, asset, amount, to}` (approval card).
  - Privy refusing the keys later gives the agent a message pointing to Apps → Wallet.
  - `@privy-io/node` is pinned to `0.42.0`.
  - Tests: `test/wallet.e2e-spec.ts`, with Privy faked at fetch and checking the user's own keys are used.
- Client:
  - `components/apps/privy-settings.tsx` (`PrivyKeysForm`, `PrivyWalletPanel`) on `/apps/wallet`.
  - Catalog entry `wallet`.
  - Chat connect card → `/apps/wallet`, then back to the chat once saved.
- **Solana:** a second wallet per user (`chain_type: 'solana'`, external_id `makbots-<userId>-solana`), made on connect or lazily on first use (`solanaOf`) and kept in `settings.solana`. Balances of SOL and USDC; sends use Privy's transfer action (`POST /v1/wallets/{id}/transfer`, then poll `GET /v1/wallets/{id}/actions/{actionId}?include=steps` for the hash; link on solscan.io). No policy on the Solana wallet yet. Covered by the e2e fake, not yet tried against real Privy.
- **Sui and Tron:** wallets made the same way (`walletIn(privy, userId, chain)`, external_id `makbots-<userId>-<chain>`, idempotency `makbots-<chain>-<userId>`), on connect, or backfilled by `othersOf` when the wallet page or the agent's balance check runs. Addresses only so far: Privy's balance API covers Tron (TRX, USDT) but not Sui; Sui is sign-only on Privy (we'd broadcast).
- **Privy Bridge** (integration `privy_bridge`, category `bridge`, `runsOn: wallet` in the client catalog; backend `integrations/privy-bridge/`): Privy's transfer action with `destination.chain` ≠ source. Routes: USDC among ethereum/base/arbitrum/polygon/solana, ETH among ethereum/base/arbitrum (Optimism, Sui, Tron not supported by Privy). Quote via REST `POST /v1/wallets/{id}/transfer/quote` (SDK 0.42 has no method; `Wallets.post`). The EVM policy needs a `transfer` rule (`field_source: action_request_body`, `source.chain in [...]`); Sync wallets re-applies the policy. Live check (8 Dec 2026): the quote endpoint answers, but a successful quote/bridge hasn't been run with real funds.
- **Agents find apps with `find_integrations`** (no per-app lists in the prompt).
- **Agents know which wallet covers what:** each wallet integration has an `about` line, and the instructions list the user's wallets so the agent picks (or asks access to) the one covering the network.
- **Not built yet:** the wallet layer over Altana and Privy, swaps and Aave via Privy, `SpendingService` checks for `wallet_send`, gas sponsorship, a Solana policy, Tron, and a dedicated payment card (it uses the generic approval card).
- **Not verified live:** a real send through Privy on each network (the keys check passed read-only).

## What existed before (replaced)

- `backend/src/integrations/wallet/` is a Privy wallet from before Altana (provider `privy`, app key `wallet`, tools `wallet_get_balance` and `wallet_send`, Base and Base Sepolia only via `wallet-network.ts`).
- `wallet.client.ts` `Wallets.open()` creates **one server-owned wallet per user** (`external_id: user-<id>`, signed by the app secret, a policy allowing `eth_sendTransaction` on one `chain_id`) and stores it in `connections` (provider `privy`, `externalId` = wallet id, `accountEmail` = address).
- It uses **makbots' own** Privy app (env `PRIVY_APP_ID`, `PRIVY_APP_SECRET`), so makbots holds every user's funds. **Replace it with per-user keys**: build a `PrivyClient` per call from the user's decrypted app ID and secret. Keep the env keys only for local development and tests.
- The user keeps a copy of their own Privy keys in `backend/.env` (git-ignored). Never print or commit them.
- `@privy-io/node` is `^0.42.0` in `backend/package.json` (caret, not pinned): pin it exactly when touching it.
- Model keys are stored per organisation in `ai_provider_keys` (`encryptedKey`, `keyHint`; `SecretsService` AES-256-GCM). Privy keys are **per user** (one wallet per user, like Altana), so store them on the user's `connections` row (provider `privy`): app ID in `settings`, secret encrypted (a dedicated column, or the existing encrypted token field), plus a key hint.

## Privy basics

- **Chains** (https://docs.privy.io/wallets/overview/chains.md):
  - Tier 3, sign + send + track: EVM ("Ethereum incl. EVM-compatible networks"), Solana, Tempo, Tron.
  - Tier 2, sign only (we broadcast): XRPL, Sui, Stellar, Aptos, Near.
  - Tier 1, sign hashes only: Bitcoin, Cosmos, TON, Starknet.
  - Policies cover chain types ethereum, solana, tron, sui, xrpl.
  - Chains are CAIP-2, e.g. `eip155:8453`.
  - **UNCONFIRMED:** whether any EVM chain id works for sending (e.g. Celo 42220, Avalanche 43114) or only chains configured in the Dashboard.
- **Gas sponsorship** ("app pays", EIP-7702 plus paymasters, via Alchemy) on about 27 EVM mainnets: ApeChain, Arbitrum, Base, Berachain, BNB, Edge, Ethereum, Flow, Fluent, Gnosis, Ink, Linea, MegaETH, Monad, Optimism, Plasma, Polygon, Robinhood Chain, Ronin, Shape, Soneium, Stable, Story, Unichain, Warden, World Chain, X Layer; also Solana and Tempo. **Not Avalanche or Celo.**
  - Enable in Dashboard → Fee sponsorship; send with `sponsor: true`. Needs TEE execution.
  - Cost: gas plus an unpublished convenience fee, from prepaid credits.
  - "User pays" gas in stablecoins: Ethereum, Base, Optimism, Arbitrum, Polygon, Tempo (`sponsor_options.asset`).
- **Agent CLI** (`@privy-io/agent-wallet-cli`) is for one person's local agent (device-code login, 30-day session). **Not for makbots' multi-tenant server.**
- **x402:** `createX402Client` from `@privy-io/node/x402` with `@x402/fetch`. It's EIP-712 signing, so policies must allow `eth_signTypedData_v4`.
- **No ERC-8004 support:** register the identity with a plain contract call from the wallet.

## What the user's app ID and secret can do

- **Receive deposits:** the wallet has a normal address; anyone sends to it (EVM, Solana, Tron and others per chain tier).
- **Sign and send:** `privy.wallets().ethereum().sendTransaction(walletId, { caip2, params: { transaction }, sponsor })`, and Solana and Tron equivalents. Success means broadcast, not confirmed.
- **Apps like Uniswap and Aave:** contract calls (`data`), token approvals, `signTypedData` (permits, x402), batched calls (`wallet_sendCalls`).
- **Policies:** makbots creates a policy in the user's app from their settings (chains, allowed contracts, per-transaction caps, expiry) as a guard rail. With ownerless wallets, makbots (holding the secret) could change it; it guards against agent mistakes, not against makbots.

## Setup flow to build (bring your own keys)

1. Apps → Wallet shows a short guide: create a Privy account and app at https://dashboard.privy.io, copy the app ID and app secret, and (recommended) enable the chains and gas settings you want.
2. The user pastes the app ID and secret. The backend checks them with a harmless call (e.g. list wallets), stores them encrypted, and shows only a hint afterwards.
3. makbots finds or creates the user's wallet in their app (`external_id` per makbots user; idempotency key) and the policy, and saves the wallet id and address per chain type.
4. Disconnect deletes the stored secret. The wallet and funds stay in the user's Privy app; they can keep using it there.
5. The UI states that holding these keys lets makbots move the wallet's funds within the limits you set, and that rotating the secret in Privy cuts makbots off.

## Ownership upgrade (optional, later): user-owned, server as limited signer

Not needed for the decided setup. If added, makbots can only act within a policy it can't change, and the user can export.

- **Owner = the user.** makbots' server is an **additional signer**: a key quorum around makbots' own P-256 key, with an **override policy**. Signing happens in Privy's enclave; Privy never holds our P-256 private key.
  - Generate the key: `openssl ecparam -name prime256v1 -genkey -noout -out private.pem && openssl ec -in private.pem -pubout -out public.pem`. Store the private key as a secret (`wrangler secret put`), never in vars.
  - Key quorum: `privy.keyQuorums().create({ public_keys: [<base64 DER>], authorization_threshold: 1, display_name })` or `POST /v1/key_quorums`. Its id is the `signer_id`.
- **Create the wallet:** `POST https://api.privy.io/v1/wallets` `{ chain_type: 'ethereum', owner: { user_id }, additional_signers: [{ signer_id }], policy_ids: [...] }`. One policy per wallet. Idempotency header `privy-idempotency-key` (24 h). **UNCONFIRMED:** the same keys in the Node call, and how the signer's override policy is attached over REST/Node (React `addSigners({ signerId, policyIds })` shows it). Read https://docs.privy.io/wallets/using-wallets/signers/add-signers.md and https://docs.privy.io/wallets/wallets/server-side-access.md.
- **Server signing as signer:** `authorization_context: { authorization_private_keys: [<our key>] }` in `@privy-io/node` calls, e.g. `privy.wallets().ethereum().sendTransaction(walletId, { caip2, params: { transaction }, sponsor, authorization_context })`. Success means broadcast, not confirmed.
- **Owner actions** (add or remove signer, change policy, export) need the owner's signature: `PATCH /v1/wallets/{id}` with header `privy-authorization-signature`.
- **Revoke:** owner-signed `PATCH` setting `additional_signers` without ours; or React `removeSigners({ address })`.
- **Export (the user can always leave):** owners can export (`privy.wallets().exportPrivateKey(walletId, { authorization_context })`, or `POST /v1/wallets/{id}/export` with HPKE). Wallets without owners can't be exported.

### How the user signs as owner (for the upgrade): options

1. **Privy's own login, only at wallet setup (recommended).**
   - The user signs in to Privy once (email or passkey) in the Next.js client with `@privy-io/react-auth` (new dependency: pin exactly, at least two weeks old).
   - They create or own the wallet and approve adding makbots as signer (`addSigners`).
   - Afterwards our server signs alone, within the policy.
   - **Pros:** only the user can change ownership or export; free up to 499 monthly active users.
2. **Our own login via JWT** (`POST /v1/wallets/authenticate { user_jwt }`, or `authorization_context: { user_jwts }`).
   - **Needs the Scale plan ($499/month)**, plus a JWKS URL from our backend.
   - Weakness: makbots issues the JWT, so makbots could act as owner. That breaks "the wallet stays yours".
   - **UNCONFIRMED:** creating Privy users server-side before first login (https://docs.privy.io/user-management/migrating-users-to-privy/create-or-import-a-user.md).

## Policies (the server signer's limits, enforced in Privy's TEE, not on-chain)

- A policy is `{ version: '1.0', name, chain_type, rules: [{ name, method, conditions, action: 'ALLOW'|'DENY' }] }`. DENY wins; anything unmatched is denied.
- Methods: `eth_sendTransaction`, `eth_signTransaction`, `eth_signTypedData_v4`, `eth_signUserOperation`, `wallet_sendCalls`, `personal_sign`, `exportPrivateKey`, and more.
- Conditions: `field_source` is one of `ethereum_transaction` (`to`, `value`, `chain_id`, `data_byte_length`), `ethereum_calldata` (with `abi`, e.g. `transfer.amount`), `ethereum_typed_data_domain`, `ethereum_typed_data_message`, `system` (`current_unix_timestamp`), `reference`. Operators: `eq neq lt lte gt gte in in_condition_set contains starts_with ends_with`. Values are strings in raw units.
- **Rules for makbots' signer:**
  - **Allowlist** contracts via a condition set (`POST /v1/condition_sets`, items via `/condition_set_items`; condition `to in_condition_set <id>`).
  - **Restrict chains:** `chain_id in [...]`.
  - **Expiry:** `current_unix_timestamp lte <expiry>`.
  - **Per-transaction value cap:** on `value` / `transfer.amount`.
  - **Deny `exportPrivateKey`.**
- **Daily caps (aggregations)** `POST /v1/aggregations`:
  - Shape: `{ name, method: 'eth_signTransaction'|'eth_signUserOperation', metric: { field, field_source, function: 'sum', abi }, window: { type: 'rolling', seconds: 3600..259200 }, conditions, group_by (≤2) }`.
  - Referenced from a rule as `{ field_source: 'reference', field: 'aggregation.<id>', operator: 'lte', value }`.
  - Limits:
    - **Max 10 aggregations per app.**
    - Only "disaster prevention": values are recorded after signing, so concurrent requests slip through.
    - Not for batched calls.
    - **UNCONFIRMED:** whether one aggregation is tracked per wallet.
  - **So per-user, per-token daily caps stay in makbots' `SpendingService`**; at most use aggregations as a coarse backstop on the top tokens.
- **Batching:** `wallet_sendCalls` (`POST /v1/wallets/{id}/rpc`, `params.calls[]` of `{ to, value, data }`, `sponsor`) can do approve + swap together. **UNCONFIRMED:** atomicity and its policy fields.

## Pricing (https://www.privy.io/pricing, read 7 Dec 2026)

- **Developer:** free, 0–499 monthly active users, 50K signatures and $1M volume a month.
- **Core:** $299/month (500–2,499 users). **Scale:** $499/month (2,500–9,999 users; needed for our own JWT login).
- **Pay as you go** above 10K users or 50K signatures: $2,000 base, $0.05 per extra user, $0.01 per extra signature.
- A signature is any signing request (sends, typed data, raw sign). **UNCONFIRMED:** how server-signer-only wallets count toward monthly active users.

## Rate limits

Per endpoint and unpublished; handle 429 with backoff and jitter.

## Plan

1. **Verify the UNCONFIRMED items** with the user's own Privy app (keys from `backend/.env` locally; never printed or pasted in chat):
   - sending on chains outside the sponsorship list
   - `wallet_sendCalls` atomicity (approve plus swap)
   - per-wallet aggregation tracking, if Privy daily caps are used as a backstop
   - for the later ownership upgrade only: the override policy on an additional signer (Node/REST)
2. **Wallet layer (backend):**
   - A provider interface: `address(chain)`, `balances`, `send`, `sendCalls`, `signTypedData`, `status(tx)`.
   - Altana and Privy implementations; chain config per provider (CAIP-2).
   - Generalise today's Altana-specific tools and approvals (send, swap, Aave, Textile) to call the layer, with the chain chosen per action and named on the approval card.
   - Keep `SpendingService` checks on review and on execute.
3. **Bring-your-own-keys setup (client and backend):** see "Setup flow to build". A `PrivyClient` per user from their decrypted keys. Remove the old flow that used makbots' own Privy app; existing wallets there belong to makbots' app, so let those users move funds out first.
4. **Policy builder:** generate each user's policy in their app from their settings (chains, allowed contracts per app such as Uniswap, Aave or adapters per chain, per-transaction caps, expiry). Update it when settings change.
5. **Solana and Tron:** after EVM, add transfers (and swaps) on Solana via Privy with matching policies.
6. **Tests:** e2e against a fake wallet provider; unit tests for the policy builder.

## Open decisions for the user

- Later: whether to offer the ownership upgrade (owner key) for users who want makbots limited to a signer.
- Which chains first (suggest Base, Arbitrum, Optimism, Polygon, Ethereum, then Solana).
- Gas: sponsor it (prepaid credits) or users pay in stablecoins.
- Whether Altana stays alongside.
