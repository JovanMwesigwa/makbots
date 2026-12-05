import type { Client, CreateWalletResult, PasskeySigner } from "@altananetwork/sdk"

import { ShownError } from "@/lib/api/errors"
import type { AltanaChainKey, AltanaSessionToGrant } from "@/lib/api/types"

/**
 * The user's Altana wallet in this browser: its admin is a passkey (Face ID,
 * Touch ID…), which never leaves the device. It makes the wallet, and grants
 * or revokes agents' session keys on-chain. The keys themselves are made and
 * kept by the API: the browser only ever sees their public half.
 *
 * Browser only (WebAuthn): the SDK is loaded when first needed.
 */

type Admin = CreateWalletResult & { signer: PasskeySigner }

let client: Promise<Client> | undefined
/** The passkey unlocked this visit, so granting several agents asks once. */
let admin: Admin | undefined

/**
 * Every chain a wallet is made on. A passkey wallet works only on the chains
 * it was made with, so it's made on all of them; the user picks which their
 * agents use in the app's settings.
 */
const CHAINS: { key: AltanaChainKey; chainId: number; name: string; coin: string }[] = [
  { key: "celo_sepolia", chainId: 11142220, name: "Celo testnet", coin: "CELO" },
  { key: "celo", chainId: 42220, name: "Celo", coin: "CELO" },
  { key: "bnb_testnet", chainId: 97, name: "BNB Chain testnet", coin: "tBNB" },
  { key: "bnb", chainId: 56, name: "BNB Chain", coin: "BNB" },
  { key: "base_sepolia", chainId: 84532, name: "Base testnet", coin: "ETH" },
  { key: "ethereum", chainId: 1, name: "Ethereum", coin: "ETH" },
]

/**
 * The chains, each with its testnet and mainnet where Altana has one.
 * `soon`: Altana doesn't run on it yet (shown faintly, can't be picked; the
 * API's ALTANA_SOON_CHAINS says the same).
 */
export const ALTANA_FAMILIES: {
  key: string
  name: string
  testnet?: AltanaChainKey
  mainnet?: AltanaChainKey
  soon?: boolean
}[] = [
  { key: "celo", name: "Celo", testnet: "celo_sepolia", mainnet: "celo" },
  { key: "bnb", name: "BNB Chain", testnet: "bnb_testnet", mainnet: "bnb" },
  { key: "base", name: "Base", testnet: "base_sepolia", soon: true },
  { key: "ethereum", name: "Ethereum", mainnet: "ethereum" },
]

/** The ERC-8021 attribution code its transactions are tagged with (after Altana's own). */
const APP_CODE = process.env.NEXT_PUBLIC_ALTANA_APP_CODE?.trim() || "makbots"

function altana(): Promise<Client> {
  return (client ??= import("@altananetwork/sdk").then((sdk) =>
    sdk.createClient({
      // Setting a wallet up is free on each (nothing on-chain until it's used).
      chains: [sdk.CELO_SEPOLIA, sdk.CELO, sdk.BNB_TESTNET, sdk.BNB, sdk.BASE_SEPOLIA, sdk.ETHEREUM],
      appCode: APP_CODE,
      // Registering the wallet as an agent would ask for the passkey again.
      agentIdentity: false,
    }),
  ))
}

/**
 * A new wallet, its admin a new passkey on this device: its address, and the
 * chains it's on. The passkey is named after the account (`account`: its
 * name, else its email), "Ada Lovelace · makbots", so each account's is told
 * apart in the password manager.
 */
export async function createAltanaWallet(account: string): Promise<{ address: string; chains: AltanaChainKey[] }> {
  const name = account.trim() ? `${account.trim()} · makbots` : "makbots"
  const wallet = await (await altana()).createPasskeyWallet({ name })
  admin = wallet
  return { address: wallet.address, chains: CHAINS.map((c) => c.key) }
}

/**
 * The passkey of `address`: picked from the device's passkeys, once a visit.
 * The passkey carries its wallet's address; its public key comes from the
 * relay, which has it from when the wallet was made. (The SDK's own recovery
 * reads it from the on-chain registry instead, which is empty until the
 * wallet's first transaction: a wallet that never sent couldn't be used.)
 */
async function adminOf(address: string): Promise<Admin> {
  if (admin?.address.toLowerCase() === address.toLowerCase()) return admin
  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [],
      userVerification: "preferred",
    },
  })) as PublicKeyCredential | null
  if (!credential) throw new ShownError("No passkey was picked.")
  const handle = (credential.response as AuthenticatorAssertionResponse).userHandle
  const picked = handle && handle.byteLength === 20 ? hex(new Uint8Array(handle)) : undefined
  if (picked?.toLowerCase() !== address.toLowerCase())
    throw new ShownError("That passkey is for a different wallet. Pick the one you made for makbots.")
  const publicKey = await adminKeyOf(address as `0x${string}`)
  if (!publicKey) throw new ShownError("Couldn't find this wallet's passkey on Altana. Try again in a moment.")
  const sdk = await import("@altananetwork/sdk")
  const signer = sdk.signerFromPasskey({ kind: "webauthn", id: credential.id, publicKey })
  admin = { address: address as `0x${string}`, signer }
  return admin
}

/** The wallet's admin passkey's public key, as Altana's relays have it (testnet first, then mainnet). */
async function adminKeyOf(address: `0x${string}`): Promise<`0x${string}` | undefined> {
  const sdk = await import("@altananetwork/sdk")
  for (const relay of [sdk.TESTNET_RELAY_URL, sdk.RELAY_URL]) {
    try {
      const response = await fetch(relay, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "wallet_getKeys", params: [{ address }] }),
      })
      const body = (await response.json()) as {
        result?: Record<string, { type: string; role: string; publicKey: `0x${string}` }[]>
      }
      const key = Object.values(body.result ?? {})
        .flat()
        .find((k) => k.role === "admin" && k.type === "webauthnp256")
      if (key) return key.publicKey
    } catch {
      // That relay is down or doesn't know it: the other may.
    }
  }
  return undefined
}

const hex = (bytes: Uint8Array) => `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`

/** How a grant went: the chains it's on, and the ones it isn't on, in words. */
export interface AltanaGrant {
  transactionHash?: `0x${string}`
  chainIds: number[]
  /** "BNB Chain testnet: add a little tBNB there for fees." */
  skipped: string[]
}

/**
 * Grants an agent's session on-chain with the passkey, on each chain exactly
 * as the API made it (permissions, caps, expiry). Each chain is its own
 * transaction, so its own passkey prompt: a chain whose fee the wallet can't
 * pay is priced first (no prompt) and left out. Granted where it can be;
 * throws if that's nowhere, or not on `needed` (the chain the agent is about
 * to use).
 */
export async function grantAltanaSession(toGrant: AltanaSessionToGrant, needed?: AltanaChainKey): Promise<AltanaGrant> {
  const [first] = toGrant.sessions
  if (!first) throw new ShownError("There's nothing to grant.")
  const owner = await adminOf(first.session.walletAddress)
  const sdk = await altana()
  const grant: AltanaGrant = { chainIds: [], skipped: [] }
  // The one it needs first: if that fails, nothing else is asked for.
  const neededId = CHAINS.find((c) => c.key === needed)?.chainId
  const order = [...toGrant.sessions].sort((a, b) => Number(b.chainId === neededId) - Number(a.chainId === neededId))
  for (const { chainId, session } of order) {
    const chain = CHAINS.find((c) => c.chainId === chainId)
    const name = chain?.name ?? "a network"
    const options = {
      wallet: { address: session.walletAddress },
      signer: owner.signer,
      chainId,
      permissions: {
        calls: session.permissions.calls,
        spend: session.permissions.spend?.map((s) => ({ ...s, limit: BigInt(s.limit) })),
      },
      expiry: session.expiry,
      // Not listed in Altana's public KeyStore registry: that costs a fee in
      // the network's coin on every new key (about $0.50, 11 CELO on Celo),
      // and makbots never needs a third party to look the key up. The wallet
      // itself still enforces its permissions and expiry, and checks its
      // signatures. (The passkey is still registered once per network, on the
      // wallet's first action there: Altana always does that.)
      register: false,
      // Only its public half: granting needs nothing else, and the key stays with the API.
      sessionSigner: {
        type: "privateKey" as const,
        address: toGrant.keyAddress,
        publicKey: toGrant.publicKey,
        signDigest: () => Promise.reject(new Error("The wallet's key isn't in this browser.")),
      },
    }
    // Priced first, with no prompt: if the relay already says it won't go
    // (short of the fee, or its own trouble there), the passkey isn't asked.
    const quote = await sdk.quoteGrantSession(options).catch(() => undefined)
    const refused = quote?.lines.find((l) => l.chainId === chainId && l.reason && !l.deferred)?.reason
    const short = quote?.balances.some((b) => b.chainId === chainId && !b.sufficient && !b.reason)
    let why: string | undefined = refused ?? (short ? `Not enough ${chain?.coin ?? "coin"} there for the fee.` : undefined)
    let granted = false
    if (!why) {
      try {
        const result = await sdk.grantSession(options)
        granted = result.status === "granted"
        if (granted) grant.transactionHash ??= result.transactionHash
        else why = result.legs.find((l) => l.status === "FAILED")?.reason ?? "It didn't go through."
      } catch (error) {
        // A cancelled prompt stops it all; anything else is that chain's.
        if (error instanceof Error && error.name === "NotAllowedError") throw error
        const known = (await import("@altananetwork/sdk")).altanaErrorOf(error)
        why = known && known.code !== "unknown" ? known.message : error instanceof Error ? error.message : String(error)
      }
    }
    if (why) why = `${name}: ${plainReason(why)}`
    if (granted) grant.chainIds.push(chainId)
    else if (chainId === neededId) throw new ShownError(`Couldn't set it up on ${why}`)
    else grant.skipped.push(why!)
  }
  if (grant.chainIds.length === 0)
    throw new ShownError(
      grant.skipped.length === 1 ? `Couldn't set it up on ${grant.skipped[0]}` : `Couldn't set it up on any network. ${grant.skipped.join(" ")}`,
    )
  return grant
}

/**
 * Why a chain refused, for the user: Altana's own sentences about money
 * ("Not enough tBNB for the registration: needs about 0.002156 tBNB, you
 * have 0 tBNB. Add tBNB on BNB Smart Chain Testnet.") as they are; a fault
 * of the relay or its node (RPC codes, traces) in plain words, the original
 * in the console.
 */
function plainReason(raw: string): string {
  const first = raw.split("\n")[0].trim()
  const registration = registrationReason(first)
  if (registration) return registration
  if (/^not enough |insufficient (funds|balance)/i.test(first) && !/error code|-32\d{3}|0x[0-9a-f]{16}/i.test(first))
    return /[.!]$/.test(first) ? first : `${first}.`
  console.error("Altana:", raw)
  if (/insufficient funds|not enough/i.test(first)) return "The wallet doesn't have enough there for the fee."
  return "Altana's service for this network isn't working right now (it's on their side, not your balance). Try again later."
}

/**
 * Altana's "Not enough CELO for the registration: needs about 24.213075
 * CELO, you have 0.222559 CELO. Add CELO on Celo." as what it is: the
 * network's fee for registering the wallet's key there, what to add, and
 * the way round it. None for any other sentence.
 */
function registrationReason(sentence: string): string | undefined {
  const match = /^Not enough (\S+) for the registration: needs about ([\d.]+) \S+, you have ([\d.]+) \S+\. Add .+ on (.+)\.$/.exec(sentence)
  if (!match) return undefined
  const [, coin, need, have, network] = match
  // Rounded so it's enough (the fee) and not more than there is (the balance).
  const needs = Math.ceil(Number(need) * 100) / 100
  const has = Math.floor(Number(have) * 100) / 100
  const short = Math.ceil((Number(need) - Number(have)) * 100) / 100
  return (
    `${network} charges a fee to register the wallet's key there: about ${needs} ${coin}, and what isn't used is refunded. ` +
    `The wallet has ${has} ${coin}. Add about ${short} ${coin} on ${network} and try again, ` +
    `or turn ${network} off in Apps → Altana → Networks for now.`
  )
}

/**
 * What the wallet is listed with as an agent: public and on-chain, so nothing
 * about the user. Its link is the wallet's page on Altana's explorer (its
 * keys and what each may do).
 */
const AGENT_RECORD = {
  name: "makbots agents",
  description:
    "AI agents on makbots that pay, swap and lend from this Altana wallet, each under a key with a spending cap, a list of the contracts it may call and an expiry, which the owner can revoke.",
}

/**
 * Lists the wallet as an agent in the network's ERC-8004 registry, with the
 * passkey: one transaction, from the wallet itself (it owns the listing),
 * tagged as Altana's and makbots'. Its number in the registry, and the
 * transaction.
 */
export async function registerAltanaIdentity(
  walletAddress: string,
  chain: AltanaChainKey,
): Promise<{ agentId: string; transactionHash?: `0x${string}` }> {
  const network = CHAINS.find((c) => c.key === chain)
  if (!network) throw new ShownError("That network has no agent registry.")
  const owner = await adminOf(walletAddress)
  const sdk = await import("@altananetwork/sdk")
  const config = [sdk.CELO_SEPOLIA, sdk.CELO, sdk.BNB_TESTNET, sdk.BNB, sdk.BASE_SEPOLIA, sdk.ETHEREUM].find(
    (n) => n.chainId === network.chainId,
  )!
  const wallet = { address: owner.address }
  if ((await sdk.erc8004AgentCount(config, wallet.address)) > BigInt(0))
    throw new ShownError(`This wallet is already listed as an agent on ${network.name}.`)
  try {
    const sent = await sdk.registerErc8004Agent(
      wallet,
      owner.signer,
      {
        agentUri: sdk.encodeErc8004AgentUri(sdk.agentIdentityFile(config, wallet.address, AGENT_RECORD)),
        metadata: [sdk.ALTANA_AGENT_TAG],
      },
      { network: config, attribution: sdk.attributionTag(sdk.attributionCodes(APP_CODE)), agentIdentity: false },
    )
    return { agentId: sent.agentId.toString(), transactionHash: sent.transactionHash }
  } catch (error) {
    // A cancelled prompt is the user's: no message.
    if (error instanceof Error && error.name === "NotAllowedError") throw error
    const known = sdk.altanaErrorOf(error)
    const why = known && known.code !== "unknown" ? known.message : error instanceof Error ? error.message : String(error)
    throw new ShownError(`Couldn't register it on ${network.name}: ${plainReason(why)}`)
  }
}

const EXPLORERS: Record<number, string> = {
  42220: "https://celoscan.io",
  11142220: "https://celo-sepolia.blockscout.com",
  56: "https://bscscan.com",
  97: "https://testnet.bscscan.com",
  84532: "https://sepolia.basescan.org",
  1: "https://etherscan.io",
}

/**
 * Revokes the wallet's key on-chain with the passkey, on every network that
 * holds it: it can't sign again. The revoke transaction (Celo's first), and
 * its page on the network's explorer.
 */
export async function revokeAltanaSession(
  walletAddress: string,
  publicKey: `0x${string}`,
): Promise<{ transactionHash: `0x${string}`; url?: string }> {
  const owner = await adminOf(walletAddress)
  const result = await (await altana()).revokeSession({
    wallet: { address: walletAddress as `0x${string}` },
    signer: owner.signer,
    session: publicKey,
    chainId: 42220,
  })
  const legs = result.legs.filter((l) => l.kind === "account" && l.status === "CONFIRMED" && l.transactionHash)
  const leg = legs.find((l) => l.chainId === 42220) ?? legs[0]
  if (!leg?.transactionHash) {
    const failed = result.legs.find((l) => l.status === "FAILED")
    throw new ShownError(failed ? `Couldn't revoke it: ${plainReason(failed.reason ?? "it didn't go through.")}` : "No network holds this key.")
  }
  const explorer = EXPLORERS[leg.chainId]
  return { transactionHash: leg.transactionHash, url: explorer && `${explorer}/tx/${leg.transactionHash}` }
}
