"use client"

import * as React from "react"

/**
 * Sends a message in the chat a card is in, as the user (a bet's "Ask the
 * agent"), with the agent's name and character for the button. None outside a chat.
 */
const ChatSender = React.createContext<{
  send: (text: string) => Promise<boolean>
  agentName: string
  agentAvatar: string | null
} | null>(null)

export const ChatSenderProvider = ChatSender.Provider

export function useChatSender() {
  return React.useContext(ChatSender)
}
