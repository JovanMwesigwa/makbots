"use client"

import * as React from "react"
import { LogOutIcon } from "lucide-react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useSignOut } from "@/components/auth/use-sign-out"

/**
 * Asks once, signs this device out (POST /auth/logout), then goes to /signin.
 * Pass `trigger` (and `children`) to use another element, e.g. a sidebar row.
 */
export function LogoutButton({
  variant = "outline",
  size = "default",
  trigger,
  children,
}: {
  variant?: "outline" | "ghost"
  size?: "default" | "sm"
  trigger?: React.ReactElement
  children?: React.ReactNode
}) {
  const signOut = useSignOut()
  const pending = signOut.isPending || signOut.isSuccess

  function confirm() {
    signOut.mutate()
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger render={trigger ?? <Button variant={variant} size={size} />}>
        {children ?? (
          <>
            <LogOutIcon data-icon="inline-start" />
            Log out
          </>
        )}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Log out of this device?</AlertDialogTitle>
          <AlertDialogDescription>
            Your agents keep working. You can sign back in any time.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Stay signed in</AlertDialogCancel>
          <AlertDialogAction onClick={confirm} disabled={pending}>
            {pending && <Spinner data-icon="inline-start" />}
            Log out
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
