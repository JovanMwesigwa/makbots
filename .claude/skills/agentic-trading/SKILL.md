---
name: agentic-trading
description: Plan and reference for agentic crypto trading in makbots on Base, Ethereum and Solana: recurring buys, limit and take-profit orders (CoW Protocol), stop-losses and alerts from a price watcher, swaps through aggregators (Jupiter, 0x, Uniswap, Relay), a memecoin mode for Pump.fun on Solana, a portfolio view, and the risk rails around them. The agent writes and explains strategies; deterministic backend code runs them. Use when starting or continuing trading, order, price-trigger or portfolio work.
---

# Agentic trading for makbots (Base, Ethereum and Solana)

Researched 11 Dec 2026 from the CoW Protocol docs (docs.cow.fi: limit orders, signing schemes, API, Solana), the Jupiter developer docs (developers.jup.ag: Trigger V2, DCA), the Uniswap Trading API docs, and third-party write-ups on Pump.fun, PumpSwap, Zora and Clanker (Bitquery, CoinPaprika, Codex, 0x). Nothing is built yet. Items marked **UNCONFIRMED** must be checked (phase 0) before relying on them.

Chains: **Base and Solana first, then Ethereum** (the user's choice, 11 Dec 2026: top protocols on Base, Ethereum and Solana). Celo already has swaps (Uniswap, Altana), so recurring buys and alerts can run there too; CoW support on Celo is **UNCONFIRMED**. Keep the design chain-agnostic so more chains are adapters, not rewrites (makbots is multichain).

**Aggregators over single exchanges:** integrate one aggregator per chain family (Jupiter on Solana; 0x, Uniswap and Relay on EVM) to reach most exchanges at once, and integrate a protocol directly only where no aggregator reaches it (the Pump.fun bonding curve).

## The one rule

**The model never decides a trade in the moment.** The agent turns what the user says into a precise order or strategy, shows it on an approval card, and explains and reports afterwards. Backend code places, watches and fills it: no model call on any trading path. Reasons: model calls are slow, cost money each time, can be wrong, and make trades hard to explain or repeat.

## Features, in order

1. **Prices and portfolio** (read-only): holdings on Base and Solana with USD value, and profit or loss since a strategy started.
2. **Price alerts**: "tell me if SOL drops below $180", sent to the chat, Slack or Telegram. No funds move.
3. **Recurring buys (DCA)**: "buy $25 of ETH every Monday", within a total budget.
4. **Limit and take-profit orders**: "buy SOL if it falls to $150", "sell half my ETH at $5,000".
5. **Stop-loss (and trailing stop)**: "sell my SOL if it falls below $140".
6. **Paper mode** for 3–5: the same order, filled on paper at real quotes, no funds moved. Ships with 3.
7. **Memecoin mode** on Solana: Pump.fun coins, on the bonding curve and after graduation, with stricter rails (see "Memecoin mode"). After stop-losses exist.
8. Later: rebalancing to target weights, OCO brackets (take-profit plus stop-loss together), perps (Hyperliquid API wallets, which can trade but not withdraw).

## Platform per job

| Job | Base | Ethereum | Solana |
|---|---|---|---|
| Market swaps | `find_best_swap` over Uniswap, Relay and **0x** (new; reaches Aerodrome, Base's largest exchange, plus Zora and Clanker coins) | `find_best_swap` over Uniswap, Relay and 0x | **Jupiter** swap API (reaches Raydium, Meteora, Orca and PumpSwap), signed by the Privy Solana wallet |
| Recurring buys | makbots' own schedule (Inngest) → a market swap | Same, but **refused below a minimum size** (mainnet gas makes small rounds a bad deal; start at about $250 a round, to tune) | makbots' own schedule (Inngest) → a Jupiter swap |
| Limit, take-profit | **CoW Protocol** limit order (`https://api.cow.fi/base/api/v1/...`) | **CoW Protocol** (`https://api.cow.fi/mainnet/api/v1/...`): gasless orders suit mainnet best | **CoW Protocol on Solana** (`https://api.cow.fi/solana/api/v1/...`, `@cowprotocol/sdk-trading-solana`) |
| Stop-loss, trailing stop, alerts | makbots' price watcher → market swap | makbots' price watcher → market swap | makbots' price watcher → Jupiter swap |
| Memecoins | Zora and Clanker coins through 0x (later; same memecoin rails) | none | **Pump.fun** (see "Memecoin mode") |
| Prices | Pyth (Hermes) for triggers; the swap quote right before trading | Pyth (Hermes) | Pyth (Hermes); Jupiter price API as a second source; memecoins priced from their curve or pool |
| Wallet | Privy (EOA) first; Altana later | Privy (EOA) first; Altana later | Privy only (Altana is EVM-only) |

### Why these choices

- **Non-custodial everywhere.** The money stays in the user's wallet until the moment of a fill. That is makbots' trust story (see the privy-wallets skill: makbots doesn't want to hold users' funds).
- **Jupiter Trigger V2 is not the default** although it has limit, TP/SL, OCO, OTOCO and DCA built in: its orders are funded by depositing into a **custodial vault** ("Vault accounts (custodial) by Privy", one per wallet) that holds the funds of every active order. Possible later as an opt-in for Solana OCO/trailing orders if the user decides (see open decisions). It also needs a Jupiter API key plus a challenge-response JWT signed by the wallet. Its minimums: $10 per price order, $10 per DCA round, 2+ rounds.
- **CoW limit orders** are signed intents filled by competing solvers: gasless to create, change and cancel on EVM, MEV-protected, any price improvement goes to the user, and one balance can back several open orders. On Solana, creating an order is a transaction (CoW can sponsor its fee and rent: use the quote's `funder`) and CoW needs a token delegate approval on the sell-token account.
- **A CoW limit order fills "at this price or better"**, so it covers buy-below and sell-above (limit, take-profit) but **not stop-loss** (sell below market would fill at once). Stop-losses come from makbots' watcher.
- **Recurring buys run on makbots' schedule**, not Jupiter DCA (custodial vault) or CoW TWAP (meant for splitting one large order; $5 minimum per part on Base). Our own schedule also gives one flow for both chains and paper mode for free.
- **0x** is the EVM aggregator to add: it reaches Aerodrome and the long tail on Base (0x says it routes Zora coins for the Base app), and registers as one more `SwapSource`, so `find_best_swap` compares it with Uniswap and Relay automatically. Needs a 0x API key (makbots' own, as a `wrangler secret`). **UNCONFIRMED:** its current plans, rate limits, and whether it routes Clanker pools.
- **Ethereum mainnet** is mainly for larger trades and limit orders: CoW orders cost no gas to place or cancel, while every swap pays mainnet gas. (CoW's TWAP minimum is $1k per part on mainnet, against $5 on Base.)
- **The watcher needs no new platform**: Inngest calls the API over HTTP (`/api/inngest`), which should also wake the Cloudflare container (`sleepAfter = "2h"`; **UNCONFIRMED** that Inngest's calls reach it through the api-worker and count as activity). A one-minute Inngest cron that checks open triggers against Pyth prices is enough for alerts and stop-losses to start. If sub-minute reaction is needed later, move the watcher to a Cloudflare Durable Object streaming Pyth prices, sending an Inngest event when a trigger is hit. (The same cron would incidentally keep Slack's Socket Mode connection alive.)

## What already exists to build on

- **Swaps:** `backend/src/integrations/swaps/` (`SwapSources`, `find_best_swap`), `uniswap/`, `relay/` (`relay-swap.*`). Swap apps register a `SwapSource` and are compared automatically.
- **Jupiter (built 11 Dec 2026):** `backend/src/integrations/jupiter/`: Swap API V2 (`/order` + `/execute`) and Tokens V2, from the Privy wallet's Solana address (`Wallets.signSolana`), a swap source for `find_best_swap` on Solana. Verified tokens by symbol, others by mint, suspicious ones refused. On approval it re-prices and, if Jupiter's slippage would allow less than approved, asks for a tighter `slippageBps`. Optional `JUPITER_API_KEY` / `JUPITER_RPS`. **UNCONFIRMED** against the live API: Privy signing a transaction that also needs a market maker's or Jupiter's fee-payer signature (JupiterZ and gasless routes).
- **0x (built 11 Dec 2026):** `backend/src/integrations/zerox/` (key `zerox`): Swap API v2 AllowanceHolder (`/swap/allowance-holder/price` for quotes, `/quote` to swap; headers `0x-api-key`, `0x-version: v2`), on Ethereum and Base from the Privy wallet and Ethereum from the Altana one, through `DappWallets`; a swap source for `find_best_swap`. makbots approves exactly the amount to AllowanceHolder (`0x0000000000001fF3684f28c67538d4D072C22734`, never Settler), checks the call is `exec` with the token and amount sold and no value, re-prices on approval with a tighter `slippageBps` so 0x's on-chain `minBuyAmount` is at least what was approved, and dry-runs before sending. Sells tokens only (WETH, not ETH), like Relay. Token taxes (`tokenMetadata`) show as a warning on the card. Needs `ZEROX_API_KEY`. **UNCONFIRMED** against the live API: the exact `issues`/`fees` shapes and Altana's session key allowing `exec` on AllowanceHolder.
- **CoW Protocol (built 11 Dec 2026, EVM only):** `backend/src/integrations/cow/` (key `cow`): market and limit orders from the **Privy wallet** on Ethereum, Base, Arbitrum and Polygon (`api.cow.fi/{mainnet,base,arbitrum_one,polygon}`, no key). Tools `cow_get_quote`, `cow_place_order` (approval card: the swap card with `order`), `cow_list_orders`, `cow_cancel_order` (no approval: it only stops an order). The order is signed EIP-712 through `Wallets.signTypedData` (domain `Gnosis Protocol` v2, GPv2Settlement `0x9008D19f58AAbD9eD0D60971565AA8510560ab41`), sells exactly the amount for at least the approved `buyAmount`, `feeAmount` 0, receiver = wallet, app data `{"appCode":"makbots",...}` sent in full with its hash. Before placing, the token is approved to the vault relayer (`0xC92E8bdf79f0507f65a392b0ab4667716BFE0110`) for what the wallet's open orders of it still need, if the allowance is short. The Privy policy (version 3) allows `eth_signTypedData_v4` only for that verifying contract on CoW's chain ids. Market orders: quote less 0.5% slippage, open 30 min; limit orders: `limitPrice`, a week by default, 90 days at most. **Correction to the table above:** CoW's order-book API spec (cowprotocol/services `openapi.yml`) lists no Solana; CoW's SDK and CoW Swap do have a Solana settlement program, so Solana CoW is a separate integration, not built. **UNCONFIRMED** against the live services: Privy accepting the typed-data policy conditions as written (address case, `chainId` values), and the real quote/order responses. Not a `find_best_swap` source (orders fill later). Altana (smart account) needs ERC-1271/PreSign: not supported.
- **Wallets:** `integrations/wallets/dapp.ts` (`WalletKind`: `altana` | `privy`, a dapp's networks per wallet); `integrations/wallet/` (Privy: EVM networks plus a Solana address, `SOLANA_USDC`); `integrations/altana/` (session keys, EVM). Privy is still makbots' own app; the bring-your-own-keys move is planned in the privy-wallets skill.
- **Approvals:** `tools/approvals.service.ts` (`request`, `registerExternal` with `atMostOnce`, `routine`, `edit`). Chat cards are picked by payload shape (memory: chat-cards-integration-agnostic).
- **Spending limits:** `integrations/spending/spending.service.ts`: today the most each agent may send **in one payment**, per user and provider. No daily or per-token totals yet.
- **Schedules:** `schedules/` (Inngest `schedule-run`: `sleepUntil` the due time, run, plan the next; `cancelOn` a newer version; `schedule-timing.ts` for repeats and time zones). Schedules run **the agent**; trading must not, so reuse the timing and the Inngest pattern, not `SchedulesService.due`.
- **Grants:** per-app permissions an agent gets separately (e.g. read and trade).
- **Outlets:** replies already reach Slack and Telegram (ReplyOutlets), so fill notices can too.

## Data model (Prisma)

```prisma
/// A trading order or strategy an agent set up and the user approved.
model TradeOrder {
  id             String   @id @default(uuid()) @db.Uuid
  organisationId String   @db.Uuid
  userId         String   @db.Uuid     // whose wallet
  agentId        String   @db.Uuid     // who set it up and reports on it
  conversationId String?  @db.Uuid     // where it reports
  chain          String                // "base" | "solana"
  wallet         String                // "privy" | "altana"
  kind           String                // recurring | limit | take_profit | stop_loss | trailing_stop | alert
  side           String?               // buy | sell (none for alerts)
  sellToken      String                // address or mint
  buyToken       String
  amount         String                // per fill, in sellToken units (recurring: per round)
  budget         String?               // the most it may sell in total
  spent          String   @default("0")
  triggerPrice   String?               // USD
  trailPercent   Decimal?
  repeat         Json?                 // recurring: the Timing (schedule-timing.ts)
  maxSlippageBps Int      @default(100)
  expiresAt      DateTime?
  paper          Boolean  @default(false)
  status         String                // proposed | open | paused | filled | cancelled | expired | failed
  provider       String?               // cow | swap (via find_best_swap) | jupiter
  providerOrder  String?               // CoW order UID, etc.
  version        Int      @default(1)  // like Schedule: stale runs do nothing
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  fills          TradeFill[]
}

/// One fill of an order: a swap that happened (or would have, in paper mode).
model TradeFill {
  id        String   @id @default(uuid()) @db.Uuid
  orderId   String   @db.Uuid
  sold      String
  bought    String
  priceUsd  String
  txHash    String?               // null in paper mode
  createdAt DateTime @default(now())
  order     TradeOrder @relation(fields: [orderId], references: [id], onDelete: Cascade)
}
```

Plus a per-user **trading pause** flag (a column on the trading connection or a settings row) that every path checks first.

## Backend modules

`backend/src/trading/`:

- `prices.ts`: Pyth Hermes client (price feed ids per token on Base and Solana; USD price with confidence and publish time; reject stale prices), Jupiter price as a second source on Solana.
- `portfolio.service.ts`: token balances per chain (EVM RPC `balanceOf` for a token list; Solana token accounts via RPC) times prices.
- `orders.service.ts`: create (from an approved proposal), pause, resume, cancel, list; checks the rails (below) on create and again on every fill.
- `providers/cow.ts`: quote, place, status, cancel on Base and Solana. Base with Privy: EIP-712 signed order; the sell token approved once to CoW's vault relayer (an on-chain approval, through the approval flow). Solana: delegate approval plus a `CreateOrder` transaction, sponsored when the quote has a `funder`.
- `providers/swap.ts`: market fills: Base and Ethereum via the swap sources (best of Uniswap, Relay and 0x); Solana via the Jupiter swap API, signed by the Privy Solana wallet.
- `integrations/zerox/` (outside `trading/`, like `uniswap/`): the 0x swap app, a `SwapSource` on Base and Ethereum with quote and swap tools, usable by agents on its own too.
- `providers/pump.ts`: Pump.fun bonding-curve buys and sells (see "Memecoin mode").
- `trading-run.function.ts` (Inngest):
  - `recurring`: per order, `sleepUntil` the next round, fill, plan the next (the schedule pattern, with `cancelOn` a newer version).
  - `watch` (cron, every minute): open stop-losses, trailing stops and alerts against Pyth; when hit, send `trading/trigger.hit`.
  - `fill` (on `trading/trigger.hit`): re-check the rails and the live quote, then swap. Concurrency 1 per user; idempotent per order version (never fill twice).
  - `sync` (cron, every few minutes): CoW order status for open limit and take-profit orders; record fills from `executedSellAmount` / `executedBuyAmount` and trades.
- `trading.tools.ts` and `trading.integration.ts` (below).
- Notices: each fill, failure or expiry posts a short message from the agent into the order's conversation (and its Slack or Telegram outlet). Written by code from the fill, not by the model.

## Agent tools

A new app `trading` (category `trading`), with grants:

- **read**: `trading_prices`, `trading_portfolio`, `trading_list_orders`, `trading_order_history`.
- **trade**: `trading_propose_order` (any kind; returns an approval card), `trading_cancel_order`, `trading_pause_all`. Requires read.

`trading_propose_order` checks the rails, quotes it, and asks for approval: the card states, in words, the chain, wallet, what is sold and bought, the trigger or schedule, the amount per fill, the total budget, the maximum slippage, the expiry, the current price, and whether it is paper. **Approving an order approves every fill within it** (the fills happen while the user is away); anything outside its budget or rails needs a new approval. Cancel and pause need no approval (they only reduce risk).

Agent instructions: explain trades in plain words, never promise returns, suggest paper mode for a first strategy, and name the rails on the card.

## Risk rails (checked on create and on every fill)

- **Budget** per order (total), and **amount per fill**.
- **Daily cap** per user and agent, in USD: extend `SpendingService` from per-payment to also sum the day's trade fills.
- **Maximum slippage** per order (default 1%); a fill whose live quote is worse is skipped and reported, not forced.
- **Token allowlist**: well-known tokens only by default (a curated list per chain, e.g. from CoW's and Jupiter's verified token lists); other tokens need the user to add them explicitly.
- **Stale or uncertain prices** (old publish time, wide Pyth confidence) never trigger a fill.
- **Pause all** for the user: stops every open order at once (CoW orders cancelled; schedules and watches skip).
- **Minimum sizes** per provider (CoW, swaps) and per chain gas: refuse orders too small to make sense.

## Memecoin mode (Pump.fun on Solana)

A separate, opt-in mode, because most of these coins go to zero and the default token allowlist would refuse them all. Positioning: **memecoin trading with guardrails**, not sniping. An agent that reasons first is always slower than bots built to buy in the first second of a launch; makbots wins on rules the user sets ("$20 into coins that pass these checks, sell half at 2x, cut at −40%, never more than $100 a day").

How Pump.fun works: a new coin trades on Pump.fun's **bonding curve**; when the curve fills it **graduates** to **PumpSwap**, Pump's own exchange (the liquidity moves to a PumpSwap pool and its LP tokens are burned).

- **On the curve:** Pump.fun has **no official hosted trading API**. It publishes its programs, Anchor IDLs and official TypeScript and Rust SDKs (GitHub `pump-fun/pump-public-docs`). Build buy and sell instructions with the official TypeScript SDK, sign with the Privy Solana wallet, send through a Solana RPC with a priority fee. Program ids as reported (verify in the official repo): curve `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P`, PumpSwap `pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA`.
- **After graduation:** swap through Jupiter, which routes PumpSwap according to third-party reports. **UNCONFIRMED** in Jupiter's own docs; the official Pump SDK covers PumpSwap as a fallback.
- **Never** use hosted "Pump APIs" that trade with a key they hold (non-custodial is the rule).
- **Data:** new launches, trades, curve progress and graduations from Bitquery or Codex (both have Pump.fun feeds; pick one in phase 0 by price and limits). Prices for exits come from the curve's state or the pool, not Pyth (no feeds for new coins).
- **Exits:** every buy gets a take-profit and a stop-loss from makbots' watcher by default (CoW can't place orders on curve coins, and Jupiter's built-in orders use its custodial vault). The watcher checks memecoin positions more often than the main one if needed (see the Durable Object note above).

Memecoin rails, on top of the main ones:

- Its own small caps per trade and per day, set by the user; off until the user turns the mode on.
- Checks before every buy, refusing coins that fail: the creator's share of supply, top-10 holder concentration, curve progress, liquidity, and the coin's age. Thresholds shown to the user and adjustable within limits.
- A higher but still capped slippage (memecoins move fast), and a priority fee so transactions land.
- Take-profit and stop-loss on every position, required.
- Paper mode available, as everywhere.

Base's equivalent (Zora and Clanker coins, through 0x) uses the same mode and rails later.

## Interface (client)

- **Chat cards:** order proposal (approve, edit amount or trigger, paper toggle), fill notice, order status. Chosen by payload shape like the other cards.
- **Trading app page** (Apps → Trading): portfolio per chain, open orders with status and progress against budget, history of fills, Pause all, and per-order cancel. Glass UI, no mock data.
- Wallet setup links to the existing wallet pages; no new keys to paste for CoW or Pyth.

## Phases

0. **Verify** (scripts and tests, no live funds beyond tiny test amounts with the user's go-ahead):
   - CoW on Base with a Privy EOA: EIP-712 signing through Privy's `signTypedData`, vault-relayer approval, a limit order far from market staying open.
   - CoW on Solana with the Privy Solana wallet: sponsored creation, delegate approval, a limit order far from market staying open. **UNCONFIRMED** that CoW Solana accepts limit (not only market) orders.
   - Altana with CoW: a smart-account wallet needs ERC-1271 or PreSign, not EIP-712. **UNCONFIRMED** which Altana supports; until then CoW orders are Privy-only.
   - Jupiter swap API: whether it needs an API key now, its rate limits, and signing the returned transaction with Privy.
   - Pyth feed ids for the first tokens (ETH, cbBTC, USDC on Base and Ethereum; SOL, JUP, USDC on Solana) and Hermes rate limits.
   - 0x: API key, plans and rate limits; routing on Base (Aerodrome, Zora, Clanker) and Ethereum.
   - Pump.fun: the official SDK's current version and program ids (official repo); whether Jupiter routes PumpSwap; Bitquery against Codex for launch and trade data.
1. **Prices, portfolio, alerts** (read-only plus the watcher cron).
2. **0x swap app** on Base and Ethereum, registered as a swap source.
3. **Recurring buys** on Base and Solana, with paper mode; then Ethereum with its minimum size.
4. **Limit and take-profit** via CoW on Base, Solana and Ethereum, with the sync job.
5. **Stop-loss and trailing stop** via the watcher.
6. **Memecoin mode** on Solana (Pump.fun curve and PumpSwap), with its rails.
7. Later: Zora and Clanker coins in memecoin mode, rebalancing, OCO, perps.

## Tests

- Unit: memecoin checks (creator share, holder concentration, curve progress), Pump.fun curve maths (amounts out for a buy or sell) against the SDK.
- Unit: trigger evaluation (crossing, trailing, stale prices), rails (budget, daily cap, slippage, allowlist), recurring timing (reuse `schedule-timing.spec.ts` cases), amounts in units.
- E2E against fake providers (fake CoW API, fake swap, fake Pyth): propose → approve → fill → notice; pause all; a duplicate trigger fills once; a fill over budget is refused.
- No live on-chain sends in tests.

## Open decisions for the user

- Allow Jupiter Trigger V2 (custodial vault) as an opt-in on Solana for OCO and trailing orders, or keep everything non-custodial?
- Approval per order (fills within it run unattended) as proposed, or approval per fill above an amount the user sets?
- Whether makbots charges a fee on trades (CoW and Jupiter both support partner or platform fees).
- Privy only for v1, or wait for Altana support on Base?
- Memecoin mode: default caps and check thresholds, and whether it ships at all in the first public version (reputation as well as legal).
- Legal: wording and regions before marketing it as a trading product (users hold their keys and write their own rules, which helps; avoid "the AI trades for profit").
