"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRightIcon, CopyIcon, SparklesIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import type { LimitlessAccount } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

/*
 * Live bets on Limitless: the user's own Limitless account, which makbots
 * makes for their Privy wallet in one click (as a Limitless partner). The
 * wallet signs every bet and holds the USDC on Base.
 */

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n)
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

/** Makes (or finds again) the account: for this page and a chat's setup card. Throws the refusal in words. */
export function useConnectLimitless() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const connect = useMutation(trpc.limitless.connect.mutationOptions())
  return React.useCallback(async () => {
    const account = await connect.mutateAsync()
    await queryClient.invalidateQueries(trpc.limitless.account.queryFilter())
    return account
  }, [connect, queryClient, trpc])
}

/** Make the account, or the account once made: the wallet it's for, its USDC, and how to add more. */
export function LimitlessAccountSection() {
  const trpc = useTRPC()
  const account = useQuery(trpc.limitless.account.queryOptions())
  return (
    <section className="flex flex-col gap-3" aria-labelledby="limitless-account">
      <div className="flex flex-col gap-1">
        <h2 id="limitless-account" className="t-label text-g-1">
          Live bets
        </h2>
        <p className="t-side text-g-3">
          Real money, from your own Limitless account on Base. Agents bet only within the rules you set for each one
          below.
        </p>
      </div>
      {account.isPending ? (
        <Skeleton className="h-24 w-full rounded-(--g-r-xl)" />
      ) : account.error ? (
        <p className="t-side text-(--g-danger)">{errorInfo(account.error).message}</p>
      ) : account.data.connected ? (
        <ConnectedAccount account={account.data} />
      ) : account.data.available ? (
        <CreateAccount />
      ) : (
        <p className="rounded-(--g-r-xl) bg-background p-4 t-side text-g-3 shadow-xs ring-1 ring-border/70">
          Live bets on Limitless aren&apos;t switched on for makbots yet. Practice bets work now, at Limitless&apos;s
          real prices.
        </p>
      )}
    </section>
  )
}

function CreateAccount() {
  const connect = useConnectLimitless()
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string>()
  const create = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await connect()
      toast.add({ title: "Limitless account ready", type: "success" })
    } catch (e) {
      setError(errorInfo(e).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-4 rounded-(--g-r-xl) bg-background p-4 shadow-xs ring-1 ring-border/70">
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 t-side text-g-2">
        <li>makbots makes your Limitless account for your Privy wallet: the wallet signs to prove it owns it.</li>
        <li>The wallet signs every bet and holds your USDC and shares on Base. makbots never holds your money.</li>
        <li>The first bet also lets Limitless&apos;s exchange use the wallet&apos;s USDC (a small network fee on Base).</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void create()} disabled={busy}>
          {busy ? <Spinner data-icon="inline-start" /> : <SparklesIcon data-icon="inline-start" />}
          {busy ? "Making your account…" : "Create Limitless account"}
        </Button>
        <span className="t-meta text-g-3">
          Needs your Privy wallet connected. Limitless isn&apos;t available in the US and a few other places.
        </span>
      </div>
      {error && (
        <p role="alert" className="t-meta text-(--g-danger)">
          {error}
        </p>
      )}
    </div>
  )
}

function ConnectedAccount({ account }: { account: Extract<LimitlessAccount, { connected: true }> }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [confirm, setConfirm] = React.useState(false)
  const disconnect = useMutation(
    trpc.limitless.disconnect.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(trpc.limitless.account.queryFilter())
        toast.add({ title: "Limitless disconnected", type: "success" })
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
          <span className="t-caption text-g-4">USDC to bet with, on Base</span>
          <span className="text-[24px] leading-8 font-semibold tracking-tight text-g-1 tabular-nums">
            {account.balanceUsd === null ? "—" : money(account.balanceUsd)}
          </span>
        </div>
        <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-(--g-st-done-soft) px-2.5 t-caption text-(--g-st-done-text)">
          <span className="size-1.5 rounded-full bg-(--g-st-done)" />
          Ready to bet
        </span>
      </div>
      <dl className="grid gap-x-4 gap-y-1.5 t-side sm:grid-cols-[auto_1fr]">
        <dt className="text-g-3">Owned by</dt>
        <dd className="flex items-center gap-1 text-g-1 tabular-nums">
          Your Privy wallet · {short(account.account)}
          <a href={account.link} target="_blank" rel="noreferrer" aria-label="Open on Basescan" className="text-g-3 hover:text-g-1">
            <ArrowUpRightIcon className="size-3.5" />
          </a>
        </dd>
        <dt className="text-g-3">Limitless profile</dt>
        <dd className="text-g-1 tabular-nums">#{account.profileId}</dd>
      </dl>
      <div className="flex flex-col gap-1 border-t border-border/60 pt-3 t-side text-g-3">
        <span className="t-label text-g-1">Add funds</span>
        <span>Send USDC on Base to your Privy wallet, with a little ETH on Base for network fees.</span>
        <button
          type="button"
          onClick={() => void copy(account.account)}
          className="mt-1 flex w-fit items-center gap-1.5 rounded-(--g-r-ctl) bg-foreground/[0.05] px-2.5 py-1 font-mono text-[12px] text-g-1 outline-hidden hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {account.account}
          <CopyIcon className="size-3.5 text-g-3" />
        </button>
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
          {confirm ? "Forget it here" : "Disconnect"}
        </Button>
        {confirm && (
          <span className="t-meta text-g-3">
            The account and your funds stay yours on Limitless; agents can&apos;t bet there until you connect again.
          </span>
        )}
      </div>
    </div>
  )
}
