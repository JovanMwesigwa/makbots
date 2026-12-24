import { PostHogIdentify } from "@/components/auth/forget-local"
import { SetupShell } from "@/components/auth/setup-shell"
import { SignOutLink } from "@/components/auth/sign-out-link"

/** Setup after sign-up (connect your AI): full screen, its own look, not the sign-in screen. */
export default function SetupLayout({ children }: LayoutProps<"/">) {
  return (
    <SetupShell footer={<SignOutLink />}>
      <PostHogIdentify />
      {children}
    </SetupShell>
  )
}
