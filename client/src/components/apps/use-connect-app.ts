"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import posthog from "posthog-js"

import { useWalletKey } from "@/components/apps/agent-access"
import { LIVE_APPS } from "@/components/apps/apps-catalog"
import { toast } from "@/components/ui/toast"
import { createAltanaWallet } from "@/lib/altana"
import type { AltanaChainKey } from "@/lib/api/types"
import { usePreferences } from "@/stores/preferences-store"
import { useTRPC } from "@/trpc/client"

/**
 * Remembers the page to come back to (the chat that asked) while the
 * browser is at the app's site, for when the site doesn't hand it back
 * (GitHub's repository settings, for one). Kept in the preferences store.
 */
export function rememberReturn(returnTo: string | undefined) {
  if (returnTo) usePreferences.getState().rememberReturn(returnTo)
}

/** The remembered page to come back to, once (none if it's old). */
export function takeReturn(): string | undefined {
  return usePreferences.getState().takeReturn()
}

/**
 * Sends the page to an app's sign-in page. It resolves only in the desktop
 * app, which opens that page in the browser instead (and says so with an
 * event): the page stays, so its button can stop waiting. The app comes
 * back here when the browser is done.
 */
export function leaveFor(url: string): Promise<void> {
  return new Promise((resolve) => {
    const opened = () => {
      window.removeEventListener("makbots:continue-in-browser", opened)
      toast.add({ title: "Finish connecting in your browser", description: "Makbots picks it up when you're done." })
      resolve()
    }
    window.addEventListener("makbots:continue-in-browser", opened)
    window.location.assign(url)
  })
}

/**
 * Starting to connect an app: the sign-in page of the account it goes
 * through (Google's consent screen for that app, or GitHub's), to send the
 * browser to. Coming back lands on `returnTo` (the Apps page otherwise).
 */
export function useConnectApp() {
  const trpc = useTRPC()
  const google = useMutation(trpc.integrations.startGoogle.mutationOptions())
  const github = useMutation(trpc.integrations.startGitHub.mutationOptions())
  const repos = useMutation(trpc.integrations.chooseGitHubRepos.mutationOptions())
  const linear = useMutation(trpc.integrations.startLinear.mutationOptions())
  const altana = useMutation(trpc.integrations.connectAltana.mutationOptions())
  const walletKey = useWalletKey()
  const queryClient = useQueryClient()

  /** `altanaChains`: the networks agents may use from the start (picked in the chat's card). */
  const start = async (
    appKey: string,
    returnTo?: string,
    { altanaChains }: { altanaChains?: AltanaChainKey[] } = {},
  ): Promise<{ url: string }> => {
    rememberReturn(returnTo)
    posthog.capture("app_connection_started", { app_key: appKey })
    switch (LIVE_APPS[appKey]?.provider) {
      case "google":
        return google.mutateAsync({ integration: appKey as "google_calendar" | "gmail", returnTo })
      case "github":
        return github.mutateAsync({ returnTo })
      // The makbots app in their Linear workspace.
      case "linear":
        return linear.mutateAsync({ returnTo })
      // Their own Slack app's keys, entered on the app's page.
      case "slack":
        return { url: new URL("/apps/slack", window.location.origin).toString() }
      // Your own Privy app's keys, entered on the app's page (which goes back to `returnTo` once saved).
      case "privy":
        return { url: new URL("/apps/wallet", window.location.origin).toString() }
      // A passkey wallet, made right here (Face ID, Touch ID…), and its key
      // set up with the same passkey, then straight back. A network whose fee
      // the new wallet can't pay yet is left out (priced first, no prompt):
      // the key is extended there once it has funds.
      case "altana": {
        // Its passkey is named after the account.
        const me = await queryClient.fetchQuery(trpc.auth.me.queryOptions())
        await altana.mutateAsync({ ...(await createAltanaWallet(me.name || me.email)), enabled: altanaChains })
        await walletKey().catch(() => undefined)
        const back = new URL(returnTo ?? "/apps", window.location.origin)
        back.searchParams.set("connected", appKey)
        return { url: back.toString() }
      }
      default:
        throw new Error("This app can't be connected yet.")
    }
  }

  /** GitHub's page to choose which repositories makbots may see. */
  const chooseRepos = async (returnTo?: string): Promise<{ url: string }> => {
    rememberReturn(returnTo)
    return repos.mutateAsync({ returnTo })
  }

  return { start, chooseRepos, isPending: google.isPending || github.isPending || repos.isPending || linear.isPending || altana.isPending }
}
