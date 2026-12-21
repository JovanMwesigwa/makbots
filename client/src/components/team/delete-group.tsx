"use client"

import { usePathname, useRouter } from "next/navigation"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Trash2Icon } from "lucide-react"

import { useWorkspace } from "@/components/agents/use-workspace"
import { forgetChat } from "@/lib/last-chat"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import { useTRPC } from "@/trpc/client"

/**
 * Asks, then deletes a group chat: its messages and past trading sessions go
 * with it (the agents stay). Refused while a session runs there. Leaves its
 * page if it's the one open.
 */
export function DeleteGroupDialog({
  group,
  onClose,
}: {
  group: { id: string; name: string } | null
  onClose: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const router = useRouter()
  const pathname = usePathname()
  const { organisation } = useWorkspace()
  const remove = useMutation(
    trpc.teamChat.remove.mutationOptions({
      onSuccess: async (_data, { teamChatId }) => {
        forgetChat(`/team/${teamChatId}`)
        if (pathname.startsWith(`/team/${teamChatId}`)) router.push("/team")
        await Promise.all([
          queryClient.invalidateQueries(trpc.teamChat.list.queryFilter()),
          queryClient.invalidateQueries(trpc.auth.me.queryFilter()),
        ])
        onClose()
        toast.add({ title: "Group deleted", type: "success" })
      },
      onError: (error) => toast.add({ title: "Couldn't delete it", description: errorInfo(error).message, type: "error" }),
    }),
  )
  return (
    <AlertDialog open={group !== null} onOpenChange={(open) => !open && !remove.isPending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {group?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Everything said in it and its past trading sessions are deleted. Your agents stay. This can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => group && remove.mutate({ organisationId: organisation.id, teamChatId: group.id })}
          >
            {remove.isPending ? <Spinner data-icon="inline-start" /> : <Trash2Icon data-icon="inline-start" />}
            Delete group
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
