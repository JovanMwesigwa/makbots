import type { Metadata } from "next"
import { Suspense } from "react"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"

import { DesktopHandoff } from "@/components/auth/desktop-handoff"
import { PostHogIdentify } from "@/components/auth/forget-local"
import type { PublicUser } from "@/lib/api/types"
import { backend } from "@/server/backend"
import { desktopChallenge, desktopMode } from "@/server/desktop"
import { ACCESS_TOKEN_COOKIE } from "@/server/session-cookies"

export const metadata: Metadata = { title: "Sign in to the app · Makbots" }

/**
 * /desktop-signin?challenge&mode, in the browser: the desktop app's
 * "Continue in browser". Signed out, it's sign in (or sign up, by `mode`)
 * first, back here after; signed in, it hands the account to the app by
 * itself and says to go back to it.
 */
export default function DesktopSignInPage({ searchParams }: PageProps<"/desktop-signin">) {
  return (
    <Suspense>
      <Handoff searchParams={searchParams} />
    </Suspense>
  )
}

async function Handoff({ searchParams }: Pick<PageProps<"/desktop-signin">, "searchParams">) {
  const params = await searchParams
  const challenge = desktopChallenge(params.challenge)
  if (!challenge) return <DesktopHandoff />

  const here = `/desktop-signin?challenge=${challenge}`
  const token = (await cookies()).get(ACCESS_TOKEN_COOKIE)?.value
  if (!token) redirect(`/${desktopMode(params.mode)}?next=${encodeURIComponent(here)}`)
  // Who the app is signed in as, to say so (it still works if the backend can't say).
  const me = await backend<PublicUser>("/auth/me", { token }).catch(() => null)
  return (
    <>
      <PostHogIdentify />
      <DesktopHandoff challenge={challenge} email={me?.email} />
    </>
  )
}
