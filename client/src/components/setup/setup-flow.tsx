"use client"

import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"

import { ModelStep, ProvidersStep } from "@/components/auth/connect-ai-form"
import { MeetTeamStep } from "@/components/setup/meet-team-step"
import { WalletStep } from "@/components/setup/wallet-step"
import { toast } from "@/components/ui/toast"
import { START_TRADE } from "@/components/team/team-index"
import { useAnimation } from "@/hooks/use-animation"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { errorInfo } from "@/lib/api/errors"
import { ONBOARDING_STEPS, type Onboarding } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/** What each step is called, over the progress bar. */
const STEP_NAMES: Record<Onboarding, string> = {
  CONNECT_AI: "Connect your AI",
  CHOOSE_MODEL: "Choose a model",
  MEET_TEAM: "Meet your team",
  WALLET: "Set up your wallets",
}

/** How long a screen takes to leave before the next comes in (globals.css, m-step-out). */
const LEAVE_MS = 200

/**
 * Setting up a new account, one full screen at a time: connect your AI,
 * choose its model, meet mak and the team, set up the wallets. Each step is
 * saved as you reach it, so a reload (or coming back another day) picks up
 * where you were. Done → the app.
 */
export function SetupFlow({ initial }: { initial: Onboarding }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const reduced = useReducedMotion()
  const [step, setStep] = React.useState(initial)
  const [leaving, setLeaving] = React.useState(false)
  const save = useMutation(trpc.auth.updateMe.mutationOptions())
  const enter = useAnimation("step")

  /** Saves the step, and swaps the screen once the current one has left. */
  async function go(next: Onboarding) {
    const saved = save.mutateAsync({ onboarding: next }).catch(() => undefined)
    setLeaving(true)
    await Promise.all([saved, new Promise((r) => setTimeout(r, reduced ? 0 : LEAVE_MS))])
    setStep(next)
    setLeaving(false)
    window.scrollTo({ top: 0 })
  }

  /** Through: into the app. */
  async function finish() {
    try {
      await save.mutateAsync({ onboarding: null })
    } catch (error) {
      toast.add({ title: "Couldn't finish setting up", description: errorInfo(error).message, type: "error" })
      return
    }
    await queryClient.invalidateQueries(trpc.auth.me.queryFilter())
    // Straight to the group chat, the sidebar out and the new-trade form open
    // beside it (TeamChat). A full page load (see SignInForm): the router may
    // hold "/" as it was before signing in, a redirect to /signin. Not "/":
    // it goes to the chat last open in this browser, maybe another account's.
    document.cookie = "sidebar_state=true; path=/; max-age=604800"
    window.location.replace(`/team?${START_TRADE}`)
  }

  const index = ONBOARDING_STEPS.indexOf(step)
  return (
    <div className="flex flex-1 flex-col">
      <Progress index={index} name={STEP_NAMES[step]} />
      <div key={step} className="flex flex-1 flex-col pt-8 sm:pt-10" data-leaving={leaving || undefined} {...enter}>
        {step === "CONNECT_AI" && <ProvidersStep onContinue={() => void go("CHOOSE_MODEL")} />}
        {step === "CHOOSE_MODEL" && <ModelStep onBack={() => void go("CONNECT_AI")} onDone={() => go("MEET_TEAM")} />}
        {step === "MEET_TEAM" && <MeetTeamStep onContinue={() => void go("WALLET")} />}
        {step === "WALLET" && <WalletStep onDone={finish} />}
      </div>
    </div>
  )
}

/** A thin bar along the top: how far through setup you are, and this step's name. */
function Progress({ index, name }: { index: number; name: string }) {
  const total = ONBOARDING_STEPS.length
  return (
    <div className="sticky top-0 z-10 -mx-5 flex flex-col gap-2 px-5 pt-1 pb-3 sm:-mx-8 sm:px-8">
      <div className="flex items-baseline justify-between gap-3">
        <span className="t-label text-g-1">{name}</span>
        <span className="t-meta text-g-3 tabular-nums">
          {index + 1} of {total}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Setup"
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={index + 1}
        className="h-1 overflow-hidden rounded-full bg-secondary"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-700 ease-(--g-spring)"
          style={{ width: `${((index + 1) / total) * 100}%` }}
        />
      </div>
    </div>
  )
}
