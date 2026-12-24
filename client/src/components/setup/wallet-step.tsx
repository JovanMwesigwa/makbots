"use client"

import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowRightIcon, CheckIcon, FingerprintIcon, ShieldCheckIcon } from "lucide-react"

import { ALTANA_ON, AppIcon } from "@/components/apps/apps-catalog"
import { ChainLogo } from "@/components/apps/crypto-logos"
import { PrivyKeysForm } from "@/components/apps/privy-settings"
import { useConnectApp } from "@/components/apps/use-connect-app"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { ALTANA_FAMILIES } from "@/lib/altana"
import { errorInfo } from "@/lib/api/errors"
import type { Connection } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

/** A chain a wallet gives: its logo, its name, and what the wallet does there. */
type Chain = { key: string; name: string; note?: string; soon?: boolean }

/** The wallet providers, most chains first (Altana only when it's on: ALTANA_ON). */
const ALL_PROVIDERS: {
  key: "privy" | "altana"
  name: string
  description: string
  recommended?: boolean
  chains: Chain[]
}[] = [
  {
    key: "privy",
    name: "Privy",
    description: "A wallet in your own Privy app, on the most chains. Every payment waits for your approval.",
    recommended: true,
    chains: [
      { key: "ethereum", name: "Ethereum" },
      { key: "base", name: "Base" },
      { key: "arbitrum", name: "Arbitrum" },
      { key: "optimism", name: "Optimism" },
      { key: "polygon", name: "Polygon" },
      { key: "solana", name: "Solana" },
      { key: "sui", name: "Sui", note: "To receive" },
      { key: "tron", name: "Tron", note: "To receive" },
    ],
  },
  {
    key: "altana",
    name: "Altana",
    description: "A passkey wallet your agents pay from on their own, within limits you set on-chain.",
    chains: ALTANA_FAMILIES.map((f) => ({
      key: f.key,
      name: f.name,
      soon: f.soon,
      note: f.soon ? "Coming soon" : f.mainnet && f.testnet ? "Mainnet and testnet" : f.mainnet ? "Mainnet" : "Testnet",
    })),
  },
]

const PROVIDERS = ALL_PROVIDERS.filter((p) => ALTANA_ON || p.key !== "altana")
const ONE = PROVIDERS.length === 1

/** "0x12ab…9f3c". */
const short = (address: string) => (address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address)

/**
 * Setup's last step: the wallets your agents pay from, one row per
 * provider (Privy first: the most chains), each with the chains it gives,
 * opened to set it up. Set up one, both, or neither for now (they're in
 * Apps any time).
 */
export function WalletStep({ onDone }: { onDone: () => Promise<void> }) {
  const trpc = useTRPC()
  const connections = useQuery(trpc.integrations.list.queryOptions())
  const connected = (key: string) => connections.data?.find((c) => c.provider === key)
  const [finishing, setFinishing] = React.useState(false)
  // One row open at a time: the first one not set up yet (the list is
  // prefetched with the page, so it's known from the start).
  const [open, setOpen] = React.useState<string[]>(() => {
    const next = PROVIDERS.find((p) => !connected(p.key))
    return next ? [next.key] : []
  })

  const done = PROVIDERS.filter((p) => connected(p.key))
  // Privy's walkthrough plays large on arriving here (once), while Privy isn't set up.
  const [intro, setIntro] = React.useState(true)

  async function finish() {
    setFinishing(true)
    await onDone()
    setFinishing(false)
  }

  /** Set up: on to the next provider not set up yet, else closed. */
  const setUp = (key: string) => {
    const next = PROVIDERS.find((p) => p.key !== key && !connected(p.key))
    setOpen(next ? [next.key] : [])
  }

  return (
    <div className="flex flex-col">
      {/* Title and Continue side by side, so moving on is always in sight. */}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="t-display-sm text-g-1">{ONE ? "Set up your wallet" : "Set up your wallets"}</h1>
          <p className="t-body text-g-3">
            {ONE
              ? "The wallet your agents pay from and use dApps with, in your own Privy app."
              : "The wallets your agents pay from and use dApps with. Set up one or both: open a provider to start."}
          </p>
        </div>
        <Button
          size="lg"
          variant={done.length ? "default" : "secondary"}
          className="h-10 shrink-0 px-6"
          disabled={finishing}
          onClick={() => void finish()}
        >
          {finishing && <Spinner data-icon="inline-start" />}
          {done.length ? "Continue" : "Skip for now"}
          {done.length > 0 && !finishing && <ArrowRightIcon data-icon="inline-end" />}
        </Button>
      </div>
      <p className="mt-3 t-meta text-g-3" aria-live="polite">
        {done.length === 0
          ? "You can set them up later in Apps."
          : `${done.length} set up: ${done.map((p) => p.name).join(", ")}`}
      </p>

      <Accordion multiple={false} value={open} onValueChange={(value) => setOpen(value as string[])} className="mt-6 -mx-2 w-auto">
        {PROVIDERS.map((provider) => (
          <WalletRow
            key={provider.key}
            provider={provider}
            connection={connected(provider.key)}
            onSetUp={() => setUp(provider.key)}
            introVideo={intro}
            onIntroVideo={() => setIntro(false)}
          />
        ))}
      </Accordion>

      <p className="mt-5 flex gap-2 t-meta text-g-3">
        <ShieldCheckIcon className="mt-px size-3.5 shrink-0 text-primary" />
        {ONE
          ? "It works with every dApp on its chains, such as Uniswap, Aave, Relay and Textile."
          : "Both work with every dApp on the chains they share, such as Uniswap, Aave, Relay and Textile."}
      </p>
    </div>
  )
}

/** One provider: its name, the chains it gives and its status; open it to set it up. */
function WalletRow({
  provider,
  connection,
  onSetUp,
  introVideo,
  onIntroVideo,
}: {
  provider: (typeof PROVIDERS)[number]
  connection: Connection | undefined
  onSetUp: () => void
  /** Plays the walkthrough large when the form shows. */
  introVideo: boolean
  onIntroVideo: () => void
}) {
  const live = provider.chains.filter((c) => !c.soon)
  return (
    <AccordionItem value={provider.key} data-connected={connection ? true : undefined} className="border-border/60">
      <AccordionTrigger className="items-center gap-3.5 rounded-lg px-2 py-3.5 hover:bg-secondary/60 hover:no-underline">
        <AppIcon appKey={provider.key === "privy" ? "wallet" : "altana"} tile className="size-9" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-2">
            <span className="truncate t-body-strong text-g-1">{provider.name}</span>
            {provider.recommended && (
              <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] text-primary">
                Recommended
              </Badge>
            )}
          </span>
          <span className="flex items-center gap-2">
            <span className="flex -space-x-1">
              {live.map((c) => (
                <ChainLogo key={c.key} family={c.key} className="size-4 ring-2 ring-background" />
              ))}
            </span>
            <span className="truncate t-meta font-normal text-g-3">
              {live.length} chain{live.length === 1 ? "" : "s"}
            </span>
          </span>
        </span>
        {connection && (
          <span className="flex shrink-0 items-center gap-1 t-meta font-normal text-g-2">
            <CheckIcon className="size-4 text-primary" />
            Set up · {short(connection.accountEmail)}
          </span>
        )}
      </AccordionTrigger>
      <AccordionContent className="px-2 pt-1 pb-5">
        <div className="flex flex-col gap-4 sm:pl-[3.125rem]">
          <p className="t-side text-g-2">{provider.description}</p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
            {provider.chains.map((c) => (
              <li key={c.key} className={cn("flex min-w-0 items-center gap-2", c.soon && "opacity-45")}>
                <ChainLogo family={c.key} className="size-5" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate t-label text-g-1">{c.name}</span>
                  {c.note && <span className="truncate t-meta text-g-3">{c.note}</span>}
                </span>
              </li>
            ))}
          </ul>
          {connection ? (
            <p className="flex items-center gap-1.5 t-side text-g-2">
              <CheckIcon className="size-4 text-primary" />
              Set up. Its address is <span className="font-mono">{short(connection.accountEmail)}</span>.
            </p>
          ) : provider.key === "privy" ? (
            <PrivyKeysForm onConnected={onSetUp} autoPlayVideo={introVideo} onVideoAutoPlayed={onIntroVideo} />
          ) : (
            <AltanaCreate onCreated={onSetUp} />
          )}
        </div>
      </AccordionContent>
    </AccordionItem>
  )
}

/** Makes the Altana wallet with a passkey (Face ID, Touch ID…), right here. */
function AltanaCreate({ onCreated }: { onCreated: () => void }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const connectApp = useConnectApp()
  const [creating, setCreating] = React.useState(false)

  async function create() {
    setCreating(true)
    try {
      await connectApp.start("altana")
      await queryClient.invalidateQueries(trpc.integrations.list.queryFilter())
      onCreated()
    } catch (error) {
      toast.add({ title: "The wallet wasn't created", description: errorInfo(error).message, type: "error" })
    } finally {
      setCreating(false)
    }
  }

  return (
    <Button className="w-fit" onClick={() => void create()} disabled={creating}>
      {creating ? <Spinner data-icon="inline-start" /> : <FingerprintIcon data-icon="inline-start" />}
      {creating ? "Creating…" : "Create with passkey"}
    </Button>
  )
}
