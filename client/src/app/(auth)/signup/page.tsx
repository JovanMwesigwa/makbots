import type { Metadata } from "next"
import { Suspense } from "react"

import { DesktopContinue } from "@/components/auth/desktop-continue"
import { PostHogForget } from "@/components/auth/forget-local"
import { SignUpForm } from "@/components/auth/sign-up-form"
import { inDesktopApp } from "@/server/desktop"

export const metadata: Metadata = { title: "Create account · Makbots" }

/** The form, or "Continue in browser" in the desktop app (a cookie says which, so it streams in). */
export default function SignUpPage() {
  return (
    <Suspense>
      <SignUp />
    </Suspense>
  )
}

async function SignUp() {
  if (await inDesktopApp()) return <DesktopContinue mode="signup" />
  return (
    <>
      <PostHogForget />
      <SignUpForm />
    </>
  )
}
