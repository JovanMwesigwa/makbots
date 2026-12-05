import "server-only"

import { TRPCError } from "@trpc/server"
import { redirect } from "next/navigation"

import type { Onboarding, PublicUser, Workspace } from "@/lib/api/types"
import { getQueryClient, trpc } from "@/trpc/server"

/**
 * The signed-in user's workspace (null without an organisation), loaded into
 * this request's query cache, so <HydrateClient> hands it to the client
 * components. No session → /signin. Call after `await connection()`.
 */
export async function loadWorkspace(): Promise<Workspace | null> {
  try {
    return await getQueryClient().fetchQuery(trpc.workspace.get.queryOptions())
  } catch (error) {
    if (error instanceof TRPCError && error.code === "UNAUTHORIZED") redirect("/signin")
    throw error
  }
}

/**
 * The organisation has no model provider key yet, and this user can add one
 * (an ADMIN): they connect one before using the app. Members wait for an admin.
 */
export function needsAiSetup(workspace: Workspace): boolean {
  return workspace.role === "ADMIN" && !workspace.settings.providers.some((p) => p.keyConfigured)
}

/**
 * The setup step this user is on (null: they're through). An admin whose
 * organisation has no provider key starts with it; otherwise their saved
 * step, minus the AI steps for members (an admin sets the AI up).
 */
export function setupStep(workspace: Workspace, me: PublicUser): Onboarding | null {
  if (needsAiSetup(workspace)) return "CONNECT_AI"
  const step = me.onboarding
  if ((step === "CONNECT_AI" || step === "CHOOSE_MODEL") && workspace.role !== "ADMIN") return "MEET_TEAM"
  return step
}

/** The signed-in user, loaded into this request's query cache. */
export async function loadMe(): Promise<PublicUser> {
  try {
    return await getQueryClient().fetchQuery(trpc.auth.me.queryOptions())
  } catch (error) {
    if (error instanceof TRPCError && error.code === "UNAUTHORIZED") redirect("/signin")
    throw error
  }
}

/**
 * For the app's pages: the workspace, or a redirect to the step that's
 * missing (/signin, /onboarding for an organisation, /setup while the
 * account is being set up). Call after `await connection()`, under a <Suspense>.
 */
export async function requireWorkspace(): Promise<Workspace> {
  const [workspace, me] = await Promise.all([loadWorkspace(), loadMe()])
  if (!workspace) redirect("/onboarding")
  if (setupStep(workspace, me)) redirect("/setup")
  return workspace
}
