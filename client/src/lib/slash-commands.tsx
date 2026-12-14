/**
 * The chat's "/" shortcuts (the backend's conversations/slash-commands.ts
 * says what each means to the agent). Agent commands are sent as typed
 * ("/deposit base USDC"); app commands only open something here and are
 * never sent.
 */

import {
  ArrowLeftRightIcon,
  BookOpenIcon,
  BrainIcon,
  CalendarClockIcon,
  ChartCandlestickIcon,
  QrCodeIcon,
  ReceiptTextIcon,
  SendIcon,
  SquarePenIcon,
  WalletIcon,
} from "lucide-react"

import { ChainLogo } from "@/components/apps/crypto-logos"
import type { PromptCommand } from "@/components/kokonutui/ai-prompt"

const NETWORKS: [id: string, label: string][] = [
  ["base", "Base"],
  ["ethereum", "Ethereum"],
  ["solana", "Solana"],
  ["arbitrum", "Arbitrum"],
  ["optimism", "Optimism"],
  ["polygon", "Polygon"],
  ["celo", "Celo"],
]

const networkOptions: PromptCommand[] = NETWORKS.map(([id, label]) => ({
  id,
  label: id,
  description: label,
  icon: <ChainLogo family={id} className="size-4" />,
}))

/** What the app does itself for its shortcuts, in this chat's pane. */
export interface SlashActions {
  newChat: () => void
  showOrders: () => void
  showPlaybooks: () => void
  showMemory: () => void
}

export function slashCommands(actions: SlashActions): PromptCommand[] {
  return [
    {
      id: "deposit",
      label: "deposit",
      hint: "[network] [token]",
      description: "Show your wallet's address to add funds",
      example: "/deposit base USDC",
      icon: <QrCodeIcon />,
      options: networkOptions,
    },
    {
      id: "balance",
      label: "balance",
      hint: "[network]",
      description: "What's in your wallet",
      example: "/balance solana",
      icon: <WalletIcon />,
      options: networkOptions,
    },
    {
      id: "send",
      label: "send",
      hint: "<amount> <token> to <address> [network]",
      description: "Send tokens, after you approve",
      example: "/send 5 USDC to 0x1f…a9c2 base",
      icon: <SendIcon />,
    },
    {
      id: "swap",
      label: "swap",
      hint: "<amount> <token> to <token> [network]",
      description: "Swap at the best price found",
      example: "/swap 20 USDC to WETH base",
      icon: <ArrowLeftRightIcon />,
    },
    {
      id: "limit",
      label: "limit",
      hint: "<amount> <token> to <token> at <price> [network]",
      description: "A limit order that fills at your price or better",
      example: "/limit 100 USDC to WETH at 2500 base",
      icon: <ChartCandlestickIcon />,
    },
    {
      id: "schedule",
      label: "schedule",
      hint: "<what> <when>",
      description: "Put a job on a schedule",
      example: "/schedule check my balances every Monday at 9am",
      icon: <CalendarClockIcon />,
    },
    {
      id: "orders",
      label: "orders",
      description: "Show this agent's current orders",
      icon: <ReceiptTextIcon />,
      run: actions.showOrders,
    },
    {
      id: "playbooks",
      label: "playbooks",
      description: "Show this agent's playbooks",
      icon: <BookOpenIcon />,
      run: actions.showPlaybooks,
    },
    {
      id: "memory",
      label: "memory",
      description: "Show what this agent remembers",
      icon: <BrainIcon />,
      run: actions.showMemory,
    },
    {
      id: "new",
      label: "new",
      description: "Start a new chat",
      icon: <SquarePenIcon />,
      run: actions.newChat,
    },
  ]
}

const NAMES = slashCommands({ newChat() {}, showOrders() {}, showPlaybooks() {}, showMemory() {} }).map((c) => c.label)

/** How long the "/command" a sent message starts with is ("/balance" of "/balance base"); 0 if none. */
export function slashPrefixLength(text: string): number {
  const typed = /^\/(\S+)(?=\s|$)/.exec(text)?.[1].toLowerCase()
  return typed && NAMES.includes(typed) ? typed.length + 1 : 0
}
