"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRightIcon, CopyIcon, KeyRoundIcon, PauseIcon, PlayIcon, ShieldCheckIcon } from "lucide-react"

import { AgentAvatar } from "@/components/agents/agent-avatar"
import { useWorkspace } from "@/components/agents/use-workspace"
import { TicketField } from "@/components/apps/perps-ticket"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import type { Agent, PolymarketAccount, PredictionRules } from "@/lib/api/types"
import { displayName } from "@/lib/agents"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/*
 * Live bets on Polymarket: the user's own account (their Builder key; a
 * Deposit Wallet their Privy wallet owns), and each agent's betting rules,
 * checked in code before every live bet.
 */

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n)
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const BUILDERS_URL = "https://polymarket.com/settings?tab=builder"

// ---- Account ----

/** Connect with a Builder key, or the account once connected: its Deposit Wallet, pUSD, and how to add funds. */
export function PolymarketAccountSection() {
  const trpc = useTRPC()
  const account = useQuery(trpc.polymarket.account.queryOptions())
  return (
    <section className="flex flex-col gap-3" aria-labelledby="polymarket-account">
      <div className="flex flex-col gap-1">
        <h2 id="polymarket-account" className="t-label text-g-1">
          Live bets
        </h2>
        <p className="t-side text-g-3">
          Real money, from your own Polymarket account. Agents bet only within the rules you set for each one below.
        </p>
      </div>
      {account.isPending ? (
        <Skeleton className="h-24 w-full rounded-(--g-r-xl)" />
      ) : account.error ? (
        <p className="t-side text-(--g-danger)">{errorInfo(account.error).message}</p>
      ) : account.data.connected ? (
        <ConnectedAccount account={account.data} />
      ) : (
        <PolymarketConnectForm />
      )}
    </section>
  )
}

/** The Builder key form: on the Polymarket page, and in a chat's setup card (which carries on once it's connected). */
export function PolymarketConnectForm({ onConnected }: { onConnected?: () => void }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const id = React.useId()
  const [key, setKey] = React.useState("")
  const [secret, setSecret] = React.useState("")
  const [passphrase, setPassphrase] = React.useState("")
  const connect = useMutation(
    trpc.polymarket.connect.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.polymarket.account.queryFilter())
        toast.add({ title: "Polymarket connected", type: "success" })
        onConnected?.()
      },
    }),
  )
  const ready = key.trim().length >= 8 && secret.trim().length >= 8 && passphrase.trim().length >= 4

  return (
    <form
      className="flex flex-col gap-4 rounded-(--g-r-xl) bg-background p-4 shadow-xs ring-1 ring-border/70"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) connect.mutate({ key: key.trim(), secret: secret.trim(), passphrase: passphrase.trim() })
      }}
    >
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 t-side text-g-2">
        <li>
          On polymarket.com, open{" "}
          <a href={BUILDERS_URL} target="_blank" rel="noreferrer" className="text-primary hover:underline">
            Settings → Builders
          </a>{" "}
          and create a Builder API key.
        </li>
        <li>Paste its key, secret and passphrase here.</li>
        <li>
          makbots sets up your Polymarket Deposit Wallet in the background. Your Privy wallet owns it and signs every
          bet; makbots keeps the key encrypted to place them.
        </li>
      </ol>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field id={`${id}-key`} label="API key" value={key} onChange={setKey} />
        <Field id={`${id}-secret`} label="Secret" value={secret} onChange={setSecret} secret />
        <Field id={`${id}-pass`} label="Passphrase" value={passphrase} onChange={setPassphrase} secret />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={!ready || connect.isPending}>
          {connect.isPending ? <Spinner data-icon="inline-start" /> : <KeyRoundIcon data-icon="inline-start" />}
          {connect.isPending ? "Setting up…" : "Connect"}
        </Button>
        <span className="t-meta text-g-3">Needs your Privy wallet connected. Polymarket isn&apos;t available in every country.</span>
      </div>
      {connect.error && (
        <p role="alert" className="t-meta text-(--g-danger)">
          {errorInfo(connect.error).message}
        </p>
      )}
    </form>
  )
}

function Field({
  id,
  label,
  value,
  onChange,
  secret = false,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  secret?: boolean
}) {
  return (
    <label htmlFor={id} className="flex min-w-0 flex-col gap-1">
      <span className="t-caption text-g-4">{label}</span>
      <Input
        id={id}
        type={secret ? "password" : "text"}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}

function ConnectedAccount({ account }: { account: Extract<PolymarketAccount, { connected: true }> }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [confirm, setConfirm] = React.useState(false)
  const disconnect = useMutation(
    trpc.polymarket.disconnect.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.polymarket.account.queryFilter())
        toast.add({ title: "Polymarket disconnected", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't disconnect", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text)
    toast.add({ title: "Address copied", type: "success" })
  }

  return (
    <div className="flex flex-col gap-3 rounded-(--g-r-xl) bg-background p-4 shadow-xs ring-1 ring-border/70">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="t-caption text-g-4">pUSD to bet with</span>
          <span className="text-[24px] leading-8 font-semibold tracking-tight text-g-1 tabular-nums">
            {account.balanceUsd === null ? "—" : money(account.balanceUsd)}
          </span>
        </div>
        <span
          className={cn(
            "inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 t-caption",
            account.ready
              ? "bg-(--g-st-done-soft) text-(--g-st-done-text)"
              : "bg-(--g-st-needs-soft) text-(--g-st-needs-text)",
          )}
        >
          <span className={cn("size-1.5 rounded-full", account.ready ? "bg-(--g-st-done)" : "bg-(--g-st-needs)")} />
          {account.ready ? "Ready to bet" : "Still setting up: connect again to finish"}
        </span>
      </div>
      <dl className="grid gap-x-4 gap-y-1.5 t-side sm:grid-cols-[auto_1fr]">
        {account.depositWallet && (
          <>
            <dt className="text-g-3">Deposit Wallet</dt>
            <dd className="flex items-center gap-1 text-g-1 tabular-nums">
              {short(account.depositWallet)}
              {account.link && (
                <a
                  href={account.link}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open on Polygonscan"
                  className="text-g-3 hover:text-g-1"
                >
                  <ArrowUpRightIcon className="size-3.5" />
                </a>
              )}
            </dd>
          </>
        )}
        <dt className="text-g-3">Owned by</dt>
        <dd className="text-g-1 tabular-nums">Your Privy wallet · {short(account.signer)}</dd>
        <dt className="text-g-3">Builder key</dt>
        <dd className="text-g-1 tabular-nums">…{account.keyHint}</dd>
      </dl>
      <div className="flex flex-col gap-1 border-t border-border/60 pt-3 t-side text-g-3">
        <span className="t-label text-g-1">Add funds</span>
        <span>
          Ask an agent to add USDC from your Privy wallet (on Base, Arbitrum, Polygon or Optimism), or send at least $3
          of USDC on one of those to the address below. It arrives as pUSD in a few minutes.
        </span>
        {account.bridgeAddress && (
          <button
            type="button"
            onClick={() => void copy(account.bridgeAddress!)}
            className="mt-1 flex w-fit items-center gap-1.5 rounded-(--g-r-ctl) bg-foreground/[0.05] px-2.5 py-1 font-mono text-[12px] text-g-1 outline-hidden hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {account.bridgeAddress}
            <CopyIcon className="size-3.5 text-g-3" />
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {confirm && (
          <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
            Keep
          </Button>
        )}
        <Button
          size="sm"
          variant={confirm ? "destructive" : "ghost"}
          disabled={disconnect.isPending}
          onClick={() => (confirm ? disconnect.mutate() : setConfirm(true))}
        >
          {disconnect.isPending && <Spinner data-icon="inline-start" />}
          {confirm ? "Forget the key" : "Disconnect"}
        </Button>
        {confirm && (
          <span className="t-meta text-g-3">
            The Deposit Wallet and its funds stay yours on Polymarket; agents can&apos;t bet until you connect again.
          </span>
        )}
      </div>
    </div>
  )
}

// ---- Rules ----

const USD = /^\d+(\.\d{1,2})?$/
const CEILING = 100_000

/** Every rule, as typed: nothing is filled in for a new agent. */
export type PredictionRulesDraft = {
  maxBetUsd: string
  maxDailyUsd: string
  maxOpenUsd: string
  autonomy: PredictionRules["autonomy"]
  paused: boolean
}

export const predictionDraftOf = (r: Partial<PredictionRules> | null | undefined): PredictionRulesDraft => ({
  maxBetUsd: r?.maxBetUsd ? String(r.maxBetUsd) : "",
  maxDailyUsd: r?.maxDailyUsd ? String(r.maxDailyUsd) : "",
  maxOpenUsd: r?.maxOpenUsd ? String(r.maxOpenUsd) : "",
  autonomy: r?.autonomy ?? "autopilot",
  paused: r?.paused ?? false,
})

/** The draft as rules to save, or what's still missing or wrong, in words. */
export function predictionRulesFrom(d: PredictionRulesDraft): { rules: PredictionRules } | { missing: string[] } {
  const ok = (v: string) => USD.test(v) && Number(v) > 0 && Number(v) <= CEILING
  const missing: string[] = []
  if (!ok(d.maxBetUsd)) missing.push("a bet")
  if (!ok(d.maxDailyUsd)) missing.push("a day")
  if (!ok(d.maxOpenUsd)) missing.push("all open bets")
  if (missing.length) return { missing }
  const [bet, day, open] = [d.maxBetUsd, d.maxDailyUsd, d.maxOpenUsd].map(Number)
  if (bet > day) missing.push("a bet no more than a day")
  if (bet > open) missing.push("a bet no more than all open bets")
  if (missing.length) return { missing }
  return { rules: { maxBetUsd: bet, maxDailyUsd: day, maxOpenUsd: open, autonomy: d.autonomy, paused: d.paused } }
}

/** The rules' fields: three amounts, and autopilot or ask. */
export function PredictionRulesFields({
  draft: d,
  onChange,
  disabled = false,
}: {
  draft: PredictionRulesDraft
  onChange: (draft: PredictionRulesDraft) => void
  disabled?: boolean
}) {
  const id = React.useId()
  const set = <K extends keyof PredictionRulesDraft>(key: K, value: PredictionRulesDraft[K]) => onChange({ ...d, [key]: value })
  const bad = (v: string) => !!v && !USD.test(v)
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        <TicketField
          id={`${id}-bet`}
          label="A bet"
          prefix="$"
          placeholder="0"
          value={d.maxBetUsd}
          onChange={(v) => set("maxBetUsd", v)}
          invalid={bad(d.maxBetUsd)}
        />
        <TicketField
          id={`${id}-day`}
          label="A day"
          prefix="$"
          placeholder="0"
          value={d.maxDailyUsd}
          onChange={(v) => set("maxDailyUsd", v)}
          invalid={bad(d.maxDailyUsd)}
        />
        <TicketField
          id={`${id}-open`}
          label="All open bets"
          prefix="$"
          placeholder="0"
          value={d.maxOpenUsd}
          onChange={(v) => set("maxOpenUsd", v)}
          invalid={bad(d.maxOpenUsd)}
        />
      </div>
      <p className="t-meta text-g-3">
        The most one bet, a day of bets (UTC) and all open bets together may cost, in dollars.
      </p>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="t-caption text-g-4">Within the rules</span>
        <div role="radiogroup" aria-label="Within the rules" className="flex gap-0.5 rounded-(--g-r-lg) bg-foreground/[0.05] p-0.5">
          {(
            [
              { value: "autopilot", label: "Bet on its own" },
              { value: "ask", label: "Ask me each time" },
            ] as const
          ).map((o) => {
            const on = d.autonomy === o.value
            return (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => set("autonomy", o.value)}
                className={cn(
                  "flex h-8 min-w-0 flex-1 items-center justify-center truncate rounded-[calc(var(--g-r-lg)-2px)] px-2 t-label text-g-3 outline-hidden transition-[background-color,color,box-shadow] duration-150 hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50",
                  on && "bg-background text-g-1 shadow-(--g-sh-seg-thumb) dark:bg-foreground/[0.12]",
                )}
              >
                {o.label}
              </button>
            )
          })}
        </div>
      </div>
    </fieldset>
  )
}

/** The rules in one line. */
export const rulesSummary = (r: PredictionRules) =>
  [
    r.paused ? "Paused" : r.autonomy === "ask" ? "Asks first" : "Autopilot",
    `${money(r.maxBetUsd)} a bet`,
    `${money(r.maxDailyUsd)} a day`,
    `${money(r.maxOpenUsd)} open`,
  ].join(" · ")

/** Each agent with the venue (Polymarket…), and the rules it bets real money by there. */
export function PredictionRulesSection({ venue, venueName }: { venue: string; venueName: string }) {
  const trpc = useTRPC()
  const { agents } = useWorkspace()
  const list = useQuery(trpc.predictions.rules.queryOptions({ venue }))
  const rows = (list.data ?? []).flatMap((row) => {
    const agent = agents.find((a) => a.id === row.agentId)
    return agent ? [{ agent, row }] : []
  })

  return (
    <section className="flex flex-col gap-3" aria-labelledby="betting-rules">
      <div className="flex flex-col gap-1">
        <h2 id="betting-rules" className="t-label text-g-1">
          Betting rules
        </h2>
        <p className="t-side text-g-3">
          How much each agent may bet with real money, checked in code before every live bet. On autopilot it bets within
          them on its own; set it to ask if you&apos;d rather approve each one. An agent without rules can&apos;t bet.
        </p>
      </div>
      {list.isPending ? (
        <Skeleton className="h-20 w-full rounded-(--g-r-xl)" />
      ) : rows.length === 0 ? (
        <p className="t-side text-g-3">Give an agent access to {venueName} below to set its rules.</p>
      ) : (
        <ul className="-mx-2 flex flex-col divide-y divide-border/60">
          {rows.map(({ agent, row }) => (
            <AgentBettingRules key={agent.id} venue={venue} agent={agent} rules={row.rules} canBet={row.canBet} />
          ))}
        </ul>
      )}
    </section>
  )
}

function AgentBettingRules({
  venue,
  agent,
  rules,
  canBet,
}: {
  venue: string
  agent: Agent
  rules: PredictionRules | null
  canBet: boolean
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [editing, setEditing] = React.useState(false)
  const pause = useMutation(
    trpc.predictions.pause.mutationOptions({
      onSuccess: async (r) => {
        await queryClient.invalidateQueries(trpc.predictions.rules.queryFilter({ venue }))
        toast.add({ title: r.paused ? "Live bets paused" : "It may bet again", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't change it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const summary = rules
    ? rulesSummary(rules)
    : canBet
      ? "No rules yet: it can't bet real money"
      : "Odds and practice bets only"
  return (
    <li className="flex flex-col gap-3 px-2 py-3.5">
      <div className="flex items-center gap-3">
        <AgentAvatar name={agent.name} avatar={agent.avatar} className="size-9" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate t-label text-g-1">{displayName(agent.name)}</span>
          <span className={cn("t-meta", rules && !rules.paused ? "text-primary" : "text-g-3")}>{summary}</span>
        </span>
        {rules && (
          <Button
            size="sm"
            variant="ghost"
            disabled={pause.isPending}
            aria-label={rules.paused ? "Resume live bets" : "Pause live bets"}
            onClick={() => pause.mutate({ venue, agentId: agent.id, paused: !rules.paused })}
          >
            {pause.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : rules.paused ? (
              <PlayIcon data-icon="inline-start" />
            ) : (
              <PauseIcon data-icon="inline-start" />
            )}
            {rules.paused ? "Resume" : "Pause"}
          </Button>
        )}
        {canBet && (
          <Button size="sm" variant={rules ? "secondary" : "default"} onClick={() => setEditing((e) => !e)}>
            {editing ? "Done" : rules ? "Edit rules" : "Set rules"}
          </Button>
        )}
      </div>
      {editing && <BettingRulesForm venue={venue} agentId={agent.id} rules={rules} onSaved={() => setEditing(false)} />}
    </li>
  )
}

function BettingRulesForm({
  venue,
  agentId,
  rules,
  onSaved,
}: {
  venue: string
  agentId: string
  rules: PredictionRules | null
  onSaved: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [d, setD] = React.useState<PredictionRulesDraft>(() => predictionDraftOf(rules))
  const invalidate = () => queryClient.invalidateQueries(trpc.predictions.rules.queryFilter({ venue }))
  const save = useMutation(
    trpc.predictions.setRules.mutationOptions({
      onSuccess: async () => {
        await invalidate()
        toast.add({ title: "Rules saved", type: "success" })
        onSaved()
      },
      onError: (error) => toast.add({ title: "Couldn't save the rules", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const clear = useMutation(
    trpc.predictions.clearRules.mutationOptions({
      onSuccess: async () => {
        await invalidate()
        toast.add({ title: "Rules removed: it can't bet real money", type: "success" })
        onSaved()
      },
      onError: (error) => toast.add({ title: "Couldn't remove them", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const checked = predictionRulesFrom(d)

  return (
    <form
      className="flex flex-col gap-4 rounded-(--g-r-xl) bg-foreground/[0.025] p-4 sm:ml-12"
      onSubmit={(e) => {
        e.preventDefault()
        if ("rules" in checked) save.mutate({ venue, agentId, rules: checked.rules })
      }}
    >
      <PredictionRulesFields draft={d} onChange={setD} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={"missing" in checked || save.isPending}>
          {save.isPending ? <Spinner data-icon="inline-start" /> : <ShieldCheckIcon data-icon="inline-start" />}
          Save rules
        </Button>
        {rules && (
          <Button type="button" variant="ghost" disabled={clear.isPending} onClick={() => clear.mutate({ venue, agentId })}>
            Remove rules
          </Button>
        )}
        {"missing" in checked && <span className="t-meta text-g-3">Still to fill in: {checked.missing.join(", ")}</span>}
      </div>
    </form>
  )
}
