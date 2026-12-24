import { SetupShell } from "@/components/auth/setup-shell"
import { SignOutLink } from "@/components/auth/sign-out-link"
import { EarlyAccessNote } from "@/components/early-access-note"
import { MobileBlock } from "@/components/mobile-block"

/** Setup after sign-up (connect your AI): full screen, its own look, not the sign-in screen. */
export default function SetupLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <EarlyAccessNote />
      <MobileBlock />
      <SetupShell footer={<SignOutLink />}>{children}</SetupShell>
    </>
  )
}
