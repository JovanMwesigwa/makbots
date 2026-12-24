import type { Metadata } from "next"
import { Suspense } from "react"

import { DesktopContinue } from "@/components/auth/desktop-continue"
import { PostHogForget } from "@/components/auth/forget-local"
import { SignInForm } from "@/components/auth/sign-in-form"
import { inDesktopApp } from "@/server/desktop"

export const metadata: Metadata = { title: "Sign in · Makbots" }

/** The form, or "Continue in browser" in the desktop app (a cookie says which, so it streams in). */
export default function SignInPage({ searchParams }: PageProps<"/signin">) {
  return (
    <Suspense>
      <SignIn searchParams={searchParams} />
    </Suspense>
  )
}

async function SignIn({ searchParams }: Pick<PageProps<"/signin">, "searchParams">) {
  if (await inDesktopApp()) {
    const { error } = await searchParams
    return <DesktopContinue mode="signin" error={typeof error === "string" ? error : undefined} />
  }
  return (
    <>
      <PostHogForget />
      <SignInForm />
    </>
  )
}
