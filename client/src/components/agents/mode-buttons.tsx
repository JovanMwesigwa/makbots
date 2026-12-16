"use client"

import type * as React from "react"
import { CircleDollarSignIcon, FlaskConicalIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

type Props = Omit<React.ComponentProps<typeof Button>, "variant" | "children"> & {
  /** Shows a spinner in place of the icon. */
  busy?: boolean
  children: React.ReactNode
}

/**
 * The two ways to place a bet or trade, the same on every card: practice
 * (pretend money) on the left, real money in makbots' primary colour on the right.
 */
export function PracticeButton({ busy, children, ...props }: Props) {
  return (
    <Button size="sm" variant="secondary" title="Pretend money: nothing real is spent" {...props}>
      {busy ? <Spinner data-icon="inline-start" /> : <FlaskConicalIcon data-icon="inline-start" />}
      {children}
    </Button>
  )
}

export function LiveButton({ busy, children, ...props }: Props) {
  return (
    <Button size="sm" {...props}>
      {busy ? <Spinner data-icon="inline-start" /> : <CircleDollarSignIcon data-icon="inline-start" />}
      {children}
    </Button>
  )
}
