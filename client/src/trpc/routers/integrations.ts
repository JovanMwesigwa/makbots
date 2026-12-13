import { z } from "zod"

import {
  CONNECTION_PROVIDERS,
  type AltanaKeyState,
  type AltanaWalletKey,
  type AltanaSessionToGrant,
  type AltanaIdentity,
  type AltanaSettings,
  type AgentSpending,
  type AppInfo,
  type Connection,
  type PrivyWallet,
  type Grant,
} from "@/lib/api/types"
import { backend } from "@/server/backend"
import { connectUrl } from "@/server/desktop"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

/** A spending limit, as people write it: "5", "2.50". */
const LIMIT = /^\d+(\.\d{1,18})?$/

const ALTANA_CHAIN = z.enum(["celo_sepolia", "celo", "bnb_testnet", "bnb", "base_sepolia", "ethereum"])

/** The signed-in user's connected accounts (Google, GitHub, their wallet), which their agents' tools act on. */
export const integrationsRouter = createTRPCRouter({
  /** GET /integrations */
  list: protectedProcedure.query(({ ctx }) => backend<Connection[]>("/integrations", { token: ctx.accessToken })),

  /** GET /integrations/apps: every app's kind, and the networks each dapp runs on. */
  apps: protectedProcedure.query(({ ctx }) => backend<AppInfo[]>("/integrations/apps", { token: ctx.accessToken })),

  /** POST /integrations/google/start: Google's consent screen for one app (its access is asked for), to send the browser to. */
  startGoogle: protectedProcedure
    .input(
      z.object({
        integration: z.enum(["google_calendar", "gmail"]),
        /** The page to come back to (a path in the app, e.g. the chat that asked); the Apps page otherwise. */
        returnTo: z.string().max(300).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      connectUrl(
        await backend<{ url: string }>("/integrations/google/start", {
          method: "POST",
          body: { integration: input.integration, returnTo: input.returnTo },
          token: ctx.accessToken,
        }),
      ),
    ),

  /** POST /integrations/github/start: GitHub's sign-in page for the makbots GitHub App, to send the browser to. */
  startGitHub: protectedProcedure
    .input(
      z.object({
        /** The page to come back to (a path in the app, e.g. the chat that asked); the Apps page otherwise. */
        returnTo: z.string().max(300).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      connectUrl(
        await backend<{ url: string }>("/integrations/github/start", {
          method: "POST",
          body: { returnTo: input.returnTo },
          token: ctx.accessToken,
        }),
      ),
    ),

  /** POST /integrations/linear/start: Linear's sign-in page for the makbots app there, to send the browser to. */
  startLinear: protectedProcedure
    .input(
      z.object({
        /** The page to come back to (a path in the app); the Apps page otherwise. */
        returnTo: z.string().max(300).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      connectUrl(
        await backend<{ url: string }>("/integrations/linear/start", {
          method: "POST",
          body: { returnTo: input.returnTo },
          token: ctx.accessToken,
        }),
      ),
    ),

  /** POST /integrations/github/repositories: GitHub's page to choose which repositories makbots may see. */
  chooseGitHubRepos: protectedProcedure
    .input(z.object({ returnTo: z.string().max(300).optional() }))
    .mutation(async ({ ctx, input }) =>
      connectUrl(
        await backend<{ url: string }>("/integrations/github/repositories", {
          method: "POST",
          body: { returnTo: input.returnTo },
          token: ctx.accessToken,
        }),
      ),
    ),

  /** GET /integrations/wallet: the user's Privy wallet (in their own Privy app): address, app ID, secret hint, networks. */
  privyWallet: protectedProcedure.query(({ ctx }) =>
    backend<PrivyWallet>("/integrations/wallet", { token: ctx.accessToken }),
  ),

  /** PUT /integrations/wallet/keys: connects the user's own Privy app (its app ID and secret), finding or making the wallet in it. */
  connectPrivy: protectedProcedure
    .input(z.object({ appId: z.string().trim().min(1).max(64), appSecret: z.string().trim().min(1).max(300) }))
    .mutation(({ ctx, input }) =>
      backend<PrivyWallet>("/integrations/wallet/keys", { method: "PUT", body: input, token: ctx.accessToken }),
    ),

  /** POST /integrations/wallet/sync: makes the wallets missing from the user's Privy app (chains added since they connected). */
  syncPrivy: protectedProcedure.mutation(({ ctx }) =>
    backend<PrivyWallet & { made: string[] }>("/integrations/wallet/sync", { method: "POST", token: ctx.accessToken }),
  ),

  /** POST /integrations/altana/wallet: the passkey wallet the user just made in this browser. */
  connectAltana: protectedProcedure
    .input(
      z.object({
        address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
        chains: z.array(ALTANA_CHAIN).max(10),
        enabled: z.array(ALTANA_CHAIN).max(10).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<{ address: string; settings: AltanaSettings }>("/integrations/altana/wallet", {
        method: "POST",
        body: input,
        token: ctx.accessToken,
      }),
    ),

  /** GET /integrations/altana/spending: agents with access to the wallet, and what each may spend. */
  altanaSpending: protectedProcedure.query(({ ctx }) =>
    backend<AgentSpending[]>("/integrations/altana/spending", { token: ctx.accessToken }),
  ),

  /** PUT /integrations/altana/spending/:agentId: the most it may send in a payment (null: no limit). */
  setAltanaSpending: protectedProcedure
    .input(z.object({ agentId: z.uuid(), limit: z.string().regex(LIMIT).nullable() }))
    .mutation(({ ctx, input }) =>
      backend<{ limit: string | null }>(`/integrations/altana/spending/${input.agentId}`, {
        method: "PUT",
        body: { limit: input.limit },
        token: ctx.accessToken,
      }),
    ),

  /** GET /integrations/altana/settings: which chains and tokens agents may use. */
  altanaSettings: protectedProcedure.query(({ ctx }) =>
    backend<AltanaSettings>("/integrations/altana/settings", { token: ctx.accessToken }),
  ),

  /** PUT /integrations/altana/settings: turns chains and USDC/USDT on or off. */
  updateAltanaSettings: protectedProcedure
    .input(z.object({ chains: z.array(ALTANA_CHAIN).max(10), assets: z.array(z.enum(["USDC", "USDT"])).max(10) }))
    .mutation(({ ctx, input }) =>
      backend<AltanaSettings>("/integrations/altana/settings", { method: "PUT", body: input, token: ctx.accessToken }),
    ),

  /** PUT /integrations/altana/cap: the most the wallet's key may spend in a day, token by token, and of any other token. */
  setAltanaCap: protectedProcedure
    .input(
      z.object({
        dailyCap: z.string().regex(/^\d{1,12}(\.\d{1,6})?$/),
        caps: z
          .array(z.object({ symbol: z.string().min(1).max(20), dailyCap: z.string().regex(/^\d{1,12}(\.\d{1,6})?$/) }))
          .max(50),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<AltanaSettings>("/integrations/altana/cap", { method: "PUT", body: input, token: ctx.accessToken }),
    ),

  /** POST /integrations/altana/tokens: a token of the user's own, by its contract address. */
  addAltanaToken: protectedProcedure
    .input(z.object({ chain: ALTANA_CHAIN, address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }))
    .mutation(({ ctx, input }) =>
      backend<AltanaSettings>("/integrations/altana/tokens", { method: "POST", body: input, token: ctx.accessToken }),
    ),

  /** DELETE /integrations/altana/tokens/:chain/:address */
  removeAltanaToken: protectedProcedure
    .input(z.object({ chain: ALTANA_CHAIN, address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }))
    .mutation(({ ctx, input }) =>
      backend<AltanaSettings>(`/integrations/altana/tokens/${input.chain}/${input.address}`, {
        method: "DELETE",
        token: ctx.accessToken,
      }),
    ),

  /** GET /integrations/altana/key: the wallet's key, and whether it needs the passkey. */
  altanaKey: protectedProcedure.query(({ ctx }) =>
    backend<AltanaKeyState>("/integrations/altana/key", { token: ctx.accessToken }),
  ),

  /** POST /integrations/altana/key: a new key for the wallet, for the passkey to grant. */
  startAltanaKey: protectedProcedure.mutation(({ ctx }) =>
    backend<AltanaSessionToGrant>("/integrations/altana/key", { method: "POST", body: {}, token: ctx.accessToken }),
  ),

  /** POST /integrations/altana/key/:id/granted: the passkey granted it; the key it replaces is retired. */
  altanaKeyGranted: protectedProcedure
    .input(
      z.object({
        id: z.uuid(),
        transactionHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
        chainIds: z.array(z.number().int()).min(1).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<AltanaWalletKey>(`/integrations/altana/key/${input.id}/granted`, {
        method: "POST",
        body: { transactionHash: input.transactionHash, chainIds: input.chainIds },
        token: ctx.accessToken,
      }),
    ),

  /** POST /integrations/altana/key/:id/revoked: never granted; its secret goes. */
  altanaKeyRevoked: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(({ ctx, input }) =>
      backend<void>(`/integrations/altana/key/${input.id}/revoked`, { method: "POST", token: ctx.accessToken }),
    ),

  /** GET /integrations/altana/identity: where the wallet is listed as an agent (ERC-8004). */
  altanaIdentity: protectedProcedure.query(({ ctx }) =>
    backend<AltanaIdentity>("/integrations/altana/identity", { token: ctx.accessToken }),
  ),

  /** POST /integrations/altana/identity: the passkey registered the wallet as an agent on a network. */
  altanaIdentityRegistered: protectedProcedure
    .input(
      z.object({
        chain: z.enum(["celo_sepolia", "celo", "bnb_testnet", "bnb", "base_sepolia", "ethereum"]),
        agentId: z.string().regex(/^\d{1,78}$/),
        transactionHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<AltanaIdentity>("/integrations/altana/identity", { method: "POST", body: input, token: ctx.accessToken }),
    ),

  /** GET /integrations/grants: which agents may use the user's accounts, and how much. */
  grants: protectedProcedure.query(({ ctx }) => backend<Grant[]>("/integrations/grants", { token: ctx.accessToken })),

  /** PUT /integrations/:integration/grants/:agentId: its permissions; none takes its access away. */
  setGrant: protectedProcedure
    .input(
      z.object({
        // Any integration's key: the backend knows which exist.
        integration: z.string().regex(/^[a-z][a-z_]{1,39}$/),
        agentId: z.uuid(),
        permissions: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(20),
      }),
    )
    .mutation(({ ctx, input: { integration, agentId, permissions } }) =>
      backend<Grant>(`/integrations/${integration}/grants/${agentId}`, {
        method: "PUT",
        body: { permissions },
        token: ctx.accessToken,
      }),
    ),

  /** DELETE /integrations/:provider: removed here and revoked at the provider (its grants go with it). */
  disconnect: protectedProcedure
    .input(z.object({ provider: z.enum(CONNECTION_PROVIDERS) }))
    .mutation(({ ctx, input }) =>
      backend<void>(`/integrations/${input.provider}`, { method: "DELETE", token: ctx.accessToken }),
    ),
})
