"use client"

/**
 * Ported from Kokonut UI's AI Checkout (MIT, https://kokonutui.com): no
 * motion (the app's presets and CSS), the app's tokens and buttons, no demo
 * that plays itself, and extended from one product to a transaction: what's
 * paid and what's received (a swap), the lines that decide it (rate, fees,
 * slippage), the payer (a wallet), and a way to turn it down. Always driven
 * by a real request, whose status comes from your app.
 *
 *   <AICheckout
 *     checkout={{
 *       merchant: "Uniswap", merchantIcon: <AppMark appKey="uniswap" />,
 *       badge: "Base Sepolia",
 *       pay: { label: "You pay", amount: "4", symbol: "USDC", icon: <TokenLogo symbol="USDC" /> },
 *       receive: { label: "You receive", amount: "≈ 0.00199", symbol: "WETH", note: "Estimated" },
 *       lines: [{ label: "Rate", value: "1 USDC ≈ 0.0004975 WETH" }],
 *       total: { label: "Minimum received", value: "0.00198 WETH" },
 *       payer: { label: "0x08Ee…fc12", note: "Altana wallet" },
 *       action: "Approve swap",
 *     }}
 *     status="review"
 *     onPay={async () => approve()}
 *     onDecline={() => decline()}
 *   />
 */

import * as React from "react"
import { ArrowDownIcon, CheckIcon, ExternalLinkIcon, LockIcon, TriangleAlertIcon, XIcon } from "lucide-react"

import { RingSpinner } from "@/components/kokonutui/ai-loading"
import { Button } from "@/components/ui/button"
import { useAnimation } from "@/hooks/use-animation"
import { cn } from "@/lib/utils"

export interface CheckoutLeg {
  /** "You pay", "You receive", "To". */
  label: string
  /** The amount, or an address (with `mono`). */
  amount: string
  symbol?: string
  icon?: React.ReactNode
  /** A pill on the right, e.g. "Estimated". */
  note?: string
  /** Shown in monospace: an address. */
  mono?: boolean
  /** The whole value, on hover (a full address). */
  title?: string
}

export interface CheckoutLine {
  label: string
  value: string
  /** A small mark before the label (a lucide icon, a logo). */
  icon?: React.ReactNode
  /** `warning` draws it in amber, e.g. a high price impact. */
  tone?: "default" | "warning"
}

export interface CheckoutDetails {
  /** Who it's paid to or through, e.g. "Uniswap". */
  merchant: string
  merchantIcon?: React.ReactNode
  /** The header's right side, e.g. the network. */
  badge?: React.ReactNode
  pay: CheckoutLeg
  /** What comes back (a swap); leave out for a plain payment. */
  receive?: CheckoutLeg
  lines: CheckoutLine[]
  /** The line that matters most, under the rest. */
  total: { label: string; value: string }
  /** What pays, e.g. the wallet. */
  payer: { label: string; icon?: React.ReactNode; note?: string }
  /** The button, e.g. "Approve swap". */
  action: string
  /** Something to read before approving, shown above the button. */
  warning?: string
}

/**
 * Where it is, from your app: `review` waits for the user; `paying` runs
 * once approved; `done` folds into the receipt; `failed` shows why under
 * it; `declined` is turned down (or never answered).
 */
export type CheckoutStatus = "review" | "paying" | "done" | "failed" | "declined"

export interface AICheckoutProps {
  checkout: CheckoutDetails
  status: CheckoutStatus
  /** Why it failed, or was declined. */
  error?: string
  /** Once done: what happened, and a link to see it (a transaction). */
  receipt?: { title: string; subtitle?: string; href?: string; linkLabel?: string }
  /** Approves it. Throw and the card comes back with the error's message, to try again. */
  onPay: () => Promise<void>
  onDecline?: () => void
  className?: string
}

const reason = (error: unknown) =>
  error instanceof Error && error.message ? error.message : "It didn't go through. Try again."

export function AICheckout({ checkout, status, error, receipt, onPay, onDecline, className }: AICheckoutProps) {
  const [submitting, setSubmitting] = React.useState(false)
  const [payError, setPayError] = React.useState<string>()
  const fade = useAnimation("fade")

  const shown: CheckoutStatus = submitting && status === "review" ? "paying" : status
  const locked = shown !== "review"

  const pay = async () => {
    setSubmitting(true)
    setPayError(undefined)
    try {
      await onPay()
    } catch (e) {
      setPayError(reason(e))
    } finally {
      setSubmitting(false)
    }
  }

  const problem = payError ?? (shown === "failed" ? error : undefined)

  return (
    <div className={cn("flex w-full max-w-md flex-col", className)} data-state={shown}>
      <div className="rounded-[22px] bg-foreground/4 p-1 ring-1 ring-border/40">
        {shown === "done" && receipt ? (
          <div key="receipt" {...fade}>
            <Receipt {...receipt} />
          </div>
        ) : shown === "declined" ? (
          <div key="declined" {...fade}>
            <Declined reason={error} />
          </div>
        ) : (
          <div key="order">
            <div className="flex h-8 items-center justify-between gap-2 px-3 text-[12px] text-g-3">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-g-1">
                {checkout.merchantIcon && <span className="flex size-5 shrink-0 items-center justify-center">{checkout.merchantIcon}</span>}
                <span className="truncate">{checkout.merchant}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {checkout.badge ?? (
                  <>
                    <LockIcon aria-hidden="true" className="size-3" />
                    Secure checkout
                  </>
                )}
              </span>
            </div>

            <div className="rounded-[18px] bg-background shadow-xs ring-1 ring-border/60">
              <div className="relative flex flex-col">
                <Leg leg={checkout.pay} />
                {checkout.receive && (
                  <>
                    <div className="relative mx-3.5 border-t border-border/60">
                      <span
                        aria-hidden="true"
                        className="absolute top-1/2 left-1/2 flex size-6 -translate-1/2 items-center justify-center rounded-full bg-background text-g-3 ring-1 ring-border/70"
                      >
                        <ArrowDownIcon className="size-3.5" />
                      </span>
                    </div>
                    <Leg leg={checkout.receive} />
                  </>
                )}
              </div>

              {checkout.lines.length > 0 && (
                <dl className="mx-3.5 space-y-1.5 border-t border-dashed border-border py-3 text-[12.5px]">
                  {checkout.lines.map((line) => (
                    <div key={line.label} className="flex items-center justify-between gap-3">
                      <dt className="flex shrink-0 items-center gap-1.5 text-g-3">
                        {line.icon && (
                          <span aria-hidden="true" className="flex size-3.5 items-center justify-center [&_svg]:size-3.5">
                            {line.icon}
                          </span>
                        )}
                        {line.label}
                      </dt>
                      <dd
                        className={cn(
                          "min-w-0 truncate text-right tabular-nums",
                          line.tone === "warning" ? "font-medium text-amber-600 dark:text-amber-400" : "text-g-2",
                        )}
                      >
                        {line.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="flex items-baseline justify-between gap-3 border-t border-border/60 px-3.5 py-3">
                <span className="shrink-0 text-[13.5px] font-medium text-g-1">{checkout.total.label}</span>
                <span className="min-w-0 truncate text-[16px] font-semibold tracking-tight text-g-1 tabular-nums">
                  {checkout.total.value}
                </span>
              </div>
            </div>

            {checkout.warning && shown === "review" && (
              <p className="flex items-start gap-1.5 px-3 pt-2.5 text-[12px] text-amber-600 dark:text-amber-400">
                <TriangleAlertIcon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                {checkout.warning}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 py-1 pr-1 pl-3">
              <span className="flex flex-1 items-center gap-2 text-[12.5px] whitespace-nowrap text-g-2">
                {checkout.payer.icon && <span className="flex size-4 shrink-0 items-center justify-center">{checkout.payer.icon}</span>}
                <span className="font-mono text-[12px] tracking-tight">{checkout.payer.label}</span>
                {checkout.payer.note && <span className="text-g-4">· {checkout.payer.note}</span>}
              </span>
              <span className="ml-auto flex items-center gap-2">
                {onDecline && shown === "review" && (
                  <Button variant="ghost" size="sm" className="shrink-0 rounded-full" onClick={onDecline}>
                    Not now
                  </Button>
                )}
                <PayButton label={checkout.action} status={shown} disabled={locked} onPay={() => void pay()} />
              </span>
            </div>
            {problem && (
              <p role="alert" className="px-3 pb-2 text-[12.5px] text-destructive" {...fade}>
                {problem}
              </p>
            )}
          </div>
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {shown === "paying" ? "Processing" : shown === "done" ? "Done" : (problem ?? "")}
      </p>
    </div>
  )
}

/** One side of it: the token's mark, the amount, and what it's of. */
function Leg({ leg }: { leg: CheckoutLeg }) {
  return (
    <div className="flex items-center gap-3 p-3.5">
      {leg.icon && <span className="flex size-9 shrink-0 items-center justify-center [&>*]:size-9">{leg.icon}</span>}
      <div className="min-w-0 flex-1">
        <p className="text-[11.5px] text-g-3">{leg.label}</p>
        <p
          title={leg.title}
          className={cn(
            "truncate tracking-tight text-g-1 tabular-nums",
            leg.mono ? "font-mono text-[14px] font-medium" : "text-[17px] font-semibold",
          )}
        >
          {leg.amount}
          {leg.symbol && <span className="font-medium text-g-2"> {leg.symbol}</span>}
        </p>
      </div>
      {leg.note && <span className="shrink-0 rounded-full bg-foreground/5 px-2 py-0.5 text-[11px] text-g-3">{leg.note}</span>}
    </div>
  )
}

/** The action folds into a ring while it runs, then fills green with a check. */
function PayButton({
  label,
  status,
  disabled,
  onPay,
}: {
  label: string
  status: CheckoutStatus
  disabled: boolean
  onPay: () => void
}) {
  const press = useAnimation("press")
  const round = status === "paying" || status === "done"
  const done = status === "done"
  return (
    <button
      type="button"
      aria-label={round ? (done ? "Done" : "Processing") : label}
      disabled={disabled}
      onClick={onPay}
      {...press}
      className={cn(
        "relative flex h-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-[13.5px] font-medium outline-hidden transition-[width,padding,background-color] duration-300 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-default",
        round ? "w-9 px-0" : "px-4",
        done
          ? "bg-emerald-600 text-white dark:bg-emerald-500"
          : "bg-primary text-primary-foreground shadow-xs hover:bg-primary/90 disabled:hover:bg-primary",
        status === "failed" && "opacity-60",
      )}
    >
      {status === "paying" ? (
        <RingSpinner className="size-4" />
      ) : done ? (
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="size-4">
          <path
            className="ai-draw"
            pathLength={1}
            d="M3.5 8.5 6.5 11.5 12.5 4.5"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
          />
        </svg>
      ) : (
        <span className="whitespace-nowrap">{label}</span>
      )}
    </button>
  )
}

function Receipt({ title, subtitle, href, linkLabel = "View" }: NonNullable<AICheckoutProps["receipt"]>) {
  return (
    <div className="flex items-center gap-3 rounded-[18px] bg-background px-3.5 py-3 ring-1 ring-border/60">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-400">
        <CheckIcon aria-hidden="true" className="size-4" strokeWidth={2.5} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-medium text-g-1 tabular-nums">{title}</p>
        {subtitle && <p className="mt-0.5 truncate text-[12px] text-g-3">{subtitle}</p>}
      </div>
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] text-g-2 outline-hidden transition-colors hover:bg-foreground/5 hover:text-g-1 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {linkLabel}
          <ExternalLinkIcon aria-hidden="true" className="size-3" />
        </a>
      )}
    </div>
  )
}

function Declined({ reason }: { reason?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-[18px] bg-background px-3.5 py-3 ring-1 ring-border/60">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground/5 text-g-3">
        <XIcon aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-medium text-g-1">Not approved</p>
        {reason && <p className="mt-0.5 truncate text-[12px] text-g-3">{reason}</p>}
      </div>
    </div>
  )
}
