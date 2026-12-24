import { SetupShell } from "@/components/auth/setup-shell"
import { SignOutLink } from "@/components/auth/sign-out-link"
import { EarlyAccessNote } from "@/components/early-access-note"

/** Setup after sign-up (connect your AI): full screen, its own look, not the sign-in screen. */
export default function SetupLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <EarlyAccessNote />
      <SetupShell footer={<SignOutLink />}>{children}</SetupShell>
    </>
  )
}
