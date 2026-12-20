"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/**
 * The sidebar's order, saved on the user's account so every device shows the
 * same: the chats pinned to the top (agent ids and team chat ids), then the
 * rest in the order they were dragged to. A change shows at once and is
 * undone if it fails.
 */
export function usePins() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const me = useQuery(trpc.auth.me.queryOptions())
  const pins = me.data?.pinnedChats ?? []
  const order = me.data?.chatOrder ?? []
  const key = trpc.auth.me.queryKey()

  const save = useMutation(
    trpc.auth.updateMe.mutationOptions({
      onMutate: async ({ pinnedChats, chatOrder }) => {
        await queryClient.cancelQueries({ queryKey: key })
        const before = queryClient.getQueryData(key)
        if (before)
          queryClient.setQueryData(key, {
            ...before,
            ...(pinnedChats && { pinnedChats }),
            ...(chatOrder && { chatOrder }),
          })
        return { before }
      },
      onError: (error, _input, context) => {
        if (context?.before) queryClient.setQueryData(key, context.before)
        toast.add({ title: "Couldn't change the order", description: errorInfo(error).message, type: "error" })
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

  /** The pinned chats' new order (dragged), or the others'. */
  function reorder(block: "pinned" | "rest", ids: string[]) {
    save.mutate(block === "pinned" ? { pinnedChats: ids } : { chatOrder: ids })
  }

  return { pins, order, toggle, reorder }
}
