"use client"

import * as React from "react"

import { TEAM_VIDEO, TutorialVideo } from "@/components/apps/tutorial-video"

const PREFIX = "makbots:team-video:"

/** Whether this device has played the walkthrough on its own for this group chat. */
function played(teamChatId: string) {
  try {
    return localStorage.getItem(PREFIX + teamChatId) === "1"
  } catch {
    return false
  }
}

function remember(teamChatId: string) {
  try {
    localStorage.setItem(PREFIX + teamChatId, "1")
  } catch {
    // Storage off (private mode): it opens on its own again next time.
  }
}

/**
 * Under a new group chat's greeting, for someone who has never run a
 * session in it: a walkthrough of the group chat. It plays large the first
 * time they arrive (once on this device, reloads included); after that it
 * stays a small box to play from. Shown only on the client, once the
 * sessions are known (see TeamChat), so the first look can read storage.
 */
export function TeamIntroVideo({ teamChatId }: { teamChatId: string }) {
  const [autoOpen] = React.useState(() => !played(teamChatId))
  return (
    <div className="mt-6 flex justify-center">
      <TutorialVideo
        id={TEAM_VIDEO}
        title="How the group chat works"
        caption="Watch how it works"
        autoOpen={autoOpen}
        onAutoOpen={() => remember(teamChatId)}
      />
    </div>
  )
}
