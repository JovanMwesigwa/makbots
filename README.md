# makbots

AI agents that do real jobs for you, and pay for them from your own wallet.

You make a team of agents, each with a role and instructions, and talk to them in chat, in a group chat, or on Telegram. They plan your week in Google Calendar, write emails for you to approve, read your GitHub repositories, and run tasks on a schedule. With an [Altana](https://altana.network) smart agentic wallet, they also move money for you on Celo: sending stablecoins and CELO, swapping on Uniswap, lending on Aave, and converting between USD₮ and local stablecoins on [Textile FX](https://app.textilecredit.com). The wallet stays yours. Each agent acts through a key you grant and can revoke, and nothing is sent until you approve it.

Built for [Agents Open for Business](https://www.loops.house/agents-open-for-business) on Celo.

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
  - Altana, Uniswap, Aave and Textile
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

You need Node 22+, pnpm and Docker.

```bash
# Postgres (port 5433) and the Inngest Dev Server (port 8288)
docker compose -f backend/docker-compose.yml up -d
docker compose -f inngest/docker-compose.yml up -d

# API on :3000
cd backend
cp .env.example .env        # fill in JWT_SECRET and SECRETS_ENCRYPTION_KEY at least
pnpm install
pnpm db:migrate
pnpm start:dev

# App on :3001 (in another terminal)
cd client
cp .env.example .env.local
pnpm install
pnpm dev
```

Open http://localhost:3001, sign up, add a model key in Settings, and create your first agent. Google, GitHub and Textile need their own keys in `backend/.env`; the example file says which.

## Tests

```bash
cd backend
pnpm test        # unit
pnpm test:e2e    # API end to end, against the local Postgres (chains and models are faked)
```
