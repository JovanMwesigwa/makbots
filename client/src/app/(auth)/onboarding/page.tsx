import type { Metadata } from "next"

import { PostHogIdentify } from "@/components/auth/forget-local"
import { OnboardingForm } from "@/components/auth/onboarding-form"

export const metadata: Metadata = { title: "Set up · Makbots" }

/**
 * Safety net, not a sign-up step: registration creates a default
 * organisation. Only an account left without one (e.g. created before that)
 * is sent here.
 */
export default function OnboardingPage() {
  return (
    <>
      <PostHogIdentify />
      <OnboardingForm />
    </>
  )
}
