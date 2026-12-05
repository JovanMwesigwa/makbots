"use client"

import Link from "next/link"
import { PlusIcon } from "lucide-react"

import { useWorkspace } from "@/components/agents/use-workspace"
import { Button } from "@/components/ui/button"

/**
 * Opens the Hire an agent screen: the same button in the sidebar and on
 * Settings → Agents. Admins only: renders nothing for members.
 */
export function HireAgentButton({ className }: { className?: string }) {
  const { role } = useWorkspace()
  if (role !== "ADMIN") return null
  return (
    <Button className={className} nativeButton={false} render={<Link href="/settings/agents/new" />}>
      <PlusIcon data-icon="inline-start" />
      Hire an agent
    </Button>
  )
}
