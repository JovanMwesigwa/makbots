"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"

import { useTRPC } from "@/trpc/client"

/**
 * Signs this device out (revokes the refresh token, clears the session
 * cookies), forgets all cached data, and goes to /signin.
 */
export function useSignOut() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const router = useRouter()
  return useMutation(
    trpc.auth.logout.mutationOptions({
      onSettled: () => {
        queryClient.clear()
        router.replace("/signin")
      },
    }),
  )
}
