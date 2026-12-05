"use client"

import {
  ArrowLeftRightIcon,
  CirclePlusIcon,
  DropletIcon,
  FuelIcon,
  HandCoinsIcon,
  HeartPulseIcon,
  PercentIcon,
  PiggyBankIcon,
  ShieldCheckIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  WalletIcon,
} from "lucide-react"

import { AppMark } from "@/components/apps/apps-catalog"
import { AddressMark, ChainLogo, TokenLogo } from "@/components/apps/crypto-logos"
import { AICheckout, type CheckoutLine, type CheckoutStatus } from "@/components/kokonutui/ai-checkout"
import type { ApprovalOutput } from "@/lib/api/types"

type Decide = (approvalId: string, approved: boolean) => Promise<boolean>

/** A token not added to the wallet yet: approving adds it first (the backend's TokenToAdd). */
export interface TokenToAdd {
  chain: string
  address: string
  symbol: string
}

export interface Network {
  key: string
  name: string
  family: string
  mainnet: boolean
}

/** What uniswap_swap and textile_swap store to approve (the backend's SwapCheckout, FxCheckout). */
export interface SwapCheckout {
  /** The app it's made on: Uniswap unless it says. */
  app?: "textile"
  chain: Network
  wallet: string
  sell: { symbol: string; amount: string }
  buy: { symbol: string; amount: string }
  minimumReceived: string
  balanceAfter?: string
  rate: string
  priceImpact?: string
  highImpact?: boolean
  maxSlippage: string
  /** Uniswap's pool fee. */
  poolFee?: string
  /** Textile's fee, already in its price. */
  fee?: string
  networkFee?: string
  spendingLimit?: string
  /** Approving also sets up the wallet's key, with the passkey. */
  needsKey?: "new" | "renew"
  addToken?: TokenToAdd
}

/** What altana_send stores to approve (the backend's PaymentCheckout). */
export interface PaymentCheckout {
  chain: Network
  wallet: string
  token: { symbol: string; amount: string }
  to: string
  balanceAfter: string
  networkFee?: string
  spendingLimit?: string
  needsKey?: "new" | "renew"
  addToken?: TokenToAdd
}

type LendingKind = "supply" | "withdraw" | "borrow" | "repay"

/** What aave_supply, aave_withdraw, aave_borrow and aave_repay store to approve (the backend's LendingCheckout). */
export interface LendingCheckout {
  kind: LendingKind
  chain: Network
  wallet: string
  token: { symbol: string; amount: string }
  /** All of it: interest still adds up until it runs. */
  all?: boolean
  /** What supplying earns, or borrowing costs, a year. */
  apy: string
  suppliedAfter?: string
  borrowedAfter?: string
  balanceAfter: string
  /** With a loan: its health factor now and after; under 2 is risky. */
  health?: { now: string; after: string; risky?: boolean }
  networkFee?: string
  spendingLimit?: string
  needsKey?: "new" | "renew"
  addToken?: TokenToAdd
}

export function lendingOf(input: unknown): LendingCheckout | null {
  const c = (input as { checkout?: Partial<LendingCheckout> } | null)?.checkout
  return c && c.kind && c.kind in LENDING && c.token && c.chain ? (c as LendingCheckout) : null
}

/** Each Aave action's words: the amount's label, the total's, the button's, and its result. */
const LENDING: Record<LendingKind, { pay: string; total: string; action: string; result: string; done: string }> = {
  supply: { pay: "You supply", total: "Total", action: "supply", result: "supplied", done: "Supplied {} to Aave" },
  withdraw: { pay: "You withdraw", total: "Back to your wallet", action: "withdrawal", result: "withdrew", done: "Withdrew {} from Aave" },
  borrow: { pay: "You borrow", total: "Into your wallet", action: "loan", result: "borrowed", done: "Borrowed {} from Aave" },
  repay: { pay: "You repay", total: "Total", action: "repayment", result: "repaid", done: "Repaid {} to Aave" },
}

export function swapOf(input: unknown): SwapCheckout | null {
  const c = (input as { checkout?: Partial<SwapCheckout> } | null)?.checkout
  return c && c.sell && c.buy && c.chain && typeof c.minimumReceived === "string" ? (c as SwapCheckout) : null
}

export function paymentOf(input: unknown): PaymentCheckout | null {
  const c = (input as { checkout?: Partial<PaymentCheckout> } | null)?.checkout
  return c && c.token && c.chain && typeof c.to === "string" ? (c as PaymentCheckout) : null
}

const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`

/** The checkout's status from the approval's, and why it ended if it did. */
function statusOf(approval: ApprovalOutput, done: boolean): { status: CheckoutStatus; error?: string } {
  switch (approval.status) {
    case "denied":
      return { status: "declined", error: approval.reason }
    case "expired":
      return { status: "declined", error: "Nobody answered in time." }
    case "approved":
      if (approval.error) return { status: "failed", error: approval.error }
      return { status: done ? "done" : "paying" }
    default:
      return { status: "review" }
  }
}

/** The network, in the card's header: its logo, its name, and Testnet if it is one. */
export function NetworkBadge({ chain }: { chain: Network }) {
  return (
    <span className="flex items-center gap-1.5">
      <ChainLogo family={chain.family} className="size-4" />
      <span className="text-g-2">{chain.name}</span>
      {!chain.mainnet && <span className="rounded-full bg-foreground/5 px-1.5 text-[10.5px] text-g-3">Testnet</span>}
    </span>
  )
}

/** The lines both kinds share, after their own. */
function walletLines(c: {
  networkFee?: string
  balanceAfter?: string
  spendingLimit?: string
  addToken?: TokenToAdd
}): CheckoutLine[] {
  return [
    // Approving adds it to the wallet's tokens.
    ...(c.addToken
      ? [{ label: "Adds token", value: `${c.addToken.symbol} · ${short(c.addToken.address)}`, icon: <CirclePlusIcon /> }]
      : []),
    ...(c.networkFee ? [{ label: "Network fee", value: c.networkFee, icon: <FuelIcon /> }] : []),
    ...(c.balanceAfter ? [{ label: "Balance after", value: c.balanceAfter, icon: <WalletIcon /> }] : []),
    ...(c.spendingLimit ? [{ label: "Spending limit", value: `$${c.spendingLimit}`, icon: <ShieldCheckIcon /> }] : []),
  ]
}

const approve = (onDecide: Decide, id: string) => async () => {
  if (!(await onDecide(id, true))) throw new Error("It wasn't approved. Try again.")
}

/**
 * An agent's swap waiting for the user (uniswap_swap, textile_swap), as a checkout in the
 * chat: what the wallet pays and gets, the least it gets, the price impact
 * and fees, on which network. Approve makes it, from the wallet; "Not
 * now" turns it down. Then it folds to the receipt, with the transaction.
 */
export function SwapApproval({ approval, swap, onDecide }: { approval: ApprovalOutput; swap: SwapCheckout; onDecide: Decide }) {
  const swapped = (approval.result as { swapped?: { sold: string; bought: string; chain: string; link?: string; note?: string } } | undefined)
    ?.swapped
  const { status, error } = statusOf(approval, !!swapped)
  const family = swap.chain.family
  return (
    <AICheckout
      checkout={{
        merchant: swap.app === "textile" ? "Textile" : "Uniswap",
        merchantIcon: <AppMark appKey={swap.app ?? "uniswap"} className="size-5" />,
        badge: <NetworkBadge chain={swap.chain} />,
        pay: {
          label: "You pay",
          amount: swap.sell.amount,
          symbol: swap.sell.symbol,
          icon: <TokenLogo symbol={swap.sell.symbol} family={family} />,
        },
        receive: {
          label: "You receive",
          amount: `≈ ${swap.buy.amount}`,
          symbol: swap.buy.symbol,
          icon: <TokenLogo symbol={swap.buy.symbol} family={family} />,
          note: "Estimated",
        },
        lines: [
          { label: "Rate", value: swap.rate, icon: <ArrowLeftRightIcon /> },
          ...(swap.priceImpact
            ? [
                {
                  label: "Price impact",
                  value: swap.priceImpact,
                  icon: <TrendingDownIcon />,
                  tone: swap.highImpact ? ("warning" as const) : undefined,
                },
              ]
            : []),
          { label: "Max slippage", value: swap.maxSlippage, icon: <PercentIcon /> },
          ...(swap.poolFee ? [{ label: "Pool fee", value: swap.poolFee, icon: <DropletIcon /> }] : []),
          ...(swap.fee ? [{ label: "Textile fee", value: swap.fee, icon: <DropletIcon /> }] : []),
          ...walletLines(swap),
        ],
        total: { label: "Minimum received", value: swap.minimumReceived },
        payer: { label: short(swap.wallet), icon: <AppMark appKey="altana" className="size-4" />, note: "Altana wallet" },
        action: swap.needsKey ? "Approve with passkey" : swap.chain.mainnet ? "Approve swap" : "Approve test swap",
        warning: swap.highImpact ? "High price impact: this pool is thin for that amount." : undefined,
      }}
      status={status}
      error={error}
      receipt={
        swapped && {
          title: `Swapped ${swapped.sold} for ${swapped.bought.replace(/^about /, "≈ ")}`,
          subtitle: swapped.note ?? `On ${swapped.chain}`,
          href: swapped.link,
          linkLabel: "Transaction",
        }
      }
      onPay={approve(onDecide, approval.approvalId)}
      onDecline={() => void onDecide(approval.approvalId, false)}
    />
  )
}

/**
 * An agent's payment waiting for the user (altana_send), as a checkout in
 * the chat: the amount and token, who gets it, on which network, the fee
 * and what the wallet keeps. Approve sends it, from the wallet; "Not
 * now" turns it down. Then it folds to the receipt, with the transaction.
 */
export function PaymentApproval({
  approval,
  payment,
  onDecide,
}: {
  approval: ApprovalOutput
  payment: PaymentCheckout
  onDecide: Decide
}) {
  const sent = (approval.result as { sent?: { amount: string; chain: string; link?: string; note?: string } } | undefined)?.sent
  const { status, error } = statusOf(approval, !!sent)
  const amount = `${payment.token.amount} ${payment.token.symbol}`
  return (
    <AICheckout
      checkout={{
        merchant: "Altana",
        merchantIcon: <AppMark appKey="altana" className="size-5" />,
        badge: <NetworkBadge chain={payment.chain} />,
        pay: {
          label: "You send",
          amount: payment.token.amount,
          symbol: payment.token.symbol,
          icon: <TokenLogo symbol={payment.token.symbol} family={payment.chain.family} />,
        },
        receive: {
          label: "To",
          amount: short(payment.to),
          title: payment.to,
          mono: true,
          icon: <AddressMark address={payment.to} className="size-9" />,
          note: "Address",
        },
        lines: walletLines(payment),
        total: { label: "Total", value: amount },
        payer: { label: short(payment.wallet), icon: <AppMark appKey="altana" className="size-4" />, note: "Altana wallet" },
        action: payment.needsKey
          ? "Approve with passkey"
          : payment.chain.mainnet
            ? "Approve payment"
            : "Approve test payment",
      }}
      status={status}
      error={error}
      receipt={
        sent && {
          title: `Sent ${sent.amount} to ${short(payment.to)}`,
          subtitle: sent.note ?? `On ${sent.chain}`,
          href: sent.link,
          linkLabel: "Transaction",
        }
      }
      onPay={approve(onDecide, approval.approvalId)}
      onDecline={() => void onDecide(approval.approvalId, false)}
    />
  )
}

/**
 * An agent's Aave action waiting for the user (aave_supply, aave_withdraw,
 * aave_borrow, aave_repay), as a checkout in the chat: the amount, the
 * rate, what's in Aave or owed after, and with a loan its health factor.
 * Approve makes it, from the wallet; "Not now" turns it down. Then it
 * folds to the receipt.
 */
export function LendingApproval({
  approval,
  lending,
  onDecide,
}: {
  approval: ApprovalOutput
  lending: LendingCheckout
  onDecide: Decide
}) {
  const words = LENDING[lending.kind]
  const lends = lending.kind === "supply" || lending.kind === "withdraw"
  const result = approval.result as Record<string, { amount: string; chain: string; link?: string; note?: string } | undefined> | undefined
  const done = result?.[words.result]
  const { status, error } = statusOf(approval, !!done)
  const amount = `${lending.token.amount} ${lending.token.symbol}`
  const health = lending.health
  // A borrow or withdrawal leaving the loan close to liquidation.
  const risky = !!health?.risky && (lending.kind === "borrow" || lending.kind === "withdraw")
  return (
    <AICheckout
      checkout={{
        merchant: "Aave",
        merchantIcon: <AppMark appKey="aave" className="size-5" />,
        badge: <NetworkBadge chain={lending.chain} />,
        pay: {
          label: words.pay,
          amount: lending.token.amount,
          symbol: lending.token.symbol,
          icon: <TokenLogo symbol={lending.token.symbol} family={lending.chain.family} />,
          note: lending.all ? "All, with interest" : undefined,
        },
        lines: [
          lends
            ? { label: "Earning", value: `${lending.apy} a year`, icon: <TrendingUpIcon /> }
            : { label: "Interest", value: `${lending.apy} a year`, icon: <PercentIcon /> },
          lends
            ? { label: "In Aave after", value: lending.suppliedAfter ?? "", icon: <PiggyBankIcon /> }
            : { label: "Owed after", value: lending.borrowedAfter ?? "", icon: <HandCoinsIcon /> },
          ...(health
            ? [
                {
                  label: "Health factor",
                  value: `${health.now} → ${health.after}`,
                  icon: <HeartPulseIcon />,
                  tone: risky ? ("warning" as const) : undefined,
                },
              ]
            : []),
          ...walletLines(lending),
        ],
        total: { label: words.total, value: amount },
        payer: { label: short(lending.wallet), icon: <AppMark appKey="altana" className="size-4" />, note: "Altana wallet" },
        action: lending.needsKey
          ? "Approve with passkey"
          : `Approve ${lending.chain.mainnet ? "" : "test "}${words.action}`,
        warning: risky ? "Close to liquidation: if prices move, Aave can sell the collateral to repay the loan." : undefined,
      }}
      status={status}
      error={error}
      receipt={
        done && {
          title: words.done.replace("{}", done.amount.replace(/^about /, "≈ ")),
          subtitle: done.note ?? `On ${done.chain}`,
          href: done.link,
          linkLabel: "Transaction",
        }
      }
      onPay={approve(onDecide, approval.approvalId)}
      onDecline={() => void onDecide(approval.approvalId, false)}
    />
  )
}
