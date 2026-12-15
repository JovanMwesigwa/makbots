"use client"

import {
  ArrowLeftRightIcon,
  ArrowRightIcon,
  CrosshairIcon,
  GaugeIcon,
  OctagonXIcon,
  CirclePlusIcon,
  ClockIcon,
  DropletIcon,
  FuelIcon,
  HandCoinsIcon,
  HeartPulseIcon,
  PercentIcon,
  PiggyBankIcon,
  ShieldCheckIcon,
  TargetIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  WalletIcon,
} from "lucide-react"

import { APPS, AppMark, walletBrand } from "@/components/apps/apps-catalog"
import { AddressMark, ChainLogo, TokenLogo } from "@/components/apps/crypto-logos"
import { PositionTicketCard } from "@/components/agents/perps-cards"
import { AICheckout, type CheckoutLine, type CheckoutStatus } from "@/components/kokonutui/ai-checkout"
import type { ApprovalOutput, PositionTicket } from "@/lib/api/types"
import { cn } from "@/lib/utils"

type Decide = (approvalId: string, approved: boolean, edit?: { input?: Record<string, unknown> }) => Promise<boolean>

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

/** What a swap tool stores to approve (uniswap_swap, textile_swap, relay_swap…): any approval with it gets the swap card. */
export interface SwapCheckout {
  /** The wallet integration it's paid from (its name and logo on the card); Altana's when missing. */
  walletApp?: string
  /** The app it's made on (its name and logo on the card): Uniswap unless it says. */
  app?: string
  chain: Network
  wallet: string
  sell: { symbol: string; amount: string }
  buy: { symbol: string; amount: string }
  minimumReceived: string
  balanceAfter?: string
  rate: string
  priceImpact?: string
  highImpact?: boolean
  /** A market swap's room under the price (a limit order has none). */
  maxSlippage?: string
  /** Uniswap's pool fee. */
  poolFee?: string
  /** The app's own fee, already in its price (Textile's, Relay's). */
  fee?: string
  networkFee?: string
  spendingLimit?: string
  /** Approving also sets up the wallet's key, with the passkey. */
  needsKey?: "new" | "renew"
  addToken?: TokenToAdd
  /** Something to check before approving (a token its app hasn't verified). */
  warning?: string
  /** An order that fills later (CoW Protocol's), not a swap now: at least `buy`, or more if the price is better. */
  order?: {
    kind: "market" | "limit"
    /** "in 7 days". */
    expires: string
    /** The price now, to compare with the order's. */
    marketRate: string
  }
}

/** What a wallet's send tool stores to approve under `checkout` (altana_send, wallet_send…): any approval with it gets the card. */
export interface PaymentCheckout {
  /** The wallet integration it's paid from (its name and logo on the card); Altana's when missing. */
  walletApp?: string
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

/**
 * What a bridge stores to approve under `checkout` (privy_bridge_send…):
 * any approval with it gets the bridge card, whichever bridge made it.
 */
export interface BridgeCheckout {
  /** The bridge integration (its name and logo on the card), e.g. "privy_bridge". */
  app: string
  walletApp?: string
  from: Network
  to: Network
  /** The wallet it leaves from, and where it lands. */
  wallet: string
  recipient: string
  send: { symbol: string; amount: string }
  /** Estimated: the bridge's quote. */
  receive: { symbol: string; amount: string }
  /** The bridge's fees, in USD, e.g. "$0.10". */
  fees?: string
  /** The least that arrives, e.g. "24.75 USDC". */
  minimumReceived?: string
  /** About how long it takes, e.g. "about 2 seconds". */
  arrives?: string
  /** Swapped on the way out first: how, and what stays in the wallet from it. */
  route?: string
  leftOver?: string
  spendingLimit?: string
  /** From the Altana wallet: approving also sets up its key with the passkey. */
  needsKey?: "new" | "renew"
}

export function bridgeOf(input: unknown): BridgeCheckout | null {
  const c = (input as { checkout?: Partial<BridgeCheckout> } | null)?.checkout
  return c && c.from && c.to && c.send && c.receive && typeof c.recipient === "string" ? (c as BridgeCheckout) : null
}

type LendingKind = "supply" | "withdraw" | "borrow" | "repay"

/** What aave_supply, aave_withdraw, aave_borrow and aave_repay store to approve (the backend's LendingCheckout). */
export interface LendingCheckout {
  /** The wallet integration it's paid from (its name and logo on the card); Altana's when missing. */
  walletApp?: string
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

/** Who pays, at the foot of a checkout: the wallet's address, and which wallet it is. */
function walletPayer(c: { wallet: string; walletApp?: string }) {
  const brand = walletBrand(c.walletApp)
  return {
    label: short(c.wallet),
    icon: <AppMark appKey={brand.appKey} className="size-4" />,
    note: `${brand.name} wallet`,
  }
}

const approve = (onDecide: Decide, id: string) => async () => {
  if (!(await onDecide(id, true))) throw new Error("It wasn't approved. Try again.")
}

/**
 * An agent's swap waiting for the user (uniswap_swap, textile_swap, relay_swap…), as a checkout in the
 * chat: what the wallet pays and gets, the least it gets, the price impact
 * and fees, on which network. Approve makes it, from the wallet; "Not
 * now" turns it down. Then it folds to the receipt, with the transaction.
 */
export function SwapApproval({ approval, swap, onDecide }: { approval: ApprovalOutput; swap: SwapCheckout; onDecide: Decide }) {
  const result = approval.result as
    | {
        swapped?: { sold: string; bought: string; chain: string; link?: string; note?: string }
        placed?: { sell: string; atLeast: string; chain: string; link: string }
      }
    | undefined
  const swapped = result?.swapped
  const placed = result?.placed
  const { status, error } = statusOf(approval, !!(swapped || placed))
  const order = swap.order
  const limit = order?.kind === "limit"
  const family = swap.chain.family
  const appKey = swap.app ?? "uniswap"
  const appName = APPS.find((a) => a.key === appKey)?.name ?? "Swap"
  return (
    <AICheckout
      checkout={{
        merchant: appName,
        merchantIcon: <AppMark appKey={appKey} className="size-5" />,
        badge: <NetworkBadge chain={swap.chain} />,
        pay: {
          label: "You pay",
          amount: swap.sell.amount,
          symbol: swap.sell.symbol,
          icon: <TokenLogo symbol={swap.sell.symbol} family={family} />,
        },
        receive: {
          label: "You receive",
          amount: order ? swap.buy.amount : `≈ ${swap.buy.amount}`,
          symbol: swap.buy.symbol,
          icon: <TokenLogo symbol={swap.buy.symbol} family={family} />,
          note: order ? "At least, or more at a better price" : "Estimated",
        },
        lines: [
          {
            label: limit ? "Limit price" : order ? "Your price" : "Rate",
            value: swap.rate,
            icon: limit ? <TargetIcon /> : <ArrowLeftRightIcon />,
          },
          ...(order
            ? [
                { label: "Price now", value: order.marketRate, icon: <TrendingUpIcon /> },
                { label: "Expires", value: order.expires, icon: <ClockIcon /> },
              ]
            : []),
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
          ...(swap.maxSlippage ? [{ label: "Max slippage", value: swap.maxSlippage, icon: <PercentIcon /> }] : []),
          ...(swap.poolFee ? [{ label: "Pool fee", value: swap.poolFee, icon: <DropletIcon /> }] : []),
          ...(swap.fee ? [{ label: `${appName} fee`, value: swap.fee, icon: <DropletIcon /> }] : []),
          ...walletLines(swap),
        ],
        total: { label: "Minimum received", value: swap.minimumReceived },
        payer: walletPayer(swap),
        action: swap.needsKey
          ? "Approve with passkey"
          : order
            ? limit
              ? "Place limit order"
              : "Place order"
            : swap.chain.mainnet
              ? "Approve swap"
              : "Approve test swap",
        warning: swap.warning ?? (swap.highImpact ? "High price impact: this pool is thin for that amount." : undefined),
      }}
      status={status}
      error={error}
      receipt={
        placed
          ? {
              title: `Order placed: ${placed.sell} for at least ${placed.atLeast}`,
              subtitle: `On ${placed.chain}: it fills when the price is reached`,
              href: placed.link,
              linkLabel: "Order",
            }
          : swapped && {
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
  // Wallets name the network `chain` (Altana) or `network` (Privy).
  const sent = (
    approval.result as
      | { sent?: { chain?: string; network?: string; link?: string; note?: string } }
      | undefined
  )?.sent
  const { status, error } = statusOf(approval, !!sent)
  const amount = `${payment.token.amount} ${payment.token.symbol}`
  return (
    <AICheckout
      checkout={{
        merchant: walletBrand(payment.walletApp).name,
        merchantIcon: <AppMark appKey={walletBrand(payment.walletApp).appKey} className="size-5" />,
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
        payer: walletPayer(payment),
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
          title: `Sent ${amount} to ${short(payment.to)}`,
          subtitle: sent.note ?? `On ${sent.chain ?? sent.network ?? payment.chain.name}`,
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
 * Moving money across chains waiting for the user (any bridge), as a
 * checkout in the chat: what leaves, from which chain, what arrives
 * (estimated) and where, the fees. Approve makes it; "Not now" turns it
 * down. Then it folds to the receipt, with the source transaction.
 */
export function BridgeApproval({
  approval,
  bridge,
  onDecide,
}: {
  approval: ApprovalOutput
  bridge: BridgeCheckout
  onDecide: Decide
}) {
  const bridged = (
    approval.result as { bridged?: { link?: string; note?: string } } | undefined
  )?.bridged
  const { status, error } = statusOf(approval, !!bridged)
  const app = APPS.find((a) => a.key === bridge.app)
  const sent = `${bridge.send.amount} ${bridge.send.symbol}`
  return (
    <AICheckout
      checkout={{
        merchant: app?.name ?? "Bridge",
        merchantIcon: <AppMark appKey={bridge.app} className="size-5" />,
        badge: (
          <span className="flex items-center gap-1.5">
            <NetworkBadge chain={bridge.from} />
            <ArrowRightIcon aria-hidden="true" className="size-3 text-g-3" />
            <NetworkBadge chain={bridge.to} />
          </span>
        ),
        pay: {
          label: `You send on ${bridge.from.name}`,
          amount: bridge.send.amount,
          symbol: bridge.send.symbol,
          icon: <TokenLogo symbol={bridge.send.symbol} family={bridge.from.family} />,
        },
        receive: {
          label: `Arrives on ${bridge.to.name}`,
          amount: `≈ ${bridge.receive.amount}`,
          symbol: bridge.receive.symbol,
          icon: <TokenLogo symbol={bridge.receive.symbol} family={bridge.to.family} />,
          note: "Estimated",
        },
        lines: [
          {
            label: "To",
            value: short(bridge.recipient),
            icon: <AddressMark address={bridge.recipient} className="size-4" />,
          },
          ...(bridge.minimumReceived
            ? [{ label: "At least", value: bridge.minimumReceived, icon: <TrendingDownIcon /> }]
            : []),
          ...(bridge.arrives ? [{ label: "Arrives in", value: bridge.arrives, icon: <ArrowRightIcon /> }] : []),
          ...(bridge.route ? [{ label: "Route", value: bridge.route, icon: <ArrowLeftRightIcon /> }] : []),
          ...(bridge.leftOver ? [{ label: "Stays in wallet", value: bridge.leftOver, icon: <WalletIcon /> }] : []),
          ...(bridge.fees ? [{ label: "Bridge fees", value: bridge.fees, icon: <FuelIcon /> }] : []),
          ...walletLines({ spendingLimit: bridge.spendingLimit }),
        ],
        total: { label: "You send", value: sent },
        payer: walletPayer(bridge),
        action: bridge.needsKey ? "Approve with passkey" : "Approve bridge",
      }}
      status={status}
      error={error}
      receipt={
        bridged && {
          title: `Bridged ${sent} to ${bridge.to.name}`,
          subtitle: bridged.note,
          href: bridged.link,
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
        payer: walletPayer(lending),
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

/**
 * What a perps venue stores to approve a new position under `position`
 * (hyperliquid_open_position…): any approval with it gets the position card.
 */
export interface PositionCheckout {
  venue: string
  venueName: string
  market: string
  link: string
  side: "long" | "short"
  orderType: "market" | "limit"
  size: string
  unit: string
  value: string
  price: string
  leverage: string
  margin: string
  marginMode: "cross" | "isolated"
  liquidation?: string
  takeProfit?: string
  stopLoss?: string
  gainAtTarget?: string
  lossAtStop?: string
  maxSlippage?: string
  available: string
  account: string
  rules: string[]
  warning?: string
  /** Lets the user change the order before approving it. */
  ticket?: PositionTicket
}

export function positionOf(input: unknown): PositionCheckout | null {
  const p = (input as { position?: Partial<PositionCheckout> } | null)?.position
  return p && p.venue && p.market && p.side && p.size && p.margin ? (p as PositionCheckout) : null
}

/**
 * A new perps position waiting for the user (any venue), as a checkout in
 * the chat: the margin it puts up, the position it opens, its entry,
 * leverage, liquidation, take profit and stop loss, checked against the
 * user's rules. Approve opens it; "Not now" turns it down. Then it folds to
 * the fill.
 */
export function PositionApproval({
  approval,
  position: p,
  onDecide,
}: {
  approval: ApprovalOutput
  position: PositionCheckout
  onDecide: Decide
}) {
  const result = approval.result as
    | { status?: "opened" | "waiting"; position?: string; averagePrice?: string; note?: string; link?: string }
    | undefined
  const { status, error } = statusOf(approval, !!result?.status)
  const long = p.side === "long"
  const limit = p.orderType === "limit"
  // Waiting for the user: an order ticket they can change before opening it.
  if (approval.status === "pending" && p.ticket)
    return (
      <PositionTicketCard
        approval={approval}
        market={p.market}
        venue={p.venue}
        venueName={p.venueName}
        rules={p.rules}
        ticket={p.ticket}
        onDecide={onDecide}
      />
    )
  return (
    <AICheckout
      checkout={{
        merchant: p.venueName,
        merchantIcon: <AppMark appKey={p.venue} className="size-5" />,
        badge: (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-medium",
              long ? "bg-(--g-st-done-soft) text-(--g-st-done-text)" : "bg-(--g-danger-soft) text-(--g-danger)",
            )}
          >
            {long ? "Long" : "Short"} {p.leverage}
          </span>
        ),
        pay: {
          label: `Margin (${p.marginMode})`,
          amount: p.margin.replace(/^\$/, ""),
          symbol: "USD",
          icon: <TokenLogo symbol="USDC" />,
        },
        receive: {
          label: `${long ? "Long" : "Short"} ${p.market}`,
          amount: p.size,
          symbol: p.unit,
          icon: <TokenLogo symbol={p.unit} />,
          note: `Worth ${p.value}`,
        },
        lines: [
          {
            label: limit ? "Limit price" : "Entry (market)",
            value: limit ? p.price : `≈ ${p.price}`,
            icon: limit ? <TargetIcon /> : <ArrowLeftRightIcon />,
          },
          { label: "Leverage", value: `${p.leverage} ${p.marginMode}`, icon: <GaugeIcon /> },
          ...(p.liquidation ? [{ label: "Liquidation", value: p.liquidation, icon: <HeartPulseIcon /> }] : []),
          ...(p.takeProfit
            ? [
                {
                  label: "Take profit",
                  value: p.gainAtTarget ? `${p.takeProfit} (${p.gainAtTarget})` : p.takeProfit,
                  icon: <CrosshairIcon />,
                },
              ]
            : []),
          ...(p.stopLoss
            ? [
                {
                  label: "Stop loss",
                  value: p.lossAtStop ? `${p.stopLoss} (${p.lossAtStop})` : p.stopLoss,
                  icon: <OctagonXIcon />,
                },
              ]
            : []),
          ...(p.maxSlippage ? [{ label: "Max slippage", value: p.maxSlippage, icon: <PercentIcon /> }] : []),
          { label: "Free to trade", value: p.available, icon: <WalletIcon /> },
          { label: "Your rules", value: "Within them", icon: <ShieldCheckIcon /> },
        ],
        total: { label: "Position value", value: p.value },
        payer: {
          label: short(p.account),
          icon: <AppMark appKey={p.venue} className="size-4" />,
          note: `${p.venueName} account`,
        },
        action: limit ? "Place limit order" : `Open ${p.side}`,
        warning: p.warning,
      }}
      status={status}
      error={error}
      receipt={
        result?.status === "opened"
          ? {
              title: `Opened ${result.position ?? `${p.side} ${p.size} ${p.unit}`}${result.averagePrice ? ` at ${result.averagePrice}` : ""}`,
              subtitle: `${p.leverage} ${p.marginMode} on ${p.venueName}`,
              href: result.link ?? p.link,
              linkLabel: "Market",
            }
          : result?.status === "waiting"
            ? {
                title: `Limit order placed: ${p.side} ${p.size} ${p.unit} at ${p.price}`,
                subtitle: result.note,
                href: result.link ?? p.link,
                linkLabel: "Market",
              }
            : undefined
      }
      onPay={approve(onDecide, approval.approvalId)}
      onDecline={() => void onDecide(approval.approvalId, false)}
    />
  )
}
