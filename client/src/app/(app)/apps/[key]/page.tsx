import type { Metadata } from "next"

import { AppDetail } from "@/components/apps/app-detail"
import { APPS } from "@/components/apps/apps-catalog"

export async function generateMetadata({ params }: PageProps<"/apps/[key]">): Promise<Metadata> {
  const { key } = await params
  const app = APPS.find((a) => a.key === key)
  return { title: `${app?.name ?? "App"} · Apps · Makbots` }
}

export default async function Page({ params }: PageProps<"/apps/[key]">) {
  const { key } = await params
  return <AppDetail key={key} appKey={key} />
}
