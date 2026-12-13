import type { Metadata } from "next"

import { DesktopContinue } from "@/components/auth/desktop-continue"
import { SignInForm } from "@/components/auth/sign-in-form"
import { inDesktopApp } from "@/server/desktop"

export const metadata: Metadata = { title: "Sign in · Makbots" }

export default async function SignInPage({ searchParams }: PageProps<"/signin">) {
  if (await inDesktopApp()) {
    const { error } = await searchParams
    return <DesktopContinue mode="signin" error={typeof error === "string" ? error : undefined} />
  }
  return <SignInForm />
}
