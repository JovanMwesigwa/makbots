"use client"

import { QueryErrorResetBoundary } from "@tanstack/react-query"
import { TriangleAlertIcon } from "lucide-react"
import * as React from "react"
import { ErrorBoundary, type FallbackProps } from "react-error-boundary"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

/**
 * Wrap anything that calls useSuspenseQuery: shows `fallback` while it
 * loads and a retryable error if it fails. "Try again" clears the failed
 * queries and renders the children again.
 *
 *   <QueryBoundary fallback={<Skeleton />}>
 *     <AgentList />
 *   </QueryBoundary>
 */
export function QueryBoundary({
  fallback,
  errorFallback,
  children,
}: {
  fallback: React.ReactNode
  errorFallback?: (props: FallbackProps) => React.ReactNode
  children: React.ReactNode
}) {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorBoundary onReset={reset} fallbackRender={errorFallback ?? DefaultError}>
          <React.Suspense fallback={fallback}>{children}</React.Suspense>
        </ErrorBoundary>
      )}
    </QueryErrorResetBoundary>
  )
}

function DefaultError({ error, resetErrorBoundary }: FallbackProps) {
  const message = error instanceof Error ? error.message : "Something went wrong."
  return (
    <Alert variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>That didn&apos;t load</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
      <AlertAction>
        <Button variant="outline" size="sm" onClick={resetErrorBoundary}>
          Try again
        </Button>
      </AlertAction>
    </Alert>
  )
}
