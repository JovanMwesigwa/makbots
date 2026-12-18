"use client"

import * as React from "react"

/** Readable by the page: set beside the desktop app's own cookie (proxy.ts, /api/desktop/start). */
export const DESKTOP_UI_COOKIE = "makbots_desktop_ui"

const OUT = ["http:", "https:", "mailto:"]

/** The address to open in the browser, if this one shouldn't open in the app's window. */
function outside(href: string, newTab: boolean): string | undefined {
  let url: URL
  try {
    url = new URL(href, location.href)
  } catch {
    return undefined
  }
  if (!OUT.includes(url.protocol)) return undefined
  if (url.protocol === "mailto:" || url.origin !== location.origin || newTab) return url.href
  return undefined
}

/**
 * Hands it to the desktop app, which opens it in the default browser: a
 * navigation to makbots-desktop://external, which the app catches and
 * cancels (as it does /api/desktop/browser when connecting an app). A
 * navigation, not a click on a link made for it: the web view doesn't
 * reliably follow those, and the link then did nothing.
 */
function openInBrowser(href: string) {
  window.location.assign(`makbots-desktop://external?url=${encodeURIComponent(href)}`)
}

/**
 * In the desktop app's window, links that leave makbots (another site, a
 * new tab, email) open in the default browser instead of doing nothing.
 * The app's own script meant to do this, but its hand-off didn't always
 * reach the app; this one runs first and does it in a way that does.
 * Renders nothing, and does nothing in a browser.
 */
export function DesktopLinks() {
  React.useEffect(() => {
    if (!document.cookie.split("; ").includes(`${DESKTOP_UI_COOKIE}=1`)) return

    // On document, bubbling: after the page's own handlers (a link it
    // handles itself, and prevents, is left alone), before the app's script
    // (on window), which then leaves it be.
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || (event.button !== 0 && event.button !== 1)) return
      const link = event
        .composedPath()
        .find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && node.hasAttribute("href"))
      if (!link || link.hasAttribute("download")) return
      const newTab =
        (!!link.target && link.target !== "_self") || event.button === 1 || event.metaKey || event.ctrlKey || event.shiftKey
      const href = outside(link.href, newTab)
      if (!href) return
      event.preventDefault()
      openInBrowser(href)
    }
    document.addEventListener("click", onClick)
    document.addEventListener("auxclick", onClick)

    const previous = window.open
    window.open = function (url?: string | URL, target?: string, features?: string) {
      const href = url === undefined || url === "" ? undefined : outside(String(url), true)
      if (!href) return previous.call(window, url, target, features)
      openInBrowser(href)
      return null
    }
    return () => {
      document.removeEventListener("click", onClick)
      document.removeEventListener("auxclick", onClick)
      window.open = previous
    }
  }, [])
  return null
}
