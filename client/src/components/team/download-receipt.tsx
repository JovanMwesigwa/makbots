"use client"

import * as React from "react"
import { DownloadIcon } from "lucide-react"

import { useWorkspace } from "@/components/agents/use-workspace"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import type { TradingSession } from "@/lib/api/types"

/**
 * Under an ended session's receipt: saves it as a till slip image, at once.
 * Private: it's made for the signed-in owner, and no link is made public.
 */
export function DownloadReceipt({ session }: { session: TradingSession }) {
  const { organisation } = useWorkspace()
  const [saving, setSaving] = React.useState(false)

  const download = async () => {
    setSaving(true)
    try {
      const response = await fetch(`/api/receipts/${session.id}?organisationId=${organisation.id}`, {
        cache: "no-store",
      })
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) throw new Error()
      const href = URL.createObjectURL(await response.blob())
      const link = document.createElement("a")
      link.href = href
      link.download = `makbots-receipt-${session.id.slice(0, 8)}.png`
      link.click()
      setTimeout(() => URL.revokeObjectURL(href), 1000)
    } catch {
      toast.add({ title: "Couldn't download the receipt", description: "Try again in a moment.", type: "error" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Button variant="outline" className="w-full" disabled={saving} onClick={() => void download()}>
      {saving ? <Spinner data-icon="inline-start" /> : <DownloadIcon data-icon="inline-start" />}
      Download receipt
    </Button>
  )
}
