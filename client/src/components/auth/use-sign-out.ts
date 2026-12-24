"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"

import { forgetAnalytics } from "@/lib/analytics"
import { clearLocal } from "@/lib/local-cache"
import { useTRPC } from "@/trpc/client"

/**
 * Signs this device out (revokes the refresh token, clears the session
 * cookies), forgets all cached data (and the copy saved on this device),
 * and goes to /signin (or `to`).
 */
export function useSignOut(to = "/signin") {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return useMutation(
    trpc.auth.logout.mutationOptions({
      onSettled: async () => {
        queryClient.clear()
        forgetAnalytics()
        await clearLocal()
        // A full page load: nothing of the signed-in app stays in the router's cache.
        window.location.replace(to)
      },
    }),
  )
}
