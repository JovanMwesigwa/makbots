/**
 * The desktop app's downloads: each platform's file in the newest GitHub
 * release (../.github/workflows/desktop-release.yml builds them), served by
 * /api/download/:platform, which finds it by name.
 */
export const DOWNLOADS = [
  { key: "mac-arm", os: "mac", label: "macOS", detail: "Apple silicon", file: /_aarch64\.dmg$/ },
  { key: "mac-intel", os: "mac", label: "macOS", detail: "Intel", file: /_x64\.dmg$/ },
  { key: "windows", os: "windows", label: "Windows", detail: "10 and 11", file: /_x64-setup\.exe$/ },
  { key: "linux-deb", os: "linux", label: "Linux", detail: ".deb", file: /_amd64\.deb$/ },
  { key: "linux-appimage", os: "linux", label: "Linux", detail: "AppImage", file: /_amd64\.AppImage$/ },
] as const

export type DownloadKey = (typeof DOWNLOADS)[number]["key"]

/** Where the releases live. */
export const RELEASES_REPO = "JovanMwesigwa/makbots-releases"
