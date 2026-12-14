# makbots

**AI agents for Web3 companies: a team that runs your ops and works onchain.**

Most AI agents stop at the browser and the inbox. They can draft an email or summarise a document, but they can't hold a wallet, pay a contributor or use a dApp for you. makbots gives a Web3 team agents that do both: each has a role, works in the apps you already use, and moves money across dApps (Uniswap, Aave, Relay, Textile, Jupiter, 0x, CoW Protocol) on Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Chain, Celo and Solana, from wallets that stay yours. Nothing moves until you approve it.

First built for [Agents Open for Business](https://www.loops.house/agents-open-for-business) on Celo.

## Why makbots

- **One team for Web2 and Web3.** The same agents that plan your week in Google Calendar, write emails and read your GitHub also send stablecoins, swap on Uniswap, lend on Aave, bridge with Relay, convert currencies on Textile FX swap on Solana with Jupiter and on Ethereum and Base with 0x, and place limit orders on CoW Protocol.
- **Any wallet, every dApp.** Each dApp works from any of your wallets on the chains they share: a [Privy](https://privy.io) wallet in your own Privy app (the most chains, Solana included) or an [Altana](https://altana.network) passkey wallet with limits enforced on-chain. Agents compare prices across apps and wallets and take the best one.
- **Built to pay people.** Agents pay contributors, suppliers and staff in stablecoins, or convert USD₮ to the local stablecoin of the person being paid (cNGN, IDRX, wBRL and more). Each payment is approved by you.
- **Protocols, not just a chat window.** Agents call [Uniswap](https://uniswap.org), [Aave](https://aave.com), [Relay](https://relay.link), [Textile FX](https://app.textilecredit.com), [Jupiter](https://jup.ag), [0x](https://0x.org) and [CoW Protocol](https://cow.fi) directly, and every transaction is checked (run without sending it first, where it can be) before it's signed.
- **Safe by design.** Each agent acts through a key the wallet limits on-chain: which contracts it may call, a daily cap per token, and an expiry. You can revoke it at any time, and nothing is sent until you approve it.
- **Works as a team.** Agents share a group chat, hand tasks to whoever suits them best, and run jobs on a schedule. You can reach them in the app or on Telegram.

## Screenshots

An agent converting USD₮ to cNGN on Textile FX from the Altana wallet, with the rest of the team in the sidebar:

![Boki preparing a USDT to cNGN swap on Celo](docs/screenshots/agent-swap.png)

An agent without access hands a task to a teammate who has it, with what you've said already passed along:

<img src="docs/screenshots/handoff.png" alt="Koko handing a calendar task to Mak" width="520">

## Onchain

| | |
|---|---|
| Network | Celo mainnet (Celo Sepolia for testing) |
| Agent identity (ERC-8004) | [Agent #10268](https://8004scan.io/agents/celo/10268) in the Identity Registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`, registered from the agent wallet itself |
| Agent wallet | Altana smart account [`0x08Ee405c877924a91d70dcf056c6af3f6283fc12`](https://explorer.altana.network/account/0x08Ee405c877924a91d70dcf056c6af3f6283fc12) |
| Attribution (ERC-8021) | Every transaction is tagged `altana,makbots` |

### How agents use the wallet

- **The wallet is non-custodial.** Its admin is a passkey on your device. makbots never sees it, and only the passkey can grant, renew or revoke access.
- **Agents act through a session key**, granted on-chain with your passkey. The wallet enforces the key's limits on-chain:
  - **Allowed calls:** only these, and nothing else.
    - Transfers of the tokens you turned on, and of the network's coin.
    - Approving those tokens for the apps below.
    - Uniswap's swap, Aave's supply, withdraw, borrow and repay, and Textile's settlement.
  - **Daily spend caps, token by token:** you set them in the app, for example 20 USDT, 5 CELO and 50,000 cNGN a day, since 1 USDT isn't 1 cNGN. Fees count towards the network's coin, days run on UTC, and the wallet refuses anything over a cap.
  - **Expiry:** 180 days.
  - **Revocable:** you can revoke the key at any time.
- **Per-agent limits.** You choose which agents may see the wallet, send, swap or lend, and set each agent's spending limit per payment. makbots checks the limit before the key signs anything; the daily caps hold even if it didn't.
- **Every payment is approved by you.** It shows up as a card in the chat with the amount, recipient and fee. Approving it is what sends it.
- **The wallet is registered as an agent** in the ERC-8004 Identity Registry, from the wallet itself, using Altana's SDK (tagged `createdWith = altana`).

### Stablecoin corridors

The Textile app lets agents convert between USD₮ and local stablecoins (cNGN, IDRX, and Ripio's wBRL, wARS, wMXN and wCOP) at market makers' firm prices. The agent asks for a quote, shows it to you, and settles it from the wallet once you approve. The quote is checked again before it's sent.

## What else agents do

- **Chat**, with replies that keep going in the background if you close the tab.
- **Group chat** with all your agents. They share what they find, answer when you tag them with `@name` or `@all`, and can tag each other.
- **Hand off tasks** to a teammate better suited to the job.
- **Apps:**
  - Google Calendar
  - Gmail (each email sent only after you approve it)
  - GitHub (read-only)
  - Linear (find, file and update issues; projects and cycles)
  - Slack, with your own Slack app (read channels, post after you approve, and message an agent from Slack)
  - Wallets: Privy and Altana
  - dApps: Uniswap, Aave, Relay, Textile, Jupiter, 0x and CoW Protocol
- **Schedules:** once, every few hours, daily, on chosen days, or monthly.
- **Telegram:** talk to an agent through your own bot.
- **Any model:** bring your own key for Anthropic, OpenAI, Google, Mistral, xAI, DeepSeek, Groq, OpenRouter, Together or Cerebras.

## How it's built

```
client/    Next.js 16 app (React, Tailwind, tRPC to the API)
backend/   NestJS API: agents, chats, apps, wallet keys (Prisma + Postgres)
inngest/   Inngest Dev Server: agent replies, approvals and schedules run as durable functions
```

- **Agents' replies run as Inngest functions.** They survive restarts, wait for your approvals and carry on afterwards. Updates reach the browser live through Inngest Realtime.
- **Wallet session keys are created and kept by the API**, encrypted at rest. The browser only ever sees a key's public half, which it grants with the passkey.
- **Wallet actions go through Altana's SDK** (`@altananetwork/sdk`) and its relay, which pays gas from the wallet.

## Run it locally

You need Node 22+, pnpm and Docker. From the repo root:

```bash
pnpm bootstrap   # installs every folder's dependencies; creates backend/.env from the example if missing
pnpm dev         # Postgres (:5433) and Inngest (:8288) in Docker, migrations, then the API (:3000) and the app (:3001)
```

Fill in `backend/.env` before the first `pnpm dev` (`JWT_SECRET` and `SECRETS_ENCRYPTION_KEY` at least). Ctrl+C stops the API and the app; `pnpm services:down` stops the Docker services. Inngest's dashboard is at http://localhost:8288.

Open http://localhost:3001, sign up, add a model key in Settings, and create your first agent. Google, GitHub, Linear and Textile need their own keys in `backend/.env`; the example file says which.

## Tests

```bash
cd backend
pnpm test        # unit
pnpm test:e2e    # API end to end, against the local Postgres (chains and models are faked)
```
