"use client"

import * as React from "react"
import { CheckIcon, CopyIcon } from "lucide-react"

import { NetworkBadge, type Network } from "@/components/agents/transaction-approval"
import { AppMark, walletBrand } from "@/components/apps/apps-catalog"
import { ChainLogo, TokenLogo } from "@/components/apps/crypto-logos"
import { Button } from "@/components/ui/button"
import { QrCode } from "@/components/ui/qr-code"

/**
 * What a wallet's deposit tool answers (altana_show_deposit,
 * wallet_show_deposit…): any tool answering this shape gets the card.
 */
export interface Deposit {
  /** The wallet integration it's for (its name and logo on the card). */
  walletApp?: string
  address: string
  /** The network to deposit on, when the agent named one. */
  chain?: Network
  /** Otherwise: every network the wallet takes deposits on. */
  networks?: Network[]
  /** The token, and its contract when it has one (a network's coin hasn't). */
  token?: { symbol: string; address?: string }
  /** Test networks: where to get free test tokens. */
  testFunds?: string
}

export function depositOf(output: unknown): Deposit | null {
  const d = output as Partial<Deposit> & { shown?: unknown }
  return d?.shown && typeof d.address === "string" ? (d as Deposit) : null
}

const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`

/**
 * Depositing into one of the user's wallets (any wallet's deposit tool), as a card
 * in the chat like a transaction's: the address as a QR code to scan, and
 * to copy, on which network and for which token. What it shows is the
 * answer the agent got, so an old card stays as it was.
 */
export function WalletDeposit({ deposit }: { deposit: Deposit }) {
  const { address, chain, networks = [], token } = deposit
  const brand = walletBrand(deposit.walletApp)
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const id = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(id)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address)
      setCopied(true)
    } catch {
      // No clipboard here (permissions): the address can still be selected.
    }
  }

  const what = token?.symbol ?? "tokens"
  const where = chain ? chain.name : networks.map((n) => n.name).join(", ")

  return (
    <div className="flex w-full max-w-md flex-col">
      <div className="rounded-[22px] bg-foreground/4 p-1 ring-1 ring-border/40">
        <div className="flex h-8 items-center justify-between gap-2 px-3 text-[12px] text-g-3">
          <span className="flex min-w-0 items-center gap-1.5 font-medium text-g-1">
            <span className="flex size-5 shrink-0 items-center justify-center">
              <AppMark appKey={brand.appKey} className="size-5" />
            </span>
            <span className="truncate">Deposit</span>
          </span>
          {chain && <NetworkBadge chain={chain} />}
        </div>

        <div className="rounded-[18px] bg-background shadow-xs ring-1 ring-border/60">
          <div className="flex flex-col items-center gap-3 px-3.5 pt-5 pb-4">
            <div className="rounded-2xl bg-white p-3 shadow-xs ring-1 ring-black/5">
              <QrCode value={address} label={`Wallet address ${address}`} className="size-44">
                {token && chain ? (
                  <TokenLogo symbol={token.symbol} family={chain.family} className="size-full" />
                ) : chain ? (
                  <ChainLogo family={chain.family} className="size-full" />
                ) : (
                  <AppMark appKey={brand.appKey} className="size-full" />
                )}
              </QrCode>
            </div>
            <p className="text-center text-[12px] text-g-3">
              Scan to send {what}
              {where && ` on ${where}`}
            </p>
          </div>

          <div className="flex items-center gap-3 border-t border-border/60 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11.5px] text-g-3">Your {brand.name} wallet</p>
              <p className="font-mono text-[12.5px] leading-snug tracking-tight break-all text-g-1">{address}</p>
            </div>
            <Button variant="secondary" size="sm" className="shrink-0 rounded-full" onClick={() => void copy()}>
              {copied ? <CheckIcon data-icon="inline-start" /> : <CopyIcon data-icon="inline-start" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>

          <dl className="mx-3.5 space-y-1.5 border-t border-dashed border-border py-3 text-[12.5px]">
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-g-3">{chain ? "Network" : "Networks"}</dt>
              <dd className="flex min-w-0 items-center justify-end gap-1.5 text-g-2">
                {(chain ? [chain] : networks).map((n) => (
                  <ChainLogo key={n.key} family={n.family} className="size-3.5" />
                ))}
                <span className="truncate">{where || "None turned on"}</span>
              </dd>
            </div>
            {token && (
              <div className="flex items-center justify-between gap-3">
                <dt className="shrink-0 text-g-3">Token</dt>
                <dd className="flex min-w-0 items-center justify-end gap-1.5 text-g-2">
                  <TokenLogo symbol={token.symbol} className="size-3.5" />
                  <span className="truncate">
                    {token.symbol}
                    {token.address && <span className="font-mono text-[11.5px] text-g-4"> {short(token.address)}</span>}
                  </span>
                </dd>
              </div>
            )}
          </dl>
        </div>
      </div>
    </div>
  )
}
