/**
 * Shapes of the backend's responses (backend/src). Keep in sync with:
 *  - users.service.ts            publicUserSelect      → PublicUser
 *  - organisations.service.ts    organisation, members → Organisation, Member
 *  - settings.service.ts         view()                → AppSettings
 *  - ai/ai-providers.ts          AI_PROVIDERS          → AiProviderInfo
 * Dates arrive as ISO strings over JSON.
 */

export type PlatformRole = "USER" | "ADMIN"
export type OrganisationRole = "ADMIN" | "MEMBER"
/** backend AiProvider enum (schema.prisma), in display order. */
export const AI_PROVIDER_IDS = [
  "ANTHROPIC",
  "OPENAI",
  "GOOGLE",
  "MISTRAL",
  "XAI",
  "DEEPSEEK",
  "GROQ",
  "OPENROUTER",
  "TOGETHER",
  "CEREBRAS",
] as const
export type AiProvider = (typeof AI_PROVIDER_IDS)[number]

/** GET /auth/me */
export interface PublicUser {
  id: string
  email: string
  name: string | null
  role: PlatformRole
  emailVerifiedAt: string | null
  /** The setup step a new account is on; null once it's through. */
  onboarding: Onboarding | null
  /** Chats pinned to the top of the sidebar (agent or team chat ids), most recent first. */
  pinnedChats: string[]
  /** The sidebar's other chats in the order the user dragged them to; ones not in it follow. */
  chatOrder: string[]
  /** False for an account that signs in only with Google (Settings then asks for no password). Sent by GET and PATCH /auth/me. */
  hasPassword?: boolean
  createdAt: string
  updatedAt: string
}

/** backend Onboarding enum: the steps of setting up a new account, in order. */
export const ONBOARDING_STEPS = ["CONNECT_AI", "CHOOSE_MODEL", "MEET_TEAM", "WALLET"] as const
export type Onboarding = (typeof ONBOARDING_STEPS)[number]

/** GET /organisations/:id (GET /organisations adds `role`, the caller's role). */
export interface Organisation {
  id: string
  name: string
  logoUrl: string | null
  website: string | null
  about: string | null
  createdAt: string
  updatedAt: string
}

/** GET /organisations/:id/members */
export interface Member {
  role: OrganisationRole
  createdAt: string
  user: { id: string; email: string; name: string | null }
}

/** GET /ai/providers */
export interface AiProviderInfo {
  provider: AiProvider
  name: string
  /** One line for lists, e.g. "Claude models". */
  description: string
  apiKeysUrl: string
}

/** GET /organisations/:id/settings/models: what each connected provider's key can use, asked live. */
export interface ProviderModelList {
  provider: AiProvider
  name: string
  /** Newest first. */
  models: { id: string; name: string }[]
  /** Why `models` is empty: the key was rejected, the provider was down… */
  error: string | null
}

/** GET /organisations/:id/settings */
export interface AppSettings {
  defaultAiProvider: AiProvider | null
  defaultModel: string | null
  providers: {
    provider: AiProvider
    name: string
    keyConfigured: boolean
    /** "…abcd", never the key. */
    keyHint: string | null
    keyUpdatedAt: string | null
  }[]
  agents: {
    id: string
    name: string
    role: string
    avatar: string | null
    aiProvider: AiProvider | null
    model: string | null
    usesDefault: boolean
    effectiveAiProvider: AiProvider | null
    effectiveModel: string | null
    /** A model is chosen and its provider has a key. */
    ready: boolean
  }[]
}

/** GET /organisations/:id/agents (one item) — backend Agent model. */
export interface Agent {
  id: string
  organisationId: string
  createdById: string | null
  name: string
  role: string
  /** The character it looks like (see CHARACTERS in lib/agents); null = its initial. */
  avatar: string | null
  instructions: string
  memory: string
  tools: string[]
  /** Own provider + model; both null = the organisation's default. */
  aiProvider: AiProvider | null
  model: string | null
  position: number
  createdAt: string
  updatedAt: string
}

/** workspace.get: the signed-in user's organisation and everything the dashboard shows. */
export interface Workspace {
  organisation: Organisation
  /** The user's role in it. */
  role: OrganisationRole
  /** In display order (position). */
  agents: Agent[]
  settings: AppSettings
}

/** Where an agent's reply is: replies are written in the background, so one can be read while it's coming. */
export type ChatMessageStatus = "streaming" | "done" | "stopped" | "failed"

/** What each chat message carries besides its parts. */
export interface ChatMessageMetadata {
  /** ISO time it was written. */
  createdAt: string
  status: ChatMessageStatus
  /** Why a failed reply failed. */
  error?: string
  /** A teammate's reply in this conversation: the agent who wrote it (none: the conversation's agent). */
  agentId?: string
  /** A reply a teammate was handed: who handed it over, from which reply, and the task. */
  handoff?: Handoff
  /** You've answered all it asked, and it's being done now (a payment going through): the chat is busy. */
  acting?: boolean
  /** A user message that came another way: from Telegram or Slack, or a trading session's round. */
  via?: "telegram" | "slack" | "session"
}

/** A task one agent passed to another in a conversation (hand_off, or picked on an access request). */
export interface Handoff {
  /** The reply that handed it over. */
  of: string
  fromAgentId: string
  task: string
  details: string[]
}

/** A chat message: the AI SDK's UIMessage, as useChat shows it and the API stores it. */
export type ChatMessage = import("ai").UIMessage<ChatMessageMetadata>

/** One of the user's conversations with an agent (GET …/conversations). */
export interface ConversationSummary {
  id: string
  title: string | null
  lastMessageAt: string
  createdAt: string
  /** A reply finished since you last saw it (what the sidebar's badge counts). */
  unread?: boolean
}

/** A conversation with its messages, oldest first (GET …/conversations/:id). */
export interface Conversation extends ConversationSummary {
  messages: ChatMessage[]
  /** A run is going for it (writing, waiting for your answer, doing it): the chat is running, and takes no new message. */
  running: boolean
}

/** A message just sent: it and the empty reply the agent is now writing in the background. */
export interface StartedTurn {
  conversationId: string
  userMessage: ChatMessage
  assistantMessage: ChatMessage
}

/**
 * Something an agent asked to do that waits for the user (a tool part's
 * output while it waits, and after): "pending" until approved or turned down,
 * then what became of it.
 */
export interface ApprovalOutput {
  approvalId: string
  /** What's asked: the tool's own action, or "request_access" when a call needs access first. */
  action?: string
  /** What will be done, as stored (with the user's edit, or the times offered and the one picked). */
  input?: unknown
  status: "pending" | "approved" | "denied" | "expired"
  title: string
  detail: string
  /** What the action did, once approved and done. */
  result?: unknown
  /** Why it couldn't be done, once approved. */
  error?: string
  /** Why it was turned down. */
  reason?: string
  /** Done without asking: the user lets this agent act on its own. */
  auto?: true
  /** Still waiting, and the kind of thing the agent may do without asking: it can be always allowed from the card. */
  routine?: true
}

/** Whether an agent asks you before acting, or just acts (sensitive actions always ask). Each person's own. */
export const APPROVAL_MODES = ["ASK", "ALWAYS_ALLOW"] as const
export type ApprovalMode = (typeof APPROVAL_MODES)[number]

/** A reply as far as it's got, as published live (the whole message each time). */
export interface ReplySnapshot {
  messageId: string
  status: ChatMessageStatus
  parts: ChatMessage["parts"]
  error?: string
  /** A teammate's reply: who's writing it. */
  agentId?: string
  /** A reply a teammate was handed: the task. */
  handoff?: Handoff
  /** What you approved in it is being done (absent: it isn't). */
  acting?: true
}

/**
 * GET /organisations/:id/activity: what an agent is up to for the signed-in
 * user (backend conversations/agent-activity.ts), live on `activity:<userId>`.
 */
export interface AgentActivity {
  /** The agent's id; for the team chat, the chat's id. */
  agentId: string
  status: "working" | "needs-you" | "done" | "ready"
  /** In words: the approval's title, "Writing", the reply's first words… */
  detail: string | null
  /** While working: the tool it's calling. */
  tool: string | null
  /** While working: when it started (ISO). */
  since: string | null
  /** When that last happened (ISO). */
  at: string | null
  /** Conversations with replies not seen yet. */
  unread: number
  conversationId: string | null
}

/** Access to one conversation's live replies (Inngest Realtime). */
export interface RealtimeToken {
  key: string
  apiBaseUrl?: string
  channel: string
  topic: "message"
}

/** A user's account at an outside service (GET /integrations). Tokens never leave the API. */
export interface Connection {
  provider: ConnectionProvider
  /** The email (Google), "@login" (GitHub), or the wallet's address. */
  accountEmail: string
  scopes: string[]
  connectedAt: string
  /** GitHub: where the user chooses which repositories makbots may see. */
  manageUrl?: string
  /** The wallet: the network it's on, e.g. "Base Sepolia (test network)". */
  network?: string
}

/** The user's wallet in their own Privy app (GET /integrations/wallet). Never the secret: only its last 4 characters. */
export interface PrivyWallet {
  address: string
  /** Its Solana wallet, once made (on connecting, or the first time it's used). */
  solanaAddress: string | null
  /** Its Sui and Tron wallets: addresses to receive on, made like the Solana one. */
  suiAddress: string | null
  tronAddress: string | null
  appId: string
  secretHint: string
  networks: { key: string; name: string; testnet: boolean }[]
}

/** The outside accounts users connect (GET /integrations). */
export const CONNECTION_PROVIDERS = ["google", "github", "privy", "altana", "linear", "slack"] as const
export type ConnectionProvider = (typeof CONNECTION_PROVIDERS)[number]

/** The networks an Altana wallet can be on: each chain's testnet and mainnet. */
export type AltanaChainKey = "celo_sepolia" | "celo" | "bnb_testnet" | "bnb" | "base_sepolia" | "ethereum"
export type AltanaChainFamily = "celo" | "bnb" | "base" | "ethereum"

/** One chain's session for the passkey to grant, exactly as given. */
export interface AltanaChainSession {
  chainId: number
  session: {
    walletAddress: `0x${string}`
    publicKey: `0x${string}`
    permissions: {
      calls?: ({ to: `0x${string}`; signature?: string } | { signature: string })[]
      spend?: { limit: string; period: "minute" | "hour" | "day" | "week" | "month" | "year"; token?: `0x${string}` }[]
    }
    expiry: number
  }
}

/** The browser grants this with the wallet's passkey, chain by chain (POST /integrations/altana/key). */
export interface AltanaSessionToGrant {
  id: string
  keyAddress: `0x${string}`
  publicKey: `0x${string}`
  sessions: AltanaChainSession[]
}

/** Which chains and tokens agents may use on the user's Altana wallet (GET /integrations/altana/settings). */
export interface AltanaSettings {
  /** The most the wallet's key may spend in a UTC day of a token without its own cap: enforced on-chain. */
  dailyCap: string
  /** Each token agents may use (the networks' coins first), with its daily cap; fees count towards the coin's. */
  caps: { symbol: string; dailyCap: string }[]
  chains: {
    key: AltanaChainKey
    family: AltanaChainFamily
    /** "Celo" */
    familyName: string
    /** Real money. */
    mainnet: boolean
    /** "Celo Sepolia" */
    name: string
    /** Its coin, which pays the network's fees: "CELO". */
    native: string
    /** The wallet was made on it: only then can it be turned on. */
    onWallet: boolean
    enabled: boolean
    /** Its chain isn't on Altana yet: it can't be turned on. */
    soon: boolean
    /** The built-in tokens it has. */
    assets: string[]
  }[]
  assets: { symbol: string; enabled: boolean }[]
  customTokens: {
    chain: AltanaChainKey
    chainName: string
    family: AltanaChainFamily
    mainnet: boolean
    address: `0x${string}`
    symbol: string
  }[]
}

/** Where the user's Altana wallet is listed as an agent, ERC-8004 (GET /integrations/altana/identity). */
export interface AltanaIdentity {
  wallet: `0x${string}`
  /** The wallet's networks that have an agent registry. */
  networks: {
    key: AltanaChainKey
    family: AltanaChainFamily
    familyName: string
    mainnet: boolean
    /** Its number in the registry; null until it's registered. */
    agentId: string | null
    /** Its public page (8004scan). */
    page: string | null
  }[]
}

/** An agent with access to the user's wallet, and the most it may send in a payment (GET /integrations/altana/spending). */
export interface AgentSpending {
  agentId: string
  canSend: boolean
  /** "10", or null for no limit. */
  limit: string | null
}

/** The wallet's key, which every agent acts through (never its secret). */
export interface AltanaWalletKey {
  id: string
  /** Pending: made, not granted with the passkey yet. */
  status: "pending" | "active"
  /** Where it may move what. */
  covers: { chain: string; tokens: string[] }[]
  expiresAt: string
  publicKey: `0x${string}`
}

/** The wallet's key, and whether it needs the passkey (GET /integrations/altana/key). */
export interface AltanaKeyState {
  key: AltanaWalletKey | null
  /** None yet, or expired or not covering what agents may now use. */
  needs: "new" | "renew" | null
  why?: string
}

/** One agent's access to the signed-in user's account, for one integration (GET /integrations/grants). */
export interface Grant {
  integration: string
  agentId: string
  /** What it may do: the integration's permission keys, e.g. ["view", "create"]. */
  permissions: string[]
  tools: string[]
}

/** An app as the backend defines it (GET /integrations/apps): its kind, and a dapp's networks. */
export interface AppInfo {
  key: string
  name: string
  category: "calendar" | "email" | "code" | "wallet" | "dapp"
  /** A dapp's networks: where it's deployed (Altana's, or the Privy wallet's: "arbitrum", "polygon"…). */
  chains?: { key: string; name: string; family: string; mainnet: boolean }[]
}

/** How often a schedule runs. */
export type ScheduleRepeat = "once" | "interval" | "daily" | "weekdays" | "weekly" | "monthly"

/** How a schedule's run went: as its reply went, once it started. */
export type ScheduleRunOutcome = "running" | "waiting" | "done" | "failed" | "stopped" | "skipped"

/** One time a schedule ran (GET /organisations/:id/schedules/:id/runs). */
export interface ScheduleRun {
  id: string
  at: string
  /** Run by hand ("Run now"). */
  manual: boolean
  outcome: ScheduleRunOutcome
  /** Why it was skipped or couldn't start. */
  note: string | null
}

/** Something an agent does on a timetable, for the user who made it (GET /organisations/:id/schedules). */
export interface Schedule {
  id: string
  name: string
  /** What the agent is told each time. */
  instruction: string
  agent: { id: string; name: string; avatar: string | null; role: string }
  repeat: ScheduleRepeat
  /** once: when (ISO). interval: where its runs are counted from. */
  runAt: string | null
  /** "08:00", in timeZone. */
  time: string | null
  /** weekly: 0 (Sunday) to 6. */
  days: number[]
  dayOfMonth: number | null
  /** interval: every how many minutes. */
  everyMinutes: number | null
  timeZone: string
  /** "Weekdays at 08:00". */
  summary: string
  /** done: a one-off that has run. */
  status: "active" | "paused" | "done"
  /** Why it paused by itself. */
  pausedReason: string | null
  nextRunAt: string | null
  lastRun: ScheduleRun | null
  /** Where its runs are, once it has run. */
  conversationId: string | null
  createdAt: string
}

/** GET /organisations/:id/telegram: the user's own Telegram bot (null when not connected). */
export interface TelegramStatus {
  botUsername: string
  agent: { id: string; name: string; avatar: string | null; role: string }
  /** Paired with the user's Telegram account: the agent answers it. */
  paired: boolean
  pairedName: string | null
  /** Until paired: opens the bot in Telegram, ready to press Start. */
  pairLink: string | null
  /** Its chat in the app. */
  conversationId: string
  connectedAt: string
}

/** GET …/slack: the user's own Slack app, answered by one of their agents (null: not connected). */
export interface SlackStatus {
  workspace: string
  /** The app's name in Slack. */
  botName: string
  agent: { id: string; name: string; avatar: string | null; role: string }
  /** It answers in another of the user's organisations. */
  elsewhere: boolean
  /** Paired with the user's own Slack account: the agent answers it. */
  paired: boolean
  pairedName: string | null
  /** Until paired: what to send the app from their own account. */
  pairCode: string | null
  /** Opens the app's direct messages in Slack. */
  openLink: string
  /** Its chat in the app. */
  conversationId: string
  connectedAt: string
}

/** GET …/team-chat: the user's group chat with the organisation's agents. */
export interface TeamChat {
  id: string
  /** "Team Trading" unless renamed. */
  name: string
  /** Its messages go through the conversation endpoints, under the lead's id. */
  conversationId: string
  /** Answers what names no one: the first member, in the agents' order. */
  leadId: string
  /** The members, in the agents' order. */
  agentIds: string[]
  /** A reply came since the user last looked. */
  unread: boolean
}

/** A blank in a playbook's fill-in sentence. */
export interface PlaybookField {
  key: string
  label: string
  /** market: a Hyperliquid market ("BTC"); text: a few words (a topic, a list of markets), maybe empty. */
  kind: "usd" | "percent" | "token" | "tokens" | "weekday" | "time" | "interval" | "market" | "text" | "choice" | "choices" | "tags"
  min?: number
  /** text: the most characters. */
  maxLength?: number
  /** text: what the sentence says when it's empty, e.g. "the busiest markets". */
  blank?: string
  /** choice(s): each option in words. */
  optionLabels?: Record<string, string>
  max?: number
  maxItems?: number
  /** token(s): the tokens; interval: the minutes to pick from. */
  options?: (string | number)[]
  default: unknown
}

/** GET /organisations/:id/playbooks/catalog: a ready-made strategy to give an agent. */
export interface PlaybookInfo {
  key: string
  name: string
  category: "invest" | "protect" | "informed" | "trade"
  risk: "low" | "medium"
  summary: string
  /** The fill-in sentence: `{amountUsd}` marks a field. */
  sentence: string
  fields: PlaybookField[]
  flow: { when: string; check: string; act: string; after: string }
  limits: string[]
  /** What practice mode does instead of trading. */
  practice: string
  trades: boolean
  /** Trading ones: what they trade. */
  venue?: PlaybookVenue
  /** The modes it runs in: trading ones inform, practice or live; the others practice. */
  modes: PlaybookMode[]
  /** One the user built: key "custom:<id>". */
  custom?: { id: string; definition: CustomPlaybookDefinition }
}

export type PlaybookToken = "ETH" | "BTC" | "SOL"

/** inform: reads the markets and tells you, never trades; practice: paper; live: real money, within the agent's rules. */
export type PlaybookMode = "inform" | "practice" | "live"
export type PlaybookVenue = "perps" | "predictions" | "both"

/** A playbook the agent offers in the chat (playbook_offer), filled in, not started. */
export interface PlaybookOffer {
  agentId: string
  template: string
  templateName: string
  name: string
  summary: string
  sentence: string
  settings: Record<string, unknown>
  mode: PlaybookMode
  modes: PlaybookMode[]
  venue: PlaybookVenue | null
  limits: string[]
}

/** A playbook the user builds: When → only if → do → then. */
export interface CustomPlaybookDefinition {
  trigger:
    | {
        kind: "schedule"
        repeat: "daily" | "weekly" | "monthly" | "interval"
        time?: string
        /** weekly: 0 (Sunday) to 6. */
        days?: number[]
        dayOfMonth?: number
        everyMinutes?: number
      }
    | { kind: "price"; token: PlaybookToken; move: "below" | "above" | "falls" | "rises"; value: number }
  conditions: { token: PlaybookToken; op: "below" | "above"; usd: number }[]
  action:
    | { kind: "buy"; token: PlaybookToken; amountUsd: number }
    | { kind: "sell"; token: PlaybookToken; percent: number }
    | { kind: "alert"; note?: string }
  monthlyBudgetUsd: number | null
  after: "keep" | "stop"
  timeZone: string
}

/** A playbook's report card (a `data-playbook` part, and its events). */
export interface PlaybookCard {
  title: string
  tone: "good" | "alert" | "neutral"
  lines: { label: string; value: string }[]
}

export interface PlaybookEvent {
  id: string
  kind: string
  text: string
  card: PlaybookCard | null
  at: string
}

/** One thing done after each of a playbook's reports: an app of the user's, and what to do with it. */
export interface PlaybookStep {
  app: string
  /** Empty: just send me the report there (apps that can, like Telegram). */
  instruction: string
}

/** GET /organisations/:id/playbooks/apps: an app a step can use. */
export interface StepApp {
  key: string
  name: string
  /** It can send the user the report itself, so it needs no instruction. */
  direct: boolean
  /** The agent has tools for it, so it can be told what to do with it. */
  tools: boolean
  /** Set up for the user; else it's offered to set up in Apps first (Telegram not paired yet). */
  ready?: boolean
}

/** POST /organisations/:id/playbooks/:id/run: what running it now did. */
export interface PlaybookRun {
  /** What it said in its chat, or that it checked and had nothing to say. */
  text: string
  reported: boolean
  failed: boolean
  playbook: Playbook
}

/** GET /organisations/:id/playbooks: a playbook given to an agent. */
export interface Playbook {
  id: string
  template: string
  /** The user's own playbook it came from, if it's still there. */
  customId: string | null
  name: string
  /** The sentence with its settings. */
  sentence: string
  settings: Record<string, unknown>
  agent: { id: string; name: string; avatar: string | null; role: string }
  mode: PlaybookMode
  modes: PlaybookMode[]
  venue: PlaybookVenue | null
  /** What happens after each report, in order. */
  steps: PlaybookStep[]
  /** Whether the user gave it a name of their own (name is then theirs). */
  renamed: boolean
  /** done: a safety net that went off. */
  status: "active" | "paused" | "done"
  nextRunAt: string | null
  lastRunAt: string | null
  lastEvent: PlaybookEvent | null
  /** Where it reports, once it has. */
  conversationId: string | null
  createdAt: string
}

/** An order an agent placed for the user that fills later, e.g. a CoW Protocol limit order (GET /organisations/:id/orders). */
export interface TradeOrder {
  id: string
  /** The exchange: "cow". */
  provider: string
  providerName: string
  /** "base". */
  chain: string
  chainName: string
  kind: "market" | "limit"
  status: "open" | "filled" | "cancelled" | "expired"
  sellSymbol: string
  buySymbol: string
  /** "10 USDC". */
  sell: string
  /** The least it gets: "0.005 WETH". */
  atLeast: string
  /** "1 WETH ≈ 2,000 USDC". */
  limitPrice?: string
  /** Once filled: what traded, and at what price. */
  sold?: string
  bought?: string
  filledPrice?: string
  /** Its page on the exchange's explorer. */
  link: string
  expiresAt: string
  closedAt: string | null
  createdAt: string
  /** The chat it was placed from, where its notices go. */
  conversationId: string | null
  agent: { id: string; name: string; avatar: string | null; role: string } | null
}

/** A perps position open on the user's Hyperliquid account (GET /integrations/hyperliquid/account). */
export interface PerpPosition {
  /** "BTC", or "xyz:GOLD" on a builder exchange. */
  market: string
  isLong: boolean
  size: number
  entryPx: number
  markPx: number
  valueUsd: number
  unrealizedPnl: number
  /** On the margin, as a fraction. */
  returnOnEquity: number
  liquidationPx: number | null
  marginUsed: number
  leverage: number
  marginMode: "cross" | "isolated"
  takeProfit?: number
  stopLoss?: number
  fundingSinceOpen: number
}

/** An order waiting on the account: a limit entry, or a take profit / stop loss. */
export interface PerpOrder {
  market: string
  orderId: number
  side: "buy" | "sell"
  /** Hyperliquid's name: "Limit", "Stop Market", "Take Profit Market"… */
  kind: string
  price: number
  size: number
  triggerPx?: number
  reduceOnly: boolean
  placedAt: string
}

export interface PerpAccount {
  address: string
  link: string
  accountValue: number
  withdrawable: number
  marginUsed: number
  positions: PerpPosition[]
  orders: PerpOrder[]
  todayPnlUsd: number
}

/** A closed perps position opened through makbots, and how it turned out (GET /integrations/hyperliquid/positions/closed). */
export interface ClosedPerp {
  id: string
  agentId: string | null
  market: string
  side: "long" | "short"
  /** Null on positions closed before results were kept. */
  closedBy: "take_profit" | "stop_loss" | "liquidated" | "closed" | null
  entryPrice: number | null
  exitPrice: number | null
  size: number | null
  /** After every fee, with funding: null when unknown. */
  pnlUsd: number | null
  feesUsd: number | null
  /** Received positive, paid negative. */
  fundingUsd: number | null
  openedAt: string
  closedAt: string | null
}

/** The rules an agent trades perps by, all set by the user (none has a default). */
export interface PerpsRules {
  markets: string[]
  sides: "both" | "long" | "short"
  marginMode: "cross" | "isolated"
  maxLeverage: number
  maxPositionUsd: string
  maxTotalUsd: string
  maxOpenPositions: number
  dailyLossUsd: string
  requireStopLoss: boolean
  maxLossPerTradeUsd: string | null
  strategy: string | null
  paused: boolean
  /** autopilot: opens positions and starts strategies within the rules on its own; ask: each waits for approval. */
  autonomy: "autopilot" | "ask"
}

/** What starting a trade idea live needs now (POST /integrations/hyperliquid/ideas/live-plan). */
export type IdeaLivePlan =
  | { wallet: false }
  | {
      wallet: true
      /** The account has the margin: it can start. */
      ready: boolean
      marginUsd: number
      freeUsd: number
      /** Short of margin, and the wallet has the USDC: the deposit that covers it. */
      deposit?: { amount: string; from: string; arrives: string; fees: string; receive: string }
      /** Short, and the wallet hasn't it either: where to send USDC, and how much. */
      receive?: {
        address: string
        amount: string
        token: { symbol: string; address?: string }
        chain: { key: string; name: string; family: string; mainnet: boolean }
      }
    }

/** A rule-based strategy an agent set up: opens a position when the price crosses a level. */
export interface PerpsStrategy {
  id: string
  agentId: string
  market: string
  side: "long" | "short"
  trigger: "above" | "below"
  triggerPrice: number
  sizeUsd: number
  leverage: number
  takeProfit: number | null
  stopLoss: number | null
  trailPercent: number | null
  paper: boolean
  /** active: waiting for its trigger; firing; open: filled and managed (trailing or paper); then done, failed, cancelled, expired. */
  status: "active" | "firing" | "open" | "done" | "failed" | "cancelled" | "expired"
  expiresAt: string | null
  firedAt: string | null
  entryPrice: number | null
  currentStop: number | null
  exitPrice: number | null
  /** Paper only: the result before fees. */
  pnlUsd: number | null
  note: string | null
  createdAt: string
}

/** An agent with access to Hyperliquid, and its rules (null: not set, so it can't open positions). */
export interface AgentPerpsRules {
  agentId: string
  canTrade: boolean
  rules: PerpsRules | null
}

/** A perps market with prices now. */
/** An order as numbers, and the limits it must stay within: what a position card needs to let the user change it. */
export interface PositionTicket {
  /** The market's price when it was asked. */
  price: number
  szDecimals: number
  /** The market's most leverage. */
  maxLeverage: number
  marginMode: "cross" | "isolated"
  /** USDC free to trade. */
  available: number
  minOrderUsd: number
  maxSlippagePercent: number
  order: {
    side: "long" | "short"
    sizeUsd: number
    leverage: number
    limitPrice?: number
    takeProfit?: number
    stopLoss?: number
  }
  /** The agent's rules as numbers (none when the user trades in the app). */
  limits?: {
    sides: "both" | "long" | "short"
    maxLeverage: number
    maxPositionUsd: number
    /** Already open on this market, toward maxPositionUsd. */
    heldUsd: number
    requireStopLoss: boolean
    maxLossPerTradeUsd?: number
  }
}

/** A market's order book: the best levels each side, best first. */
/** One of Hyperliquid's exchanges: "" (its own) or a builder-deployed one ("xyz"), and its name. */
export interface PerpExchange {
  dex: string
  name: string
}

export interface PerpBook {
  market: string
  bids: { price: number; size: number; orders: number }[]
  asks: { price: number; size: number; orders: number }[]
}

export interface PerpMarket {
  name: string
  dex: string
  assetId: number
  szDecimals: number
  maxLeverage: number
  isolatedOnly: boolean
  markPx: number
  midPx?: number
  prevDayPx?: number
  funding?: number
  openInterest?: number
  dayVolumeUsd?: number
  /** Hyperliquid's own details (builder exchanges'): "stocks", "preipo", "commodities"… */
  category?: string
  /** Words it's known by, e.g. ["anthropic", "claude"] for xyz:ANT. */
  keywords?: string[]
}

/** One candle: opening time (ms), open, high, low, close, volume. */
export interface CandleBar {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
}

/** What the backend read from the candles (hyperliquid-candles.ts summarize). */
export interface CandleSummary {
  close: number
  changePercent: number
  high: number
  low: number
  recentHigh: number
  recentLow: number
  atr?: number
  atrPercent?: number
  stopForLong?: number
  stopForShort?: number
  sma20?: number
  sma50?: number
  trend?: "up" | "down" | "sideways"
}

/** A prediction market's outcome: its price is the chance the market gives it (0 to 1). */
export interface PredictionOutcome {
  name: string
  price: number
  tokenId: string
}

/** A prediction market (Polymarket) as makbots reads it. */
export interface PredictionMarket {
  id: string
  question: string
  slug: string | null
  /** In a multi-outcome event, this market's own label ("Cut", "Le Pen"). */
  label: string | null
  outcomes: PredictionOutcome[]
  volumeUsd: number
  volume24hUsd: number
  liquidityUsd: number
  dayChange: number | null
  endDate: string | null
  closed: boolean
  winner: string | null
  /** A game's market: "moneyline" (who wins), "spreads", "totals"…; null (or missing on older cards) outside sports. */
  kind?: string | null
}

/** A side in a game, as Polymarket shows it. */
export interface PredictionTeam {
  name: string
  alias: string | null
  /** "#1D428A"; null when Polymarket has none. */
  color: string | null
  logo: string | null
}

export interface PredictionEvent {
  /** Its venue's key and name; missing on Polymarket's older cards. */
  venue?: string
  venueName?: string
  id: string
  slug: string | null
  title: string
  url: string
  endDate: string | null
  volumeUsd: number
  volume24hUsd: number
  /** Every open market it has (a game: dozens); missing on older cards. */
  marketCount?: number
  /** A game's sides, with Polymarket's colour and logo for each; missing on older cards. */
  teams?: PredictionTeam[]
  markets: PredictionMarket[]
}

/** A (paper) position on a prediction market, with its value now while open. */
/** One venue's side of a bet: its venue, market and outcome. */
export interface PredictionLeg {
  venue: string
  marketId: string
  outcome: string
}

/** What an amount buys of a bet on one venue now, walked through its order book. */
export interface PredictionLegQuote extends PredictionLeg {
  venueName: string
  question: string
  shares: number
  avgPrice: number
  usd: number
  partial: boolean
  payoutUsd: number
  /** Why it can't be bought there now. */
  error?: string
}

/** The same bet's price for an amount on each venue, most shares first. */
export interface PredictionQuotes {
  amountUsd: number
  quotes: PredictionLegQuote[]
  /** The venue where it buys the most. */
  best: string | null
  /** How much more it pays if it wins there than on the next best. */
  extraUsd?: number
}

/** A prediction venue (Polymarket, Limitless…), and whether it takes live bets. */
export interface PredictionVenue {
  key: string
  name: string
  live: boolean
  categories: string[]
}

export interface PredictionPosition {
  id: string
  /** Its venue's key ("polymarket", "limitless") and name. */
  venue: string
  venueName: string
  /** The agent it's for: who placed it, or whose card it was placed from. */
  agentId: string
  marketId: string
  question: string
  url: string
  outcome: string
  paper: boolean
  shares: number
  avgPrice: number
  costUsd: number
  /** open | sold | resolved */
  status: string
  endDate: string | null
  price: number | null
  valueUsd: number | null
  pnlUsd: number | null
  exitPrice: number | null
  proceedsUsd: number | null
  createdAt: string
  closedAt: string | null
}

/** The user's live Polymarket account (their own Builder key; a Deposit Wallet their Privy wallet owns). */
export type PolymarketAccount =
  | { connected: false }
  | {
      connected: true
      keyHint: string
      /** The Privy wallet that owns and signs for the Deposit Wallet. */
      signer: string
      depositWallet: string | null
      /** Where USDC sent on Base, Arbitrum, Polygon or Optimism arrives as pUSD. */
      bridgeAddress: string | null
      /** Set up to trade (approvals done). */
      ready: boolean
      /** pUSD in the Deposit Wallet; null when Polymarket couldn't be reached. */
      balanceUsd: number | null
      link: string | null
    }

/** The user's live Limitless account: a profile makbots made for their Privy wallet, which holds the USDC on Base. */
export type LimitlessAccount =
  | {
      connected: false
      /** Live bets on Limitless are switched on for makbots (its partner access). */
      available: boolean
    }
  | {
      connected: true
      available: boolean
      profileId: number
      /** The Privy wallet that owns it, signs every bet and holds the USDC and shares. */
      account: string
      /** USDC on Base in the wallet; null when it couldn't be read. */
      balanceUsd: number | null
      link: string
    }

/** An agent's betting rules on a prediction market: checked in code before every live bet. */
export interface PredictionRules {
  maxBetUsd: number
  maxDailyUsd: number
  maxOpenUsd: number
  autonomy: "autopilot" | "ask"
  paused: boolean
}

export interface AgentPredictionRules {
  agentId: string
  /** Has the "trade" permission: may bet real money within its rules. */
  canBet: boolean
  rules: PredictionRules | null
}

/** A trading session's role for an agent in it. */
export type SessionRole = "scout" | "analyst" | "risk" | "trader"

/** A trading session's limits, held by code. */
/** A trading session's setup to start from: one of makbots' templates, or the user's own (saved from a session). */
export interface TradingStrategy {
  /** The template's key, or the user's own one's id. */
  id: string
  own: boolean
  name: string
  summary: string
  /** What kind it is: "Momentum", "Pairs"… ("Yours" for the user's own). */
  style: string
  budgetUsd: number
  minutes: number
  rules: SessionRules
  /** What each role does; a role left out keeps its own words. */
  briefs: Partial<Record<SessionRole, string>>
}

export interface SessionRules {
  markets: string[]
  maxLeverage: number
  /** The most a trade may lose, as a percent of its margin: its stop. */
  stopLossPercent: number
  maxOpenPositions: number
  /** The most margin one trade may use, as a percent of the budget. */
  maxTradePercent: number
  /** The session ends once it has lost this percent of the budget. */
  maxDrawdownPercent: number
  /** 0 (careful) to 100 (aggressive): what the code lets through. Unset: no risk checks. */
  riskLevel?: number
}

/** Where a session's money stands. */
export interface SessionBook {
  budgetUsd: number
  cashUsd: number
  equityUsd: number
  realisedPnlUsd: number
  unrealisedPnlUsd: number
  totalPnlUsd: number
  feesUsd: number
  marginUsedUsd: number
  availableUsd: number
  open: number
  closed: number
  wins: number
  losses: number
  volumeUsd: number
}

export interface SessionTrade {
  id: string
  market: string
  side: "long" | "short"
  status: "open" | "closed"
  size: number
  leverage: number
  marginUsd: number
  entryPrice: number
  exitPrice: number | null
  /** The price now (open) or its exit (closed). */
  price: number | null
  stopLoss: number
  takeProfit: number | null
  /** Its result: so far while open (null when the price isn't known), after fees once closed. */
  pnlUsd: number | null
  feesUsd: number
  /** "agent", "stop_loss", "take_profit", "session_end", or on Hyperliquid "liquidation" or "user". */
  closedBy: string | null
  reason: string | null
  /** The agent that opened it. */
  agent: { id: string; name: string } | null
  openedAt: string
  closedAt: string | null
}

/** A group chat's agents trading perps on their own from a budget, on paper or live. */
export interface TradingSession {
  id: string
  mode: "paper" | "live"
  /** funding: live, waiting for its USDC to reach Hyperliquid before it trades. */
  status: "funding" | "running" | "paused" | "ending" | "ended"
  endReason: "time" | "drawdown" | "stopped" | "failed" | "unfunded" | null
  /** While it's funding: the USDC asked for on Base, and how far it's got; null otherwise. */
  /** When the user paused it (status "paused"), else null. */
  pausedAt: string | null
  funding: SessionFunding | null
  budgetUsd: number
  rules: SessionRules
  /** How long it may go quiet before the team checks in anyway (makbots sets it from its length). */
  roundMinutes: number
  /** How often the team has been woken: check-ins, stops, watches, reviews. */
  rounds: number
  startedAt: string
  endsAt: string
  endedAt: string | null
  /** null once it has ended. */
  nextRoundAt: string | null
  /** The crew: each one's role, and what it's there to do (the user's words, or the role's own). */
  members: { id: string; name: string; role: SessionRole; brief: string }[]
  /** Trades the traders proposed, newest first: waiting, or how risk decided. */
  proposals: SessionProposal[]
  /** Prices the analysts are watching, or that went off. */
  watches: SessionWatch[]
  book: SessionBook
  trades: SessionTrade[]
  equity: { at: string; equityUsd: number }[]
}

/**
 * A live session waiting for its money: USDC sent to the wallet on Base,
 * which the trader moves to Hyperliquid itself; trading starts once it's credited.
 */
export interface SessionFunding {
  /** waiting: for the USDC; depositing / crediting: on its way to Hyperliquid. */
  stage: "waiting" | "depositing" | "crediting" | "done"
  /** The wallet to send to (also the Hyperliquid account). */
  address: string
  network: string
  amountUsd: number
  /** When it stops waiting for the USDC. */
  waitsUntil: string
  /** The deposit's transaction, once sent. */
  link: string | null
  /** Why the last deposit failed, if it did (it's tried again). */
  error: string | null
}

/** A group chat's session in its list: when, how it ended, and its result. */
export interface TradingSessionSummary {
  id: string
  mode: "paper" | "live"
  status: "funding" | "running" | "paused" | "ending" | "ended"
  budgetUsd: number
  startedAt: string
  endedAt: string | null
  endReason: TradingSession["endReason"]
  /** Its book at the end (null while it runs). */
  result: SessionBook | null
}

/** A trade a session's trader asked for, reviewed by its risk manager. */
export interface SessionProposal {
  id: string
  market: string
  side: "long" | "short"
  status: "pending" | "approved" | "rejected" | "expired" | "failed"
  marginUsd: number
  leverage: number
  stopLoss: number | null
  takeProfit: number | null
  reason: string
  /** The trader's name. */
  by: string | null
  /** The risk manager's name, once decided. */
  reviewer: string | null
  reviewNote: string | null
  createdAt: string
  decidedAt: string | null
}

/** A price an analyst asked the session to watch: the traders are woken when it's reached. */
export interface SessionWatch {
  id: string
  market: string
  trigger: "above" | "below"
  price: number
  side: "long" | "short"
  note: string
  status: "watching" | "triggered"
  /** The analyst's name. */
  by: string | null
  triggeredAt: string | null
}

/** An ended session's receipt (GET …/trading-sessions/:id/receipt), for the slip its owner downloads. */
export interface Receipt {
  mode: "paper" | "live"
  venue: string
  endReason: "time" | "drawdown" | "stopped" | null
  startedAt: string
  endedAt: string
  budgetUsd: number
  netUsd: number
  equityUsd: number
  feesUsd: number
  volumeUsd: number
  trades: number
  wins: number
  losses: number
  wonUsd: number
  lostUsd: number
  best: ReceiptTrade | null
  worst: ReceiptTrade | null
  /** Each closed trade, in the order opened (the first 30). */
  items: ReceiptTrade[]
  byMarket: { market: string; trades: number; netUsd: number }[]
  reviews: { approved: number; rejected: number }
  watchesHit: number
  rounds: number
  crew: { name: string; role: SessionRole; avatar: string | null }[]
  equity: { at: string; equityUsd: number }[]
}

/** A closed trade on a receipt. */
export interface ReceiptTrade {
  market: string
  side: "long" | "short"
  leverage: number
  marginUsd: number
  pnlUsd: number
  by: string | null
}
