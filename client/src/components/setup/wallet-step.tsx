"use client"

import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { CheckIcon, FingerprintIcon, SendIcon, ShieldCheckIcon } from "lucide-react"

import { APPS, AppIcon } from "@/components/apps/apps-catalog"
import { AddressMark, ChainLogo, TokenLogo } from "@/components/apps/crypto-logos"
import { useConnectApp } from "@/components/apps/use-connect-app"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useAnimation } from "@/hooks/use-animation"
import { ALTANA_FAMILIES } from "@/lib/altana"
import { errorInfo } from "@/lib/api/errors"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

const app = (key: string) => APPS.find((a) => a.key === key)

/** The dApps shown for "and other dApps": a few of the ones the wallet works with. */
const DAPPS = ["uniswap", "aave", "textile"]

/** How long "Your wallet is ready" shows before going into the app. */
const READY_MS = 1200

/** Which of a chain's networks the wallet is on. */
const networksOf = (family: (typeof ALTANA_FAMILIES)[number]) =>
  family.soon
    ? "Coming soon"
    : family.mainnet && family.testnet ? "Mainnet and testnet" : family.mainnet ? "Mainnet" : "Testnet"

/**
 * Setup's last step: the Altana wallet the agents share, what it's on, what
 * it holds and what agents can do with it, then made with a passkey. It can
 * wait (it's in Apps any time).
 */
export function WalletStep({ onDone }: { onDone: () => Promise<void> }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const connectApp = useConnectApp()
  const connections = useQuery(trpc.integrations.list.queryOptions())
  const wallet = connections.data?.find((c) => c.provider === "altana")
  const address = wallet?.accountEmail
  const [creating, setCreating] = React.useState(false)
  const [finishing, setFinishing] = React.useState(false)
  const pop = useAnimation("pop", { delay: 100 })
  const ready = useAnimation("pop")
  const altana = app("altana")

  async function create() {
    setCreating(true)
    try {
      await connectApp.start("altana")
      await queryClient.invalidateQueries(trpc.integrations.list.queryFilter())
    } catch (error) {
      toast.add({ title: "The wallet wasn't created", description: errorInfo(error).message, type: "error" })
      setCreating(false)
      return
    }
    setCreating(false)
  }

  async function skip() {
    setFinishing(true)
    await onDone()
    setFinishing(false)
  }

  // A wallet (just made, or made before a reload): a moment to see it's ready, then into the app.
  const enter = React.useEffectEvent(() => void onDone())
  React.useEffect(() => {
    if (!address) return
    const timer = setTimeout(enter, READY_MS)
    return () => clearTimeout(timer)
  }, [address])

  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col items-center gap-4 text-center">
        <span {...pop}>
          <AppIcon appKey="altana" tile className="size-16" />
        </span>
        <div className="flex flex-col gap-1.5">
          <h1 className="t-display-sm text-g-1">Create your wallet</h1>
          <p className="t-side text-g-3">
            One wallet your agents share and pay from, within limits you set. Made with Altana.
          </p>
        </div>
      </section>

      <Section title="Chains">
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {ALTANA_FAMILIES.map((family) => (
            <li
              key={family.key}
              className={cn(
                "flex flex-col items-center gap-2 rounded-lg bg-secondary/60 px-3 py-4 text-center",
                family.soon && "opacity-45",
              )}
            >
              <ChainLogo family={family.key} className="size-8" />
              <span className="flex flex-col">
                <span className="t-label text-g-1">{family.name}</span>
                <span className="t-meta text-g-3">{networksOf(family)}</span>
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Assets">
        <ul className="-mx-2 flex flex-col">
          <Row icon={<TokenLogo symbol="USDC" />} name="USDC and USDT" description="Dollar stablecoins, on every chain" />
          <Row
            icon={
              <span className="flex -space-x-2">
                {["ETH", "BNB", "CELO"].map((symbol) => (
                  <TokenLogo key={symbol} symbol={symbol} className="ring-2 ring-background" />
                ))}
              </span>
            }
            name="Each chain's coin"
            description="ETH, BNB and CELO, to pay network fees"
          />
          <Row
            icon={<span className="flex size-7 items-center justify-center rounded-full bg-secondary t-label text-g-1">+</span>}
            name="Your own tokens"
            description="Any token, added by its contract address"
          />
        </ul>
      </Section>

      <Section title="What your agents can do">
        <ul className="-mx-2 flex flex-col">
          <Row
            icon={
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <SendIcon className="size-4" />
              </span>
            }
            name="Send and pay"
            description={altana?.capabilities?.[1]}
          />
          <Row
            icon={
              <span className="flex -space-x-2.5">
                {DAPPS.map((key) => (
                  <AppIcon key={key} appKey={key} tile className="size-7 rounded-full shadow-none ring-2 ring-background" />
                ))}
              </span>
            }
            name="Use dApps"
            description={`Swap, lend and more on ${DAPPS.map((key) => app(key)?.name ?? key).join(", ")} and other dApps`}
          />
        </ul>
        {altana?.safeguard && (
          <p className="flex gap-2 pt-1 t-meta text-g-3">
            <ShieldCheckIcon className="mt-px size-3.5 shrink-0 text-primary" />
            {altana.safeguard}
          </p>
        )}
      </Section>

      <div className="sticky bottom-0 -mx-5 mt-auto flex flex-col gap-3 px-5 py-4 sm:-mx-8 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        {wallet ? (
          <>
            <span className="flex min-w-0 items-center gap-2.5" {...ready}>
              <AddressMark address={wallet.accountEmail} className="size-6" />
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-1 t-label text-g-1">
                  <CheckIcon className="size-3.5 text-primary" />
                  Your wallet is ready
                </span>
                <span className="truncate font-mono t-meta text-g-3">{wallet.accountEmail}</span>
              </span>
            </span>
            <span className="flex items-center gap-2 t-side text-g-3" aria-live="polite">
              <Spinner />
              Taking you in…
            </span>
          </>
        ) : (
          <>
            <Button variant="ghost" size="lg" className="h-10 text-g-3" onClick={() => void skip()} disabled={creating || finishing}>
              {finishing && <Spinner data-icon="inline-start" />}
              Skip for now
            </Button>
            <Button size="lg" className="h-10 px-6" onClick={() => void create()} disabled={creating || finishing || connections.isPending}>
              {creating ? <Spinner data-icon="inline-start" /> : <FingerprintIcon data-icon="inline-start" />}
              {creating ? "Creating…" : "Create wallet"}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="t-label text-g-1">{title}</h2>
      {children}
    </section>
  )
}

function Row({ icon, name, description }: { icon: React.ReactNode; name: string; description?: string }) {
  return (
    <li className="flex items-center gap-3.5 border-border/60 px-2 py-3 not-last:border-b">
      <span className="flex w-14 shrink-0 justify-center">{icon}</span>
      <span className="flex min-w-0 flex-col">
        <span className="t-label text-g-1">{name}</span>
        {description && <span className="t-meta text-g-3">{description}</span>}
      </span>
    </li>
  )
}
