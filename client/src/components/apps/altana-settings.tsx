"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronDownIcon, ExternalLinkIcon, FingerprintIcon, KeyRoundIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react"

import { notOn, useWalletKey } from "@/components/apps/agent-access"
import { ChainLogo, TokenLogo } from "@/components/apps/crypto-logos"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { registerAltanaIdentity, revokeAltanaSession } from "@/lib/altana"
import { errorInfo } from "@/lib/api/errors"
import type { AltanaChainFamily, AltanaChainKey, AltanaSettings } from "@/lib/api/types"
import { cn } from "@/lib/utils"
import { useTRPC } from "@/trpc/client"

const ADDRESS = /^0x[0-9a-fA-F]{40}$/

type Network = AltanaSettings["chains"][number]
type Asset = "USDC" | "USDT"

const modeName = (mainnet: boolean) => (mainnet ? "Mainnet" : "Testnet")
const networkLabel = (n: { familyName?: string; chainName?: string; mainnet: boolean }) =>
  `${n.familyName ?? n.chainName} · ${modeName(n.mainnet)}`

/** A row of a flat list, divided by a line: as "Agents who can use it". */
const ROW = "border-border/60 not-last:border-b"
const ROW_BODY = "flex w-full items-center gap-3 rounded-lg px-2 py-3.5 text-left"
/** Eases to its height (and fades) as it opens and closes. */
const PANEL =
  "h-(--collapsible-panel-height) overflow-hidden opacity-100 transition-[height,opacity] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none"

/**
 * What the user's agents may use on their Altana wallet: each chain's
 * testnet or mainnet, USDC and USDT, tokens of their own; and deleting the
 * wallet from makbots.
 */
export function AltanaSettingsPanel() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const settings = useQuery(trpc.integrations.altanaSettings.queryOptions())
  const saved = (data: AltanaSettings) => {
    queryClient.setQueryData(trpc.integrations.altanaSettings.queryKey(), data)
    void queryClient.invalidateQueries(trpc.integrations.list.queryFilter())
  }
  const failed = (title: string) => (error: unknown) =>
    toast.add({ title, description: errorInfo(error).message, type: "error" })

  const update = useMutation(
    trpc.integrations.updateAltanaSettings.mutationOptions({ onSuccess: saved, onError: failed("Couldn't save that") }),
  )
  const add = useMutation(
    trpc.integrations.addAltanaToken.mutationOptions({
      onSuccess: (data) => {
        saved(data)
        setAddress("")
      },
      onError: failed("Couldn't add the token"),
    }),
  )
  const remove = useMutation(
    trpc.integrations.removeAltanaToken.mutationOptions({ onSuccess: saved, onError: failed("Couldn't remove it") }),
  )

  const [address, setAddress] = React.useState("")
  const [tokenNetwork, setTokenNetwork] = React.useState<AltanaChainKey | "">("")

  if (settings.isPending) return <Skeleton className="h-64 w-full rounded-(--g-r-xl)" />
  if (!settings.data) return null
  const data = settings.data

  const chainsOn = data.chains.filter((c) => c.enabled).map((c) => c.key)
  const assetsOn = data.assets.filter((a) => a.enabled).map((a) => a.symbol as Asset)
  const save = (chains: AltanaChainKey[], assets: Asset[]) => update.mutate({ chains, assets })
  /** One network per chain: turning one on turns its other off. */
  const setChain = (family: AltanaChainFamily, network: AltanaChainKey | null) =>
    save(
      [...data.chains.filter((c) => c.enabled && c.family !== family).map((c) => c.key), ...(network ? [network] : [])],
      assetsOn,
    )

  const walletNetworks = data.chains.filter((c) => c.onWallet)
  const pickedNetwork = tokenNetwork || walletNetworks.find((c) => c.enabled)?.key || walletNetworks[0]?.key
  const validAddress = ADDRESS.test(address.trim())
  const oldWallet = data.chains.some((c) => !c.onWallet)

  return (
    <div className="flex flex-col gap-6">
      {oldWallet && (
        <p className="rounded-(--g-r-xl) bg-primary/5 px-4 py-3 t-side text-g-1">
          This wallet only works on {walletNetworks.map(networkLabel).join(", ")}. Delete it below, then create a new one
          for every network.
        </p>
      )}

      <div className="flex flex-col gap-1">
        <h3 className="t-label text-g-1">Networks</h3>
        <div className="-mx-2 flex flex-col">
          {groupByChain(data.chains).map((family) => (
            <ChainRow
              key={family.key}
              name={family.name}
              family={family.key}
              networks={family.networks}
              busy={update.isPending}
              onChange={(network) => setChain(family.key, network)}
            />
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <h3 className="t-label text-g-1">Tokens</h3>
        <ul className="-mx-2 flex flex-col">
          {data.assets.map((a) => (
            <li key={a.symbol} className={ROW}>
              <div className={ROW_BODY}>
                <TokenLogo symbol={a.symbol} className="size-9" />
                <label htmlFor={`asset-${a.symbol}`} className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate t-label text-g-1">{a.symbol}</span>
                  <span className={cn("truncate t-meta", a.enabled ? "text-primary" : "text-g-3")}>
                    {a.enabled ? "On" : "Off"}
                  </span>
                </label>
                <Switch
                  id={`asset-${a.symbol}`}
                  checked={a.enabled}
                  disabled={update.isPending}
                  onCheckedChange={(on) =>
                    save(chainsOn, on ? [...assetsOn, a.symbol as Asset] : assetsOn.filter((s) => s !== a.symbol))
                  }
                />
              </div>
            </li>
          ))}
          {data.customTokens.map((t) => (
            <li key={`${t.chain}-${t.address}`} className={ROW}>
              <div className={ROW_BODY}>
                <TokenLogo symbol={t.symbol} family={t.family} className="size-9" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate t-label text-g-1">{t.symbol}</span>
                  <span className="truncate t-meta text-g-3" title={t.address}>
                    {networkLabel(t)} · {short(t.address)}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${t.symbol}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate({ chain: t.chain, address: t.address })}
                >
                  <XIcon />
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {walletNetworks.length > 0 && (
          <form
            className="flex flex-col gap-2 pt-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault()
              if (validAddress && pickedNetwork) add.mutate({ chain: pickedNetwork, address: address.trim() })
            }}
          >
            <NativeSelect
              aria-label="Network"
              className="sm:w-44"
              value={pickedNetwork}
              onChange={(e) => setTokenNetwork(e.target.value as AltanaChainKey)}
            >
              {walletNetworks.map((c) => (
                <NativeSelectOption key={c.key} value={c.key}>
                  {networkLabel(c)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <InputGroup className="flex-1">
              <InputGroupInput
                aria-label="Token contract address"
                placeholder="Paste a token address"
                spellCheck={false}
                autoComplete="off"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                aria-invalid={address.trim() !== "" && !validAddress}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton type="submit" size="icon-xs" aria-label="Add token" disabled={!validAddress || add.isPending}>
                  {add.isPending ? <Spinner /> : <PlusIcon />}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </form>
        )}
      </div>

      <DailyCaps
        // Fresh from what's saved, after a save or a token turned on or off.
        key={JSON.stringify([data.dailyCap, data.caps])}
        dailyCap={data.dailyCap}
        caps={data.caps}
        onSaved={saved}
      />

      <WalletKey />

      <AgentIdentity />

      <DeleteWallet />
    </div>
  )
}

const CAP_AMOUNT = /^\d{1,12}(\.\d{1,6})?$/
const validCap = (v: string) => CAP_AMOUNT.test(v.trim()) && Number(v) > 0
/** "Any other token": the cap for a token without its own. */
const OTHER = ""

/**
 * The most the wallet's key may spend in a day, token by token (1 USDT
 * isn't 1 cNGN), and of any other token: the wallet enforces them on-chain.
 * New caps reach the key when it's updated with the passkey.
 */
function DailyCaps({
  dailyCap,
  caps,
  onSaved,
}: {
  dailyCap: string
  caps: AltanaSettings["caps"]
  onSaved: (data: AltanaSettings) => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const saved: Record<string, string> = Object.fromEntries([...caps.map((c) => [c.symbol, c.dailyCap]), [OTHER, dailyCap]])
  const [draft, setDraft] = React.useState(saved)
  const set = useMutation(
    trpc.integrations.setAltanaCap.mutationOptions({
      onSuccess: (data) => {
        onSaved(data)
        // The key carries the old caps until it's updated.
        void queryClient.invalidateQueries(trpc.integrations.altanaKey.queryFilter())
      },
      onError: (error) => toast.add({ title: "Couldn't save the caps", description: errorInfo(error).message, type: "error" }),
    }),
  )
  const rows = [...caps.map((c) => c.symbol), OTHER]
  const valid = rows.every((symbol) => validCap(draft[symbol] ?? ""))
  const changed = rows.some((symbol) => (draft[symbol] ?? "").trim() !== saved[symbol])

  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault()
        if (!valid || !changed) return
        set.mutate({
          dailyCap: draft[OTHER].trim(),
          caps: caps.map((c) => ({ symbol: c.symbol, dailyCap: draft[c.symbol].trim() })),
        })
      }}
    >
      <h3 className="t-label text-g-1">Daily caps</h3>
      <p className="t-meta text-g-3">
        The most the wallet can spend in a day, token by token. Fees count towards the network&apos;s coin. The
        wallet enforces them on-chain.
      </p>
      <ul className="-mx-2 flex flex-col pt-1">
        {rows.map((symbol) => {
          const value = draft[symbol] ?? ""
          return (
            <li key={symbol || "other"} className={ROW}>
              <div className={cn(ROW_BODY, "py-2.5")}>
                {symbol ? (
                  <TokenLogo symbol={symbol} className="size-9" />
                ) : (
                  <span className="size-9 shrink-0 rounded-full bg-secondary" />
                )}
                <label htmlFor={`cap-${symbol || "other"}`} className="min-w-0 flex-1 truncate t-label text-g-1">
                  {symbol || "Any other token"}
                </label>
                <InputGroup className="w-40">
                  <InputGroupInput
                    id={`cap-${symbol || "other"}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={value}
                    onChange={(e) => setDraft((d) => ({ ...d, [symbol]: e.target.value }))}
                    aria-invalid={value.trim() !== "" && !validCap(value)}
                  />
                  <InputGroupAddon align="inline-end" className="t-meta text-g-3">
                    a day
                  </InputGroupAddon>
                </InputGroup>
              </div>
            </li>
          )
        })}
      </ul>
      <Button type="submit" variant="secondary" className="mt-2 self-start" disabled={!valid || !changed || set.isPending}>
        {set.isPending && <Spinner data-icon="inline-start" />}
        Save caps
      </Button>
    </form>
  )
}

/**
 * The wallet's key, which agents spend through: whether it's set up and
 * covers what they may use now, and setting it up or updating it with the
 * passkey when it doesn't (a network or token turned on since, or expired).
 */
function WalletKey() {
  const trpc = useTRPC()
  const state = useQuery(trpc.integrations.altanaKey.queryOptions())
  const queryClient = useQueryClient()
  const walletKey = useWalletKey()
  const identity = useQuery(trpc.integrations.altanaIdentity.queryOptions())
  const revokedKey = useMutation(trpc.integrations.altanaKeyRevoked.mutationOptions())
  const [busy, setBusy] = React.useState(false)
  const [revoked, setRevoked] = React.useState<{ transactionHash: string; url?: string } | null>(null)
  const needs = state.data?.needs
  const key = state.data?.key
  const wallet = identity.data?.wallet

  const revoke = async () => {
    if (!key || !wallet) return
    setBusy(true)
    try {
      const done = await revokeAltanaSession(wallet, key.publicKey)
      await revokedKey.mutateAsync({ id: key.id })
      setRevoked(done)
      await queryClient.invalidateQueries(trpc.integrations.altanaKey.queryFilter())
      toast.add({ title: "Key revoked", type: "success" })
    } catch (error) {
      if (!(error instanceof Error && error.name === "NotAllowedError"))
        toast.add({ title: "Couldn't revoke it", description: errorInfo(error).message, type: "error" })
    } finally {
      setBusy(false)
    }
  }

  const setUp = async () => {
    setBusy(true)
    try {
      notOn(await walletKey())
      toast.add({ title: needs === "new" ? "Key set up" : "Key updated", type: "success" })
    } catch (error) {
      toast.add({ title: "Couldn't set it up", description: errorInfo(error).message, type: "error" })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <h3 className="t-label text-g-1">Key</h3>
      <div className={cn(ROW_BODY, "-mx-2")}>
        <KeyRoundIcon className="size-5 shrink-0 text-g-3" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate t-side text-g-1">Wallet key</span>
          <span className="truncate t-meta text-g-3">
            {!state.data
              ? "…"
              : needs === "new"
                ? "Not set up: agents can't spend yet"
                : needs === "renew"
                  ? (state.data.why ?? "Needs an update")
                  : `Ready until ${new Date(state.data.key!.expiresAt).toLocaleDateString()}`}
          </span>
        </div>
        {needs && (
          <Button size="sm" variant="secondary" onClick={() => void setUp()} disabled={busy}>
            {busy ? <Spinner data-icon="inline-start" /> : <FingerprintIcon data-icon="inline-start" />}
            {needs === "new" ? "Set up" : "Update"}
          </Button>
        )}
        {key?.status === "active" && wallet && (
          <AlertDialog>
            <AlertDialogTrigger render={<Button size="sm" variant="ghost" disabled={busy} />}>Revoke</AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Revoke the wallet key?</AlertDialogTitle>
                <AlertDialogDescription>
                  Agents can&apos;t spend from the wallet until you set up a new key.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => void revoke()}>
                  Revoke
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
      {revoked && (
        <div className={cn(ROW_BODY, "-mx-2")}>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="t-side text-g-1">Revoked</span>
            <span className="t-meta break-all text-g-3 select-all">{revoked.transactionHash}</span>
          </span>
          {revoked.url && (
            <Button
              size="sm"
              variant="ghost"
              nativeButton={false}
              render={<a href={revoked.url} target="_blank" rel="noreferrer" />}
            >
              <ExternalLinkIcon data-icon="inline-start" />
              View
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * The wallet's listing as an agent (ERC-8004), on each of its networks that
 * has a registry: its number there and public page, or registering it with
 * the passkey.
 */
function AgentIdentity() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const identity = useQuery(trpc.integrations.altanaIdentity.queryOptions())
  const registered = useMutation(trpc.integrations.altanaIdentityRegistered.mutationOptions())
  const [registering, setRegistering] = React.useState<AltanaChainKey | null>(null)

  if (!identity.data?.networks.length) return null
  const { wallet, networks } = identity.data

  const register = async (chain: AltanaChainKey) => {
    setRegistering(chain)
    try {
      const { agentId, transactionHash } = await registerAltanaIdentity(wallet, chain)
      queryClient.setQueryData(
        trpc.integrations.altanaIdentity.queryKey(),
        await registered.mutateAsync({ chain, agentId, transactionHash }),
      )
      toast.add({ title: `Registered as agent #${agentId}`, type: "success" })
    } catch (error) {
      if (!(error instanceof Error && error.name === "NotAllowedError"))
        toast.add({ title: "Couldn't register it", description: errorInfo(error).message, type: "error" })
    } finally {
      setRegistering(null)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <h3 className="t-label text-g-1">Agent identity</h3>
      <ul className="-mx-2 flex flex-col">
        {networks.map((n) => (
          <li key={n.key} className={ROW}>
            <div className={ROW_BODY}>
              <ChainLogo family={n.family} className="size-9" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate t-label text-g-1">{networkLabel(n)}</span>
                <span className={cn("truncate t-meta", n.agentId ? "text-primary" : "text-g-3")}>
                  {n.agentId ? `Agent #${n.agentId}` : "Not registered"}
                </span>
              </span>
              {n.agentId && n.page ? (
                <Button size="sm" variant="ghost" nativeButton={false} render={<a href={n.page} target="_blank" rel="noreferrer" />}>
                  View
                  <ExternalLinkIcon data-icon="inline-end" />
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => void register(n.key)} disabled={!!registering}>
                  {registering === n.key ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <FingerprintIcon data-icon="inline-start" />
                  )}
                  Register
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** A chain, as a row that opens onto a switch for its testnet and its mainnet. */
function ChainRow({
  name,
  family,
  networks,
  busy,
  onChange,
}: {
  name: string
  family: AltanaChainFamily
  networks: Network[]
  busy: boolean
  onChange: (network: AltanaChainKey | null) => void
}) {
  const on = networks.find((n) => n.enabled)
  const soon = networks.length > 0 && networks.every((n) => n.soon)
  const id = React.useId()

  return (
    <Collapsible className={ROW}>
      <CollapsibleTrigger className={cn("group transition-colors hover:bg-secondary/60", ROW_BODY, soon && "opacity-50")}>
        <ChainLogo family={family} className="size-9" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate t-label text-g-1">{name}</span>
          <span className={cn("truncate t-meta", on ? "text-primary" : "text-g-3")}>
            {soon ? "Coming soon" : on ? `${modeName(on.mainnet)} on` : "Off"}
          </span>
        </span>
        {busy && <Spinner className="size-4 text-g-3" />}
        <ChevronDownIcon className="size-4 shrink-0 text-g-3 transition-transform duration-200 group-data-panel-open:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className={PANEL}>
        <ul className="flex flex-col gap-1 px-2 pb-3 sm:pl-14">
          {[false, true].map((mainnet) => {
            const network = networks.find((n) => n.mainnet === mainnet)
            const switchId = `${id}-${mainnet ? "mainnet" : "testnet"}`
            return (
              <li key={switchId} className="flex items-center gap-3 py-2">
                <label htmlFor={switchId} className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="t-label text-g-1">{modeName(mainnet)}</span>
                  <span className={cn("t-meta", mainnet && network?.onWallet && !network.soon ? "text-amber-600 dark:text-amber-400" : "text-g-3")}>
                    {!network
                      ? "Not available yet"
                      : network.soon
                        ? "Coming soon"
                        : !network.onWallet
                        ? "Not on this wallet"
                        : mainnet
                          ? "Real money"
                          : "Free test tokens"}
                  </span>
                </label>
                <Switch
                  id={switchId}
                  checked={!!network?.enabled}
                  disabled={busy || !network?.onWallet || network.soon}
                  onCheckedChange={(checked) => onChange(checked && network ? network.key : null)}
                />
              </li>
            )
          })}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * Removes the wallet from makbots: agents lose it and their keys go. The
 * wallet itself stays on-chain with its money, on the user's passkey.
 */
function DeleteWallet() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const disconnect = useMutation(
    trpc.integrations.disconnect.mutationOptions({
      onSuccess: async () => {
        queryClient.removeQueries(trpc.integrations.altanaSettings.queryFilter())
        await Promise.all([
          queryClient.invalidateQueries(trpc.integrations.list.queryFilter()),
          queryClient.invalidateQueries(trpc.integrations.grants.queryFilter()),
          queryClient.invalidateQueries(trpc.integrations.altanaKey.queryFilter()),
        ])
        toast.add({ title: "Wallet deleted", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't delete it", description: errorInfo(error).message, type: "error" }),
    }),
  )

  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={<Button variant="destructive" className="self-start" disabled={disconnect.isPending} />}
      >
        {disconnect.isPending ? <Spinner data-icon="inline-start" /> : <Trash2Icon data-icon="inline-start" />}
        Delete wallet
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this wallet?</AlertDialogTitle>
          <AlertDialogDescription>
            Agents lose it at once. Any money in it stays at its address, on your passkey. You can create a new wallet
            after.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => disconnect.mutate({ provider: "altana" })}>
            Delete wallet
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** The networks, by chain, in the API's order. */
function groupByChain(networks: Network[]) {
  const families: { key: AltanaChainFamily; name: string; networks: Network[] }[] = []
  for (const n of networks) {
    const family = families.find((f) => f.key === n.family)
    if (family) family.networks.push(n)
    else families.push({ key: n.family, name: n.familyName, networks: [n] })
  }
  return families
}

const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`
