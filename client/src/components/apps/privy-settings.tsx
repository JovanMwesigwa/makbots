"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CopyIcon, ExternalLinkIcon, KeyRoundIcon, RefreshCwIcon } from "lucide-react"

import { PRIVY_VIDEO, TutorialVideo } from "@/components/apps/tutorial-video"
import { takeReturn } from "@/components/apps/use-connect-app"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

const PRIVY_DASHBOARD = "https://dashboard.privy.io"
/** Where the user's Privy app sets how network fees are paid (makbots can't read or change it). */
const PRIVY_FEE_SPONSORSHIP = `${PRIVY_DASHBOARD}/apps?page=fee-sponsorship`

/**
 * Connecting the user's own Privy app (bring your own keys): its app ID and
 * secret, checked by Privy, kept encrypted. Saved, it goes back to the chat
 * that asked for the wallet, if one did.
 */
export function PrivyKeysForm({
  onCancel,
  onConnected,
  autoPlayVideo,
  onVideoAutoPlayed,
}: {
  onCancel?: () => void
  onConnected?: () => void
  /** Plays the walkthrough large as soon as the form shows (setup). */
  autoPlayVideo?: boolean
  onVideoAutoPlayed?: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const router = useRouter()
  const [appId, setAppId] = React.useState("")
  const [appSecret, setAppSecret] = React.useState("")
  const [error, setError] = React.useState<string>()

  const connect = useMutation(
    trpc.integrations.connectPrivy.mutationOptions({
      onSuccess: async (wallet) => {
        queryClient.setQueryData(trpc.integrations.privyWallet.queryKey(), wallet)
        await queryClient.invalidateQueries(trpc.integrations.list.queryFilter())
        setAppSecret("")
        toast.add({ title: "Privy wallet connected", type: "success" })
        // Asked for from a chat: back there.
        const back = takeReturn()
        if (back && back !== "/apps" && back !== "/apps/wallet") {
          const url = new URL(back, window.location.origin)
          url.searchParams.set("connected", "wallet")
          router.replace(`${url.pathname}${url.search}`)
          return
        }
        if (onConnected) onConnected()
        else onCancel?.()
      },
      onError: (e) => setError(errorInfo(e).message),
    }),
  )

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setError(undefined)
    connect.mutate({ appId: appId.trim(), appSecret: appSecret.trim() })
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
        <div className="flex min-w-0 flex-col gap-4">
          <ul className="flex list-disc flex-col gap-1.5 pl-4 t-side text-g-2 marker:text-g-4">
            <li>Sign in to Privy and create an app (it&apos;s free).</li>
            <li>In the app&apos;s settings, copy its app ID and app secret, and paste them below.</li>
          </ul>
          <Button
            variant="secondary"
            size="sm"
            className="w-fit"
            nativeButton={false}
            render={<a href={PRIVY_DASHBOARD} target="_blank" rel="noreferrer" />}
          >
            Open Privy
            <ExternalLinkIcon data-icon="inline-end" />
          </Button>
        </div>
        {/* The steps as a video, beside them. */}
        <TutorialVideo id={PRIVY_VIDEO} title="How to set up Privy" autoOpen={autoPlayVideo} onAutoOpen={onVideoAutoPlayed} />
      </div>

      <Field>
        <FieldLabel htmlFor="privy-app-id">App ID</FieldLabel>
        <InputGroup>
          <InputGroupInput
            id="privy-app-id"
            autoComplete="off"
            spellCheck={false}
            placeholder="cm…"
            value={appId}
            onChange={(e) => {
              setAppId(e.target.value)
              setError(undefined)
            }}
          />
        </InputGroup>
      </Field>

      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor="privy-app-secret">App secret</FieldLabel>
        <InputGroup>
          <InputGroupAddon>
            <KeyRoundIcon />
          </InputGroupAddon>
          <InputGroupInput
            id="privy-app-secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={appSecret}
            onChange={(e) => {
              setAppSecret(e.target.value)
              setError(undefined)
            }}
            aria-invalid={!!error}
          />
        </InputGroup>
        {error ? (
          <FieldError>{error}</FieldError>
        ) : (
          <FieldDescription>
            Encrypted when saved, and never shown again. With it, makbots can send from the wallet, each payment after
            you approve it. Changing the secret in Privy cuts makbots off at once.
          </FieldDescription>
        )}
      </Field>

      <div className="flex gap-2">
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={!appId.trim() || !appSecret.trim() || connect.isPending}>
          {connect.isPending && <Spinner data-icon="inline-start" />}
          Connect Privy
        </Button>
      </div>
    </form>
  )
}

/** The connected Privy app and the wallet's networks, and changing the keys. */
export function PrivyWalletPanel() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const wallet = useQuery(trpc.integrations.privyWallet.queryOptions())
  const [changing, setChanging] = React.useState(false)
  // Makes the wallets missing from the user's Privy app (chains added since they connected).
  const sync = useMutation(
    trpc.integrations.syncPrivy.mutationOptions({
      onSuccess: ({ made, ...synced }) => {
        queryClient.setQueryData(trpc.integrations.privyWallet.queryKey(), synced)
        toast.add({
          title: made.length ? `Made your ${made.join(" and ").replace(/ and (?=.* and )/g, ", ")} wallets` : "All your wallets are set up",
          type: "success",
        })
      },
      onError: (e) => toast.add({ title: errorInfo(e).message, type: "error" }),
    }),
  )

  if (changing) return <PrivyKeysForm onCancel={() => setChanging(false)} />
  if (!wallet.data) return <Skeleton className="h-24 w-full" />
  const { address, solanaAddress, suiAddress, tronAddress, appId, secretHint, networks } = wallet.data
  const addresses = [
    { label: "EVM address", address },
    { label: "Solana address", address: solanaAddress },
    { label: "Sui address", address: suiAddress },
    { label: "Tron address", address: tronAddress },
  ]

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-2 t-side">
        {addresses.map(
          (a) =>
            a.address && (
              <React.Fragment key={a.label}>
                <dt className="text-g-3">{a.label}</dt>
                <dd className="min-w-0">
                  <CopyAddress address={a.address} />
                </dd>
              </React.Fragment>
            ),
        )}
        <dt className="text-g-3">Privy app</dt>
        <dd className="min-w-0 truncate text-g-1">{appId}</dd>
        <dt className="text-g-3">App secret</dt>
        <dd className="text-g-1">•••• {secretHint}</dd>
        <dt className="text-g-3">Networks</dt>
        <dd className="text-g-1">{networks.map((n) => n.name).join(", ")}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" disabled={sync.isPending} onClick={() => sync.mutate()}>
          {sync.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
          Sync wallets
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setChanging(true)}>
          <KeyRoundIcon data-icon="inline-start" />
          Change keys
        </Button>
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={<a href={PRIVY_FEE_SPONSORSHIP} target="_blank" rel="noreferrer" />}
        >
          Fee sponsorship in Privy
          <ExternalLinkIcon data-icon="inline-end" />
        </Button>
      </div>
    </div>
  )
}

/** An address, shortened, that copies in full when pressed. */
function CopyAddress({ address }: { address: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address)
      toast.add({ title: "Address copied", type: "success" })
    } catch {
      toast.add({ title: "Couldn't copy the address", type: "error" })
    }
  }
  return (
    <button
      type="button"
      title={address}
      onClick={() => void copy()}
      className="inline-flex max-w-full items-center gap-1.5 rounded-sm font-mono text-g-1 hover:text-primary"
    >
      <span className="truncate">{`${address.slice(0, 6)}…${address.slice(-4)}`}</span>
      <CopyIcon aria-hidden="true" className="size-3.5 shrink-0 text-g-3" />
    </button>
  )
}
