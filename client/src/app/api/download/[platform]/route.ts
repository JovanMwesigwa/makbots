import { NextResponse, type NextRequest } from "next/server"

import { DOWNLOADS, RELEASES_REPO } from "@/lib/downloads"

interface Release {
  assets: { name: string; browser_download_url: string }[]
}

/**
 * GET /api/download/:platform: the desktop app for that platform, from the
 * newest published release (asked of GitHub at most every 5 minutes). No
 * release with that file yet: back to the front page, which says so.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/download/[platform]">) {
  const { platform } = await params
  const download = DOWNLOADS.find((d) => d.key === platform)
  const unavailable = () => NextResponse.redirect(new URL("/?download=unavailable#download", request.url))
  if (!download) return unavailable()

  let release: Release
  try {
    const res = await fetch(`https://api.github.com/repos/${RELEASES_REPO}/releases/latest`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "makbots-download" },
      next: { revalidate: 300 },
    })
    if (!res.ok) return unavailable()
    release = (await res.json()) as Release
  } catch {
    return unavailable()
  }
  const asset = release.assets.find((a) => download.file.test(a.name))
  return asset ? NextResponse.redirect(asset.browser_download_url) : unavailable()
}
