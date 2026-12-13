import type { Metadata } from "next"

import { DesktopContinue } from "@/components/auth/desktop-continue"
import { SignUpForm } from "@/components/auth/sign-up-form"
import { inDesktopApp } from "@/server/desktop"

export const metadata: Metadata = { title: "Create account · Makbots" }

export default async function SignUpPage() {
  if (await inDesktopApp()) return <DesktopContinue mode="signup" />
  return <SignUpForm />
}
