import { AuthShell } from "@/components/auth/auth-shell"
import { ForgetLocal } from "@/components/auth/forget-local"
import { MobileBlock } from "@/components/mobile-block"

/**
 * One shell for sign in and sign up: it stays mounted when you switch
 * between them, so only the form changes and nothing around it moves.
 */
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <AuthShell>
      <ForgetLocal />
      <MobileBlock />
      {children}
    </AuthShell>
  )
}
