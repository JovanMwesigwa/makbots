/** A group chat, as split view and the panels name it: "team:<its id>" (the rest are agents' ids). */
const TEAM = "team:"

export const teamKey = (teamChatId: string) => `${TEAM}${teamChatId}`

/** The group chat's id in a chat's key, or null when it's an agent's. */
export const teamIdOf = (chat: string | null | undefined) => (chat?.startsWith(TEAM) ? chat.slice(TEAM.length) : null)
