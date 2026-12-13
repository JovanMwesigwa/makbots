import Link from "next/link"

import { AgentAvatar } from "@/components/agents/agent-avatar"

/** Mak in the middle, twice the size of the others (112px vs 56px). */
const CREW = ["lilo", "tuki", "mak", "koko", "boki"]
const LEAD = "mak"

/**
 * Sign in / sign up layout (app/(auth)/layout.tsx): one screen, no
 * scrolling. A centred block holds the headline (wide screens only) and the
 * form card side by side. The headline is the same for both pages and the
 * card has a fixed minimum height, so switching pages moves nothing. The
 * agents on the left do their "working" hop, each on its own beat.
 */
const HEADLINE = "AI agents for Web3 teams."
const SUBHEAD =
  "They run your ops and work onchain: pay, swap, lend and bridge across dApps, from wallets you control."

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-[960px] flex-1 flex-col px-5 sm:px-8">
        <header className="shrink-0 pt-4 sm:pt-6 lg:pt-10">
          <Link href="/" className="flex w-fit items-center gap-2.5" aria-label="Makbots home">
            <span className="flex size-8 items-center justify-center rounded-[30%] bg-primary t-wordmark text-primary-foreground">
              M
            </span>
            <span className="t-wordmark text-g-1">Makbots</span>
          </Link>
        </header>

        <main className="flex min-h-0 flex-1 items-center justify-center gap-16 py-3 sm:py-6">
          <section className="hidden min-w-0 flex-1 flex-col gap-5 lg:flex">
            {/* Feet on one line; a gentle wave: each one hops 0.7s after the one before. */}
            <div className="flex items-end gap-1">
              {CREW.map((name, index) => (
                <AgentAvatar
                  key={name}
                  name={name}
                  working
                  beatDelay={index * 700}
                  className={name === LEAD ? "size-28" : "size-14"}
                />
              ))}
            </div>
            <h1 className="max-w-md font-heading text-[40px] leading-[46px] font-semibold tracking-[-0.025em] text-g-1">
              {HEADLINE}
            </h1>
            <p className="max-w-md t-lead text-g-2">{SUBHEAD}</p>
          </section>

          <section className="flex w-full max-w-[400px] shrink-0 flex-col gap-3">
            <div className="rounded-[var(--g-r-dialog)] bg-(--g-glass-card) p-5 shadow-(--g-sh-dialog) backdrop-blur-[28px] sm:p-7">
              {children}
            </div>
            <p className="text-center t-meta text-g-3">
              By continuing, you agree to the{" "}
              <Link href="/terms" className="underline-offset-3 hover:text-g-1 hover:underline">
                Terms
              </Link>{" "}
              and{" "}
              <Link href="/privacy" className="underline-offset-3 hover:text-g-1 hover:underline">
                Privacy policy
              </Link>
              .
            </p>
          </section>
        </main>
      </div>
    </div>
  )
}
