"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/**
 * The chats the user pinned to the top of the sidebar (agent ids and the
 * team chat's id), most recent first. Saved on their account, so every
 * device shows the same; a pin shows at once and is undone if it fails.
 */
export function usePins() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const me = useQuery(trpc.auth.me.queryOptions())
  const pins = me.data?.pinnedChats ?? []
  const key = trpc.auth.me.queryKey()

  const save = useMutation(
    trpc.auth.updateMe.mutationOptions({
      onMutate: async ({ pinnedChats }) => {
        await queryClient.cancelQueries({ queryKey: key })
        const before = queryClient.getQueryData(key)
        if (before && pinnedChats) queryClient.setQueryData(key, { ...before, pinnedChats })
        return { before }
      },
      onError: (error, _input, context) => {
        if (context?.before) queryClient.setQueryData(key, context.before)
        toast.add({ title: "Couldn't change the pin", description: errorInfo(error).message, type: "error" })
      },
      onSuccess: (saved) => queryClient.setQueryData(key, saved),
    }),
  )

  /** Pins it on top, or unpins it. */
  function toggle(id: string) {
    const current = queryClient.getQueryData(key)?.pinnedChats ?? pins
    const next = current.includes(id) ? current.filter((p) => p !== id) : [id, ...current]
    save.mutate({ pinnedChats: next })
  }

  return { pins, toggle }
}
