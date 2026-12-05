import { TRPCClientError } from "@trpc/client"

export interface ErrorInfo {
  /** tRPC code: UNAUTHORIZED, CONFLICT, BAD_REQUEST, BAD_GATEWAY… */
  code?: string
  /** A sentence to show. */
  message: string
  /** Per-field messages when the input failed validation. */
  fieldErrors: Record<string, string[] | undefined>
}

/** An error whose message is written for the user, so it's shown as it is. */
export class ShownError extends Error {}

/** Reads a mutation/query error from tRPC into something a form can show. */
export function errorInfo(error: unknown): ErrorInfo {
  if (error instanceof TRPCClientError) {
    const data = error.data as
      | { code?: string; zodError?: { fieldErrors?: Record<string, string[] | undefined> } | null }
      | undefined
    const code = data?.code
    return {
      code,
      message:
        code === "BAD_GATEWAY"
          ? "Can't reach Makbots right now. Try again in a moment."
          : error.message || "Something went wrong. Try again.",
      fieldErrors: data?.zodError?.fieldErrors ?? {},
    }
  }
  if (error instanceof ShownError) return { message: error.message, fieldErrors: {} }
  return { message: "Something went wrong. Try again.", fieldErrors: {} }
}
