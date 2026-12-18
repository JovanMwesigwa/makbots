import Link from "next/link"
import {
  ArrowLeftRight,
  ArrowRight,
  Cloud,
  Check,
  CandlestickChart,
  FlaskConical,
  Gauge,
  KeyRound,
  Landmark,
  Layers,
  MessageSquareText,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  Waypoints,
} from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { AppIcon } from "@/components/apps/apps-catalog"
import { ChainLogo } from "@/components/apps/crypto-logos"
import { Button } from "@/components/ui/button"
import { AppPreview } from "@/components/landing/app-preview"
import { DownloadButton } from "@/components/landing/download-button"
import { LandingMotion } from "@/components/landing/landing-motion"
import { Marquee } from "@/components/landing/marquee"
import { WalkthroughVideo } from "@/components/landing/walkthrough-video"
import { BrandMark } from "@/components/brand-mark"

/** The starting crew every organisation gets (backend/src/agents/default-agents.ts). */
const CREW = [
  { name: "mak", role: "Trader", job: "Watches your wallets and positions, briefs you each morning, and sets up trades for you to approve." },
  { name: "koko", role: "Customer support", job: "Answers your users by email, checks their transactions onchain, and never asks for a seed phrase." },
  { name: "boki", role: "Partnerships and BD", job: "Keeps your partnerships pipeline moving and drafts the intros and follow-ups for you to send." },
  { name: "tiko", role: "Engineering ops", job: "Triages GitHub issues into Linear, watches CI and writes release notes from merged pull requests." },
]

/** The AI providers an organisation can connect with its own key (backend/src/ai/ai-providers.ts). */
const PROVIDERS = ["Claude", "OpenAI", "Gemini", "Mistral", "Grok", "DeepSeek", "Groq", "OpenRouter", "Together AI"]

/** What agents trade, and where (Hyperliquid, Polymarket, the swap apps, CoW Protocol). */
const MARKETS = [
  {
    Icon: CandlestickChart,
    title: "Perps on Hyperliquid",
    body: "Go long or short with leverage on BTC, ETH, SOL and hundreds more, with a stop-loss and take-profit on every position.",
  },
  {
    Icon: Layers,
    title: "Stocks, gold and pre-IPO",
    body: "Hyperliquid's other exchanges, from one search: Tesla, gold, silver, FX, even Anthropic and OpenAI.",
  },
  {
    Icon: Trophy,
    title: "Prediction markets",
    body: "Bet on games, elections, crypto and more on Polymarket. Agents find the markets worth a look and show the odds.",
  },
  {
    Icon: FlaskConical,
    title: "Practise first",
    body: "Try any bet or strategy on paper, at real prices, before a real dollar goes in.",
  },
  {
    Icon: ArrowLeftRight,
    title: "Spot swaps",
    body: "The best price across Uniswap, 0x, Relay and Jupiter, on EVM chains and Solana.",
  },
  {
    Icon: Target,
    title: "Limit orders",
    body: "Buy or sell at your price with CoW Protocol: free to place and cancel, filled when the market gets there.",
  },
]

/** Why trade through agents: what makes it fast, and what keeps it safe. */
const EDGE = [
  {
    Icon: MessageSquareText,
    title: "One message to a full order",
    body: "Say \u201clong BTC, $500 at 5x, stop at 95k\u201d or \u201c$10 on Liverpool to win\u201d. The agent builds the ticket: size, leverage, stop-loss and take-profit, or the odds and what you'd win.",
  },
  {
    Icon: ShieldCheck,
    title: "Nothing opens without you",
    body: "Every new position waits on a ticket you can change, then opens exactly as you approved it. Bets go straight through only within the limits you set. Close, or sell, in one tap.",
  },
  {
    Icon: Gauge,
    title: "Rules it can\u2019t talk its way past",
    body: "Set each agent\u2019s most leverage, largest trade and allowed markets. Code checks them before every order, and only you can change them.",
  },
  {
    Icon: Waypoints,
    title: "Fund it from any chain",
    body: "Deposit USDC to Hyperliquid straight from Base, Arbitrum, Optimism, Ethereum or Polygon with Circle\u2019s CCTP, and withdraw back the same way.",
  },
  {
    Icon: KeyRound,
    title: "Your keys, your wallets",
    body: "Trades run from your own Privy wallet. Makbots never holds your funds, and you can cut agents off at any time.",
  },
  {
    Icon: Sparkles,
    title: "Live markets, never made up",
    body: "Prices, order books, funding and odds come straight from the exchange, shown as cards in the chat. Agents don\u2019t guess a number.",
  },
]

/** Beyond trading: the rest of what agents do with your money. */
const ONCHAIN = [
  { Icon: Send, title: "Pay and send", body: "Pay people and invoices in stablecoins or any token, from the wallet you choose." },
  { Icon: Landmark, title: "Lend", body: "Supply and withdraw on Aave to put idle funds to work." },
  { Icon: Waypoints, title: "Bridge", body: "Move USDC and USDT between chains in seconds with Relay." },
]
/** The protocols and wallets agents work with (LIVE_APPS), and the chains they're on. */
const PROTOCOLS = [
  { key: "hyperliquid", name: "Hyperliquid" },
  { key: "polymarket", name: "Polymarket" },
  { key: "uniswap", name: "Uniswap" },
  { key: "aave", name: "Aave" },
  { key: "relay", name: "Relay" },
  { key: "zerox", name: "0x" },
  { key: "cow", name: "CoW Protocol" },
  { key: "jupiter", name: "Jupiter" },
  { key: "textile", name: "Textile" },
  { key: "wallet", name: "Privy" },
  { key: "altana", name: "Altana" },
]
const CHAINS = [
  { key: "ethereum", name: "Ethereum" },
  { key: "base", name: "Base" },
  { key: "arbitrum", name: "Arbitrum" },
  { key: "optimism", name: "Optimism" },
  { key: "polygon", name: "Polygon" },
  { key: "bnb", name: "BNB Chain" },
  { key: "celo", name: "Celo" },
  { key: "solana", name: "Solana" },
  { key: "tron", name: "Tron" },
]

/** The apps agents can use today (LIVE_APPS). */
const APPS = [
  { key: "gmail", name: "Gmail", body: "Send the emails you ask for, from your address." },
  { key: "google_calendar", name: "Google Calendar", body: "Find free times, book and move meetings." },
  { key: "github", name: "GitHub", body: "Read issues, pull requests and Actions." },
  { key: "linear", name: "Linear", body: "Read, create and update issues." },
  { key: "slack", name: "Slack", body: "Chat with your agents in your workspace." },
  { key: "telegram", name: "Telegram", body: "Message an agent from your phone." },
]

const CONTROL = [
  "Approve every new position, and change its size, leverage, stop-loss or take-profit first",
  "Trading rules for each agent: most leverage, largest trade and allowed markets",
  "Betting limits for each agent: per bet, per day and in open bets",
  "A spending limit for each agent, checked on every payment",
  "Every step an agent takes is in its chat, to read back",
]

const FAQ = [
  {
    q: "What is Makbots?",
    a: "AI agents that trade with you. Tell one what you want; it reads the markets, sets up the order on Hyperliquid, Polymarket, Uniswap, CoW Protocol or Jupiter, and opens it when you approve, from wallets you control. They also pay, lend and bridge, and handle work like support and partnerships.",
  },
  {
    q: "What can I trade?",
    a: "Perpetuals on Hyperliquid (crypto, plus stocks, gold, silver, FX and pre-IPO markets on its other exchanges), prediction markets on Polymarket, spot swaps through Uniswap, 0x, Relay and Jupiter, and limit orders through CoW Protocol.",
  },
  {
    q: "How do prediction market bets work?",
    a: "Ask about a game, an election or a price, and the agent shows the markets and their odds. Bet on paper to practise, or live from your own Polymarket account, which you connect with your own Builder key. Bets settle by themselves when the market is decided, and you see what you won.",
  },
  {
    q: "Does the AI trade on its own?",
    a: "Not unless you let it. The agent prepares each new position as a ticket and waits for you. For bets, you can set limits: bets within them go straight through, anything bigger asks. Code checks every order against your rules. Market data comes straight from the exchange.",
  },
  {
    q: "Which AI models can I use?",
    a: "Claude, OpenAI, Gemini, Mistral, Grok, DeepSeek, Groq, OpenRouter and Together AI, with your own API key. Pick a default for the organisation, or a different model per agent.",
  },
  {
    q: "Does Makbots hold my funds?",
    a: "No. Wallets live in your own Privy app or your own Altana passkey wallet. Agents can only use the networks and amounts you allow, and you can cut them off at any time.",
  },
  {
    q: "What can an agent do without asking me?",
    a: "Only what you've allowed. New positions always ask. Other actions ask by default; you can let an agent go ahead on its own for the things you trust it with, within its spending limits.",
  },
  {
    q: "Which chains does it work on?",
    a: "Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Chain, Celo and Solana, with bridging to Tron. Swaps, lending and bridges depend on what each protocol supports on that chain.",
  },
  {
    q: "Which computers does it run on?",
    a: "macOS (Apple silicon and Intel), Windows 10 and 11, and Linux (.deb and AppImage). It updates itself when there's a new version.",
  },
  {
    q: "Can I use it in a browser instead?",
    a: "Yes: the same account works on the web, with the same agents and chats. The desktop app keeps your crew a click (or Ctrl+Option+M) away and runs in the menu bar.",
  },
  {
    q: "How much does it cost?",
    a: "We haven't set pricing yet. Model usage is billed by your AI provider, on your own key.",
  },
]

/** The web app, signed up in the browser: no install. */
const CLOUD = "/signup"

/** A glass card that lifts and lights up under the cursor (landing.css). */
const CARD = "lp-card rounded-(--g-r-xl) bg-(--g-glass-card) shadow-(--g-sh-shell) backdrop-blur-[28px]"

/** Rises in as it scrolls into view, `index` steps after the one before. */
const reveal = (index = 0) =>
  ({ "data-reveal": "", style: { "--reveal-delay": `${index * 70}ms` } as React.CSSProperties })

function SectionHead({ eyebrow, title, body }: { eyebrow: string; title: string; body?: string }) {
  return (
    <div {...reveal()} className="mx-auto flex max-w-[640px] flex-col items-center gap-3 text-center">
      <p className="t-caption text-(--g-accent-text)">{eyebrow}</p>
      <h2 className="font-heading text-[32px] leading-[38px] font-semibold tracking-[-0.022em] text-g-1 sm:text-[40px] sm:leading-[46px]">
        {title}
      </h2>
      {body && <p className="t-lead text-g-3">{body}</p>}
    </div>
  )
}

/** A logo and its name, as a glass pill for the sliding rows. */
function Pill({ children, name }: { children: React.ReactNode; name: string }) {
  return (
    <span className="flex h-12 shrink-0 items-center gap-2.5 rounded-full bg-(--g-glass-card) py-2 pr-5 pl-2.5 shadow-(--g-sh-shell) backdrop-blur-[28px] transition-transform duration-300 hover:-translate-y-0.5">
      {children}
      <span className="t-label whitespace-nowrap text-g-1">{name}</span>
    </span>
  )
}

/**
 * Makbots' front page, for visitors who aren't signed in (the proxy shows
 * it at /; always light, whatever the app theme, via data-theme): download first, then the app to click around in,
 * then what it does, from what it actually does. No pricing yet.
 */
export function LandingPage() {
  return (
    <div data-theme="light" className="relative min-h-dvh overflow-x-clip text-g-1">
      <LandingMotion />
      <div className="relative z-[2]">
        {/* Navigation */}
        <header className="sticky top-0 z-20 bg-(--g-glass-milk) shadow-[0_0_0_.5px_#16224012] backdrop-blur-[28px]">
          <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between gap-4 px-5 sm:px-8">
            <Link href="/" className="flex items-center gap-2.5" aria-label="Makbots home">
              <BrandMark />
              <span className="t-wordmark text-g-1">Makbots</span>
            </Link>
            <nav className="hidden items-center gap-1 t-label text-g-3 md:flex">
              {[
                ["#walkthrough", "Walkthrough"],
                ["#markets", "Markets"],
                ["#why", "Why agents"],
                ["#agents", "Agents"],
                [CLOUD, "Cloud"],
                ["#faq", "FAQ"],
              ].map(([href, label]) => (
                <a key={href} href={href} className="rounded-full px-3 py-1.5 transition-colors hover:bg-(--g-hover) hover:text-g-1">
                  {label}
                </a>
              ))}
            </nav>
            {/* Straight to signing up (the web app); the hero offers the download. */}
            <Button className="rounded-full px-4 has-data-[icon=inline-end]:pr-3.5" nativeButton={false} render={<Link href={CLOUD} />}>
              Get Started
              <ArrowRight data-icon="inline-end" />
            </Button>
          </div>
        </header>

        <main className="flex flex-col gap-24 pb-24 sm:gap-32">
          {/* Hero: download first, then the app to click around in */}
          <section id="download" className="mx-auto flex w-full max-w-[1180px] scroll-mt-20 flex-col items-center gap-12 px-5 pt-14 sm:px-8 sm:pt-20">
            <div className="flex max-w-[720px] flex-col items-center gap-6 text-center">
              <div {...reveal(0)} className="flex items-end gap-1">
                {["koko", "boki", "mak", "tiko", "lilo"].map((name, index) => (
                  <span key={name} className="transition-transform duration-300 hover:-translate-y-2 hover:rotate-[-4deg]">
                    <AgentAvatar name={name} working beatDelay={index * 700} className={name === "mak" ? "size-20" : "size-11"} />
                  </span>
                ))}
              </div>
              <h1
                {...reveal(1)}
                className="font-heading text-[44px] leading-[48px] font-semibold tracking-[-0.03em] text-g-1 sm:text-[64px] sm:leading-[68px]"
              >
                Trade at the speed of{" "}
                <span className="bg-linear-to-r from-[#4371d0] via-[#7c64d8] to-[#4371d0] bg-[length:200%_auto] bg-clip-text whitespace-nowrap text-transparent">
                  a message.
                </span>
              </h1>
              <p {...reveal(2)} className="max-w-[600px] t-lead text-g-2">
                Tell an agent what you want. It reads the markets, sets up the trade or the bet on Hyperliquid,
                Polymarket, Uniswap, CoW or Jupiter, and places it when you approve. From your own wallets, within rules
                you set.
              </p>
              <div {...reveal(3)} className="flex flex-col items-center gap-3">
                <DownloadButton />
                <Link
                  href={CLOUD}
                  className="group flex items-center gap-1.5 rounded-full px-3 py-1 t-label text-g-2 transition-colors hover:bg-(--g-hover) hover:text-g-1"
                >
                  <Cloud className="size-4 text-(--g-accent-text)" aria-hidden="true" />
                  Or try it in the cloud, no install
                  <ArrowRight
                    className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              </div>
            </div>
            <div {...reveal(5)} className="flex w-full flex-col items-center gap-3">
              <AppPreview />
              <p className="t-meta text-g-3">This is Makbots. Click around: check a price, read the order book, find a bet, approve a trade.</p>
            </div>
          </section>

          {/* AI providers, sliding by */}
          <section className="flex w-full flex-col items-center gap-5">
            <p {...reveal()} className="flex items-center gap-1.5 t-label text-g-3">
              <Sparkles className="size-4 text-(--g-accent-text)" aria-hidden="true" /> Runs on the AI you already use
            </p>
            <Marquee speed={45} className="w-full max-w-[1120px]">
              {PROVIDERS.map((name) => (
                <span
                  key={name}
                  className="flex h-10 shrink-0 items-center rounded-full bg-(--g-glass-card) px-5 t-label whitespace-nowrap text-g-2 shadow-(--g-sh-shell) backdrop-blur-[28px]"
                >
                  {name}
                </span>
              ))}
            </Marquee>
          </section>

          {/* The walkthrough video */}
          <section id="walkthrough" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col items-center gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="Walkthrough"
              title="See it work, start to finish"
              body="A tour of Makbots: setting up, talking to your agents, and approving what they do."
            />
            <div {...reveal(1)} className="flex w-full justify-center">
              <WalkthroughVideo />
            </div>
          </section>

          {/* Markets */}
          <section id="markets" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="Markets"
              title="Everything you trade, in one chat"
              body="Perps, prediction markets, stocks, gold and spot, across exchanges and chains, from the same conversation."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {MARKETS.map(({ Icon, title, body }, index) => (
                <article key={title} {...reveal(index)} className={`group flex flex-col gap-3 p-5 ${CARD}`}>
                  <span className="flex size-10 items-center justify-center rounded-(--g-r-lg) bg-(--g-accent-soft) text-(--g-accent-text) transition-transform duration-300 group-hover:scale-110 group-hover:rotate-[-8deg]">
                    <Icon className="size-[18px]" aria-hidden="true" />
                  </span>
                  <h3 className="t-heading text-g-1">{title}</h3>
                  <p className="t-body text-g-2">{body}</p>
                </article>
              ))}
            </div>
          </section>

          {/* Why agents: fast to act, never on their own */}
          <section id="why" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="Why agents"
              title="Fast as a bot. Never without you."
              body="Agents do the reading, the maths and the order entry. You make the call, and your rules hold even when you're not looking."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {EDGE.map(({ Icon, title, body }, index) => (
                <article key={title} {...reveal(index)} className={`group flex flex-col gap-3 p-5 ${CARD}`}>
                  <span className="flex size-10 items-center justify-center rounded-(--g-r-lg) bg-(--g-st-done-soft) text-(--g-st-done) transition-transform duration-300 group-hover:scale-110 group-hover:rotate-[-8deg]">
                    <Icon className="size-[18px]" aria-hidden="true" />
                  </span>
                  <h3 className="t-heading text-g-1">{title}</h3>
                  <p className="t-body text-g-2">{body}</p>
                </article>
              ))}
            </div>
          </section>

          {/* The crew */}
          <section id="agents" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="Your team"
              title="A trader, and a crew"
              body="Every organisation starts with Mak, your trader, and three agents for the rest of the work. Rewrite their instructions, give them different models, or hire more."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {CREW.map((agent, index) => (
                <article key={agent.name} {...reveal(index)} className={`group flex flex-col gap-3 p-5 ${CARD}`}>
                  <span className="w-fit transition-transform duration-300 group-hover:-translate-y-1 group-hover:rotate-[-6deg]">
                    <AgentAvatar name={agent.name} className="size-14" />
                  </span>
                  <div className="flex flex-col">
                    <h3 className="t-title text-g-1 capitalize">{agent.name}</h3>
                    <p className="t-meta text-g-3">{agent.role}</p>
                  </div>
                  <p className="t-body text-g-2">{agent.job}</p>
                </article>
              ))}
            </div>
          </section>

          {/* Onchain */}
          <section id="onchain" className="flex w-full scroll-mt-20 flex-col gap-10">
            <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-10 px-5 sm:px-8">
              <SectionHead
                eyebrow="Onchain"
                title="Beyond trading"
                body="The same agents pay, lend and bridge from your own wallet, on the chains you pick, within the limits you set."
              />
              <div className="grid gap-4 sm:grid-cols-3">
                {ONCHAIN.map(({ Icon, title, body }, index) => (
                  <article key={title} {...reveal(index)} className={`group flex flex-col gap-3 p-5 ${CARD}`}>
                    <span className="flex size-10 items-center justify-center rounded-(--g-r-lg) bg-(--g-accent-soft) text-(--g-accent-text) transition-transform duration-300 group-hover:scale-110 group-hover:rotate-[-8deg]">
                      <Icon className="size-[18px]" aria-hidden="true" />
                    </span>
                    <h3 className="t-heading text-g-1">{title}</h3>
                    <p className="t-body text-g-2">{body}</p>
                  </article>
                ))}
              </div>
            </div>

            {/* Protocols and chains, sliding past in opposite directions */}
            <div {...reveal()} className="flex flex-col gap-3">
              <Marquee speed={50}>
                {PROTOCOLS.map((p) => (
                  <Pill key={p.key} name={p.name}>
                    <AppIcon appKey={p.key} tile className="size-8 rounded-full border-0 shadow-none" />
                  </Pill>
                ))}
              </Marquee>
              <Marquee speed={60} reverse>
                {CHAINS.map((c) => (
                  <Pill key={c.key} name={c.name}>
                    <ChainLogo family={c.key} className="size-8" />
                  </Pill>
                ))}
              </Marquee>
            </div>
          </section>

          {/* Apps */}
          <section id="apps" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="Apps"
              title="Works where your team works"
              body="Connect your own accounts in one step. Each agent only gets the apps you give it."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {APPS.map((app, index) => (
                <article key={app.key} {...reveal(index)} className={`group flex items-start gap-4 p-5 ${CARD}`}>
                  <span className="transition-transform duration-300 group-hover:scale-110 group-hover:rotate-[-6deg]">
                    <AppIcon appKey={app.key} tile />
                  </span>
                  <div className="flex flex-col gap-1">
                    <h3 className="t-heading text-g-1">{app.name}</h3>
                    <p className="t-body text-g-2">{app.body}</p>
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* Control */}
          <section className="mx-auto w-full max-w-[1120px] px-5 sm:px-8">
            <div {...reveal()} className="grid items-center gap-10 rounded-(--g-r-2xl) bg-(--g-glass-card) p-6 shadow-(--g-sh-composer) backdrop-blur-[28px] sm:p-10 lg:grid-cols-2">
              <div className="flex flex-col gap-3">
                <span className="flex size-10 items-center justify-center rounded-(--g-r-lg) bg-(--g-st-done-soft) text-(--g-st-done)">
                  <ShieldCheck className="size-5" aria-hidden="true" />
                </span>
                <h2 className="font-heading text-[32px] leading-[38px] font-semibold tracking-[-0.022em] text-g-1">
                  You stay in charge
                </h2>
                <p className="t-lead text-g-3">Agents do the work. You decide what they&apos;re allowed to do.</p>
              </div>
              <ul className="flex flex-col gap-2">
                {CONTROL.map((line, index) => (
                  <li
                    key={line}
                    {...reveal(index + 1)}
                    className="flex items-start gap-3 rounded-(--g-r-lg) px-3 py-2.5 t-body text-g-2 transition-colors hover:bg-(--g-hover)"
                  >
                    <Check className="mt-0.5 size-4 shrink-0 text-(--g-st-done)" aria-hidden="true" />
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* FAQ */}
          <section id="faq" className="mx-auto flex w-full max-w-[760px] scroll-mt-20 flex-col gap-8 px-5 sm:px-8">
            <SectionHead eyebrow="FAQ" title="Questions" />
            <div {...reveal()} className="flex flex-col rounded-(--g-r-xl) bg-(--g-glass-card) shadow-(--g-sh-shell) backdrop-blur-[28px]">
              {FAQ.map((item) => (
                <details key={item.q} className="group border-b border-(--g-line) px-5 transition-colors last:border-b-0 hover:bg-(--g-hover) open:bg-transparent">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 t-body-strong text-g-1 [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <span className="t-lead text-g-3 transition-transform duration-300 group-open:rotate-45" aria-hidden="true">
                      +
                    </span>
                  </summary>
                  <p className="pb-4 t-body text-g-2">{item.a}</p>
                </details>
              ))}
            </div>
          </section>

        </main>

        <footer className="border-t border-(--g-line) bg-(--g-glass-milk) backdrop-blur-[28px]">
          <div className="mx-auto flex max-w-[1120px] flex-col items-start justify-between gap-4 px-5 py-8 sm:flex-row sm:items-center sm:px-8">
            <div className="flex items-center gap-2.5">
              <BrandMark className="size-7" />
              <span className="t-label text-g-2">Makbots · AI agents that trade with you</span>
            </div>
            <nav className="flex gap-5 t-label text-g-3">
              <Link href="/privacy" className="hover:text-g-1">Privacy</Link>
              <Link href="/terms" className="hover:text-g-1">Terms</Link>
              <Link href={CLOUD} className="hover:text-g-1">Try it in the cloud</Link>
            </nav>
          </div>
        </footer>
      </div>
    </div>
  )
}
