import Link from "next/link"
import {
  ArrowRight,
  CandlestickChart,
  Check,
  Cloud,
  FlaskConical,
  Gauge,
  KeyRound,
  Layers,
  MessageSquareText,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Users,
} from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { Button } from "@/components/ui/button"
import { AppPreview } from "@/components/landing/app-preview"
import { DownloadButton } from "@/components/landing/download-button"
import { LandingMotion } from "@/components/landing/landing-motion"
import { LiveViewDemo } from "@/components/landing/live-view-demo"
import { Marquee } from "@/components/landing/marquee"
import { WalkthroughVideo } from "@/components/landing/walkthrough-video"
import { BrandMark } from "@/components/brand-mark"

/** A trading session's four roles, with the agent every organisation starts with in each (backend: ROLE_BRIEFS). */
const CREW = [
  {
    name: "tiko",
    role: "Scout",
    job: "Scans all of Hyperliquid for the markets that are moving, busy or crowded, and adds the best few to the session.",
  },
  {
    name: "koko",
    role: "Analyst",
    job: "Reads the charts and brings the trader setups with an entry, a stop and a target, or sets a watch on a level that isn't there yet.",
  },
  {
    name: "boki",
    role: "Risk manager",
    job: "Reviews every trade before it opens: approves it, sizes it down, tightens its stop, or says no, with a reason.",
  },
  {
    name: "mak",
    role: "Trader",
    job: "Weighs the setups, proposes the trades worth taking, and manages what's open: moves stops, takes profit, closes.",
  },
]

/** A session, start to finish. */
const STEPS = [
  {
    Icon: Users,
    title: "Pick your crew",
    body: "Make a group with the agents you want and give each a role. Rewrite any agent's job in your own words.",
  },
  {
    Icon: SlidersHorizontal,
    title: "Set the money and the risk",
    body: "Put up USDC, pick how long it runs, and slide the risk meter: it fills in leverage, size, stops and a loss limit. Or start from a strategy.",
  },
  {
    Icon: MessageSquareText,
    title: "Let them trade",
    body: "They talk it through in the group chat and trade on their own for hours, waking each other when a price moves, a watch hits or a trade needs review.",
  },
  {
    Icon: Play,
    title: "Steer, then get the receipt",
    body: "Jump in any time: \u201cbe more careful\u201d, \u201c@mak close ETH\u201d, or change the settings mid-session. At the end, everything closes and you get the result.",
  },
]

/** What keeps an unattended session safe. */
const SAFETY = [
  {
    Icon: Gauge,
    title: "Limits held by code",
    body: "Leverage, size per trade, open positions, a stop on every trade, and a loss limit that ends the session. Checked on every order: agents can\u2019t talk their way past them.",
  },
  {
    Icon: ShieldCheck,
    title: "A risk meter",
    body: "One slider from careful to aggressive. It caps what any trade can lose, and keeps careful crews out of wild markets and trades against the trend.",
  },
  {
    Icon: FlaskConical,
    title: "Paper first",
    body: "Run a session at real prices with pretend money, and go live when the crew has earned it.",
  },
  {
    Icon: SlidersHorizontal,
    title: "Change it while it runs",
    body: "Markets, limits, risk and each agent\u2019s job: change them mid-session, and the crew adjusts on its next move.",
  },
  {
    Icon: KeyRound,
    title: "Your account, your money",
    body: "Live sessions trade your own Hyperliquid account. Makbots never holds your funds.",
  },
  {
    Icon: Sparkles,
    title: "Live data, never made up",
    body: "Prices, candles, funding and order books come straight from the exchange. Agents don\u2019t guess a number.",
  },
]

/** The templates every group can start from (backend: STRATEGY_TEMPLATES). */
const STRATEGIES = [
  "Hourly rotation",
  "Range scalper",
  "Movers desk",
  "Heart Burn",
  "Alts vs ETH",
  "Long-short momentum",
  "Trend gap",
  "Cross-asset starter",
  "Boomer",
  "Momentum rotation",
  "Three-timeframe agreement",
  "US-session trend",
  "20-day high hold",
  "Squeeze breakout",
]

/** What the crew trades, and what agents do one to one. */
const MARKETS = [
  {
    Icon: CandlestickChart,
    title: "Perps on Hyperliquid",
    body: "Long or short with leverage on BTC, ETH, SOL, HYPE and hundreds more, each trade with its own stop.",
  },
  {
    Icon: Layers,
    title: "Stocks, gold and FX",
    body: "Hyperliquid\u2019s other exchanges in the same session: Nvidia, Tesla, gold, silver, currencies and pre-IPO markets.",
  },
  {
    Icon: Trophy,
    title: "And one to one",
    body: "Talk to any agent on its own for prediction markets on Polymarket, spot swaps and limit orders, approved by you.",
  },
]

/** The AI providers an organisation can connect with its own key (backend/src/ai/ai-providers.ts). */
const PROVIDERS = ["Claude", "OpenAI", "Gemini", "Mistral", "Grok", "DeepSeek", "Groq", "OpenRouter", "Together AI"]

const CONTROL = [
  "Limits on every session: leverage, size, open positions, a stop on every trade, a loss limit",
  "A risk meter, enforced in code, that you can change while it runs",
  "Markets, limits and each agent\u2019s job, changed mid-session",
  "Stop it, or start a new one, any time: positions close at the price then",
  "Every message, review and trade in the group chat, and a receipt at the end",
]

const FAQ = [
  {
    q: "What is Makbots?",
    a: "A trading desk of AI agents. You put a crew in a group chat, give them a budget, a length of time and limits, and they trade Hyperliquid together on their own: a scout finds markets, an analyst plans trades, a risk manager checks each one and a trader places them. You watch it live, and step in whenever you like.",
  },
  {
    q: "What is a trading session?",
    a: "A run of 15 minutes to 3 days in which the crew trades a budget you put up. It ends when its time is up, when it hits its loss limit, or when you stop it; every position is closed then, and the result is posted in the chat with a receipt you can download.",
  },
  {
    q: "Paper or real money?",
    a: "Either. Paper sessions trade at real Hyperliquid prices with pretend money. Live sessions place real orders from your own Hyperliquid account.",
  },
  {
    q: "What stops them blowing up the account?",
    a: "Code, not promises. Every trade is checked against the session's limits and risk level before it opens: leverage, size, a stop on every trade, how much it may lose, how wild a market it may enter. The session ends itself at its loss limit.",
  },
  {
    q: "Can I step in while they trade?",
    a: "Any time. Write in the group chat (\u201cbe more careful\u201d, \u201c@mak close ETH\u201d) and they put it first. Or change the markets, limits, risk level and each agent\u2019s job while it runs.",
  },
  {
    q: "What can the crew trade?",
    a: "Perpetuals on Hyperliquid: crypto, plus stocks, gold, silver, FX and pre-IPO markets on its other exchanges. One to one, agents also bet on Polymarket, swap on Uniswap, 0x, Relay and Jupiter, and place limit orders through CoW Protocol, each one approved by you.",
  },
  {
    q: "Which AI models can I use?",
    a: "Claude, OpenAI, Gemini, Mistral, Grok, DeepSeek, Groq, OpenRouter and Together AI, with your own API key. Pick a default for the organisation, or a different model per agent.",
  },
  {
    q: "Does Makbots hold my funds?",
    a: "No. Live sessions trade your own Hyperliquid account, and wallets live in your own Privy app or Altana passkey wallet. You can cut agents off at any time.",
  },
  {
    q: "Desktop or browser?",
    a: "Both, with the same account: macOS, Windows 10 and 11, and Linux, or in the browser with nothing to install. The desktop app updates itself and keeps your crew a click away.",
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
    <div {...reveal()} className="mx-auto flex max-w-[680px] flex-col items-center gap-3 text-center">
      <p className="t-caption text-(--g-accent-text)">{eyebrow}</p>
      <h2 className="font-heading text-[32px] leading-[38px] font-semibold tracking-[-0.022em] text-g-1 sm:text-[40px] sm:leading-[46px]">
        {title}
      </h2>
      {body && <p className="t-lead text-g-3">{body}</p>}
    </div>
  )
}

/**
 * Makbots' front page, for visitors who aren't signed in (the proxy shows
 * it at /; always dark, whatever the app theme, so the live view glows):
 * what a trading crew is, the live view of one at work, how a session
 * runs, what keeps it safe, then the app to click around in. No pricing yet.
 */
export function LandingPage() {
  return (
    <div data-theme="dark" className="dark relative min-h-dvh overflow-x-clip bg-[#05060b] text-g-1">
      <LandingMotion />
      <div className="relative z-[2]">
        {/* Navigation */}
        <header className="sticky top-0 z-20 bg-[#05060bb3] shadow-[0_0_0_.5px_#ffffff14] backdrop-blur-[28px]">
          <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between gap-4 px-5 sm:px-8">
            <Link href="/" className="flex items-center gap-2.5" aria-label="Makbots home">
              <BrandMark />
              <span className="t-wordmark text-g-1">Makbots</span>
            </Link>
            <nav className="hidden items-center gap-1 t-label text-g-3 md:flex">
              {[
                ["#live", "Live view"],
                ["#how", "How it works"],
                ["#crew", "The crew"],
                ["#safety", "Safety"],
                ["#strategies", "Strategies"],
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
          {/* Hero, then the live view: the crew at work */}
          <section id="download" className="mx-auto flex w-full max-w-[1180px] scroll-mt-20 flex-col items-center gap-12 px-5 pt-14 sm:px-8 sm:pt-20">
            <div className="flex max-w-[760px] flex-col items-center gap-6 text-center">
              <div {...reveal(0)} className="flex items-end gap-1">
                {["tiko", "koko", "mak", "boki", "lilo"].map((name, index) => (
                  <span key={name} className="transition-transform duration-300 hover:-translate-y-2 hover:rotate-[-4deg]">
                    <AgentAvatar name={name} working beatDelay={index * 700} className={name === "mak" ? "size-20" : "size-11"} />
                  </span>
                ))}
              </div>
              <h1
                {...reveal(1)}
                className="font-heading text-[44px] leading-[48px] font-semibold tracking-[-0.03em] text-g-1 sm:text-[64px] sm:leading-[68px]"
              >
                An AI trading desk that{" "}
                <span className="bg-linear-to-r from-[#60a5fa] via-[#c084fc] to-[#34d399] bg-[length:200%_auto] bg-clip-text whitespace-nowrap text-transparent">
                  works as one.
                </span>
              </h1>
              <p {...reveal(2)} className="max-w-[640px] t-lead text-g-2">
                Put a crew of agents in a group chat, give them a budget and a strategy, and let them trade Hyperliquid
                together for hours. A scout finds the markets, an analyst plans the trades, a risk manager checks each one
                and a trader places them, within limits you set and code enforces.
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
            <div id="live" {...reveal(5)} className="flex w-full scroll-mt-20 flex-col items-center">
              <div className="relative w-full max-w-[1120px]">
                {/* The aura: the live view's own colours, glowing out behind it. */}
                <div
                  aria-hidden="true"
                  className="absolute -inset-10 -z-10 rounded-[48px] bg-[radial-gradient(50%_50%_at_50%_50%,#7c5cff40,transparent_70%),radial-gradient(30%_40%_at_15%_60%,#34d39926,transparent_70%),radial-gradient(30%_40%_at_85%_40%,#60a5fa30,transparent_70%)] blur-2xl"
                />
                <LiveViewDemo />
              </div>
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

          {/* How a session works */}
          <section id="how" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="How it works"
              title="Set it up in a minute. Let it run for hours."
              body="A trading session is a crew, a budget, a length of time and its limits. The rest is the crew's job."
            />
            <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map(({ Icon, title, body }, index) => (
                <li key={title} {...reveal(index)} className={`group flex flex-col gap-3 p-5 ${CARD}`}>
                  <span className="flex items-center justify-between">
                    <span className="flex size-10 items-center justify-center rounded-(--g-r-lg) bg-(--g-accent-soft) text-(--g-accent-text) transition-transform duration-300 group-hover:scale-110 group-hover:rotate-[-8deg]">
                      <Icon className="size-[18px]" aria-hidden="true" />
                    </span>
                    <span className="font-mono text-[13px] text-g-4">0{index + 1}</span>
                  </span>
                  <h3 className="t-heading text-g-1">{title}</h3>
                  <p className="t-body text-g-2">{body}</p>
                </li>
              ))}
            </ol>
          </section>

          {/* The crew */}
          <section id="crew" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="The crew"
              title="Four roles. One desk."
              body="Each agent has a job, and hands the work on to the next: tagged in the chat, woken when it's their turn. Hire more, or give them different models."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {CREW.map((agent, index) => (
                <article key={agent.name} {...reveal(index)} className={`group flex flex-col gap-3 p-5 ${CARD}`}>
                  <span className="w-fit transition-transform duration-300 group-hover:-translate-y-1 group-hover:rotate-[-6deg]">
                    <AgentAvatar name={agent.name} className="size-14" />
                  </span>
                  <div className="flex flex-col">
                    <h3 className="t-title text-g-1">{agent.role}</h3>
                    <p className="t-meta text-g-3 capitalize">{agent.name}, by default</p>
                  </div>
                  <p className="t-body text-g-2">{agent.job}</p>
                </article>
              ))}
            </div>
          </section>

          {/* Safety */}
          <section id="safety" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="Built to run unattended"
              title="They trade on their own. The rules don't bend."
              body="Agents decide what to trade. Code decides whether it fits."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {SAFETY.map(({ Icon, title, body }, index) => (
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

          {/* Strategies */}
          <section id="strategies" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="Strategies"
              title="Start from a playbook"
              body="Pull a strategy into a group and start trading from it, with its markets, limits and each role's instructions filled in. Save your own sessions as strategies too."
            />
            <ul {...reveal(1)} className="flex flex-wrap justify-center gap-2.5">
              {STRATEGIES.map((name) => (
                <li
                  key={name}
                  className="flex h-10 items-center gap-2 rounded-full bg-(--g-glass-card) px-4 t-label text-g-2 shadow-(--g-sh-shell) backdrop-blur-[28px] transition-transform duration-300 hover:-translate-y-0.5"
                >
                  <CandlestickChart className="size-4 text-(--g-accent-text)" aria-hidden="true" />
                  {name}
                </li>
              ))}
            </ul>
          </section>

          {/* Markets */}
          <section id="markets" className="mx-auto flex w-full max-w-[1120px] scroll-mt-20 flex-col gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="Markets"
              title="What the crew trades"
              body="Crypto, stocks, gold and currencies, from one Hyperliquid account."
            />
            <div className="grid gap-4 sm:grid-cols-3">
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

          {/* One to one: the app to click around in */}
          <section className="mx-auto flex w-full max-w-[1180px] flex-col items-center gap-10 px-5 sm:px-8">
            <SectionHead
              eyebrow="One to one"
              title="Or just ask an agent"
              body="Every agent also works on its own: check a price, read the order book, find a bet, set up a trade for you to approve."
            />
            <div {...reveal(1)} className="flex w-full flex-col items-center gap-3">
              <AppPreview />
              <p className="t-meta text-g-3">This is Makbots. Click around.</p>
            </div>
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

          {/* Control */}
          <section className="mx-auto w-full max-w-[1120px] px-5 sm:px-8">
            <div {...reveal()} className="grid items-center gap-10 rounded-(--g-r-2xl) bg-(--g-glass-card) p-6 shadow-(--g-sh-composer) backdrop-blur-[28px] sm:p-10 lg:grid-cols-2">
              <div className="flex flex-col gap-3">
                <span className="flex size-10 items-center justify-center rounded-(--g-r-lg) bg-(--g-st-done-soft) text-(--g-st-done)">
                  <ShieldCheck className="size-5" aria-hidden="true" />
                </span>
                <h2 className="font-heading text-[32px] leading-[38px] font-semibold tracking-[-0.022em] text-g-1">
                  You run the desk
                </h2>
                <p className="t-lead text-g-3">The crew does the work. You decide how far it may go, and change your mind any time.</p>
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

          {/* Last call */}
          <section className="mx-auto flex w-full max-w-[760px] flex-col items-center gap-6 px-5 text-center sm:px-8">
            <h2 {...reveal()} className="font-heading text-[32px] leading-[38px] font-semibold tracking-[-0.022em] text-g-1 sm:text-[40px] sm:leading-[46px]">
              Put your crew to work.
            </h2>
            <p {...reveal(1)} className="t-lead text-g-3">Start on paper. Go live when they&apos;ve earned it.</p>
            <div {...reveal(2)}>
              <DownloadButton />
            </div>
          </section>
        </main>

        <footer className="border-t border-(--g-line) bg-[#05060bb3] backdrop-blur-[28px]">
          <div className="mx-auto flex max-w-[1120px] flex-col items-start justify-between gap-4 px-5 py-8 sm:flex-row sm:items-center sm:px-8">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2.5">
                <BrandMark className="size-7" />
                <span className="t-label text-g-2">Makbots · AI agents that trade together</span>
              </div>
              <span className="t-meta text-g-4">© 2026 Makbots. Trading is risky: start on paper.</span>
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
