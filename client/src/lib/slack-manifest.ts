/**
 * The bot's permissions: reading channels it can see (joining public ones
 * as needed), posting, direct messages, people's names, and being
 * mentioned. The backend's Slack tools need these.
 */
const SCOPES = [
  "app_mentions:read",
  "channels:history",
  "channels:join",
  "channels:read",
  "chat:write",
  "groups:history",
  "groups:read",
  "im:history",
  "im:read",
  "im:write",
  "users:read",
]

/**
 * The setup file (Slack calls it a manifest) for the user's own Slack app,
 * named after the agent that answers: its bot, its permissions, the events
 * it gets (direct messages, @mentions) over Socket Mode, so nothing needs a
 * public address.
 */
export function slackManifest(agentName: string, role?: string): string {
  const name = agentName.slice(0, 35) || "Agent"
  return JSON.stringify(
    {
      display_information: {
        name,
        description: `${name}${role ? `, ${role.toLowerCase()}` : ""}, from Makbots`.slice(0, 140),
        background_color: "#1f2937",
      },
      features: {
        app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
        bot_user: { display_name: name.toLowerCase().replace(/[^a-z0-9._-]/g, "-").slice(0, 80), always_online: true },
      },
      oauth_config: { scopes: { bot: SCOPES } },
      settings: {
        event_subscriptions: { bot_events: ["app_mention", "message.im"] },
        interactivity: { is_enabled: false },
        org_deploy_enabled: false,
        socket_mode_enabled: true,
        token_rotation_enabled: false,
      },
    },
    null,
    2,
  )
}
