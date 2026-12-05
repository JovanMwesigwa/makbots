"use client"

import { useSignOut } from "@/components/auth/use-sign-out"
import { Button } from "@/components/ui/button"

/** "Use a different account": signs out, back to /signin. */
export function SignOutLink() {
  const signOut = useSignOut()
  return (
    <Button variant="ghost" size="sm" className="text-g-3" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
      Use a different account
    </Button>
  )
}
