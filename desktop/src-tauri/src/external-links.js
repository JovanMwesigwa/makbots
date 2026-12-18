// The desktop app's external links, added to every page the window loads.
// A link that leaves makbots (another site, or a new tab: Privy's dashboard,
// BotFather, an explorer, a link in a chat) opens in the default browser,
// not in this window. It goes out through a makbots-desktop://external link
// that the native side catches, like the update banner's buttons, so the
// page itself gets no native access.
(() => {
  if (window.__makbotsExternalLinks) return
  window.__makbotsExternalLinks = true

  const OUT = ["http:", "https:", "mailto:"]

  /** The address to open in the browser, if this one shouldn't open here. */
  function outside(href, newTab) {
    let url
    try {
      url = new URL(href, location.href)
    } catch {
      return undefined
    }
    if (!OUT.includes(url.protocol)) return undefined
    if (url.protocol === "mailto:" || url.origin !== location.origin || newTab) return url.href
    return undefined
  }

  // A navigation, which the native side catches and cancels (as it does
  // /api/desktop/browser): not a click on a link made for it, which the web
  // view doesn't reliably follow (the link then did nothing).
  function openInBrowser(href) {
    window.location.assign("makbots-desktop://external?url=" + encodeURIComponent(href))
  }

  // On window, bubbling: after the page's own handlers, so a link the page
  // handles itself (and prevents) is left alone.
  function onClick(event) {
    if (event.defaultPrevented || (event.button !== 0 && event.button !== 1)) return
    const link = event
      .composedPath()
      .find((node) => node instanceof Element && node.localName === "a" && node.hasAttribute("href"))
    if (!link || link.hasAttribute("download")) return
    const newTab =
      (link.target && link.target !== "_self") || event.button === 1 || event.metaKey || event.ctrlKey || event.shiftKey
    const href = outside(link.href, newTab)
    if (!href) return
    event.preventDefault()
    openInBrowser(href)
  }
  window.addEventListener("click", onClick)
  window.addEventListener("auxclick", onClick)

  const open = window.open
  window.open = function (href, target, features) {
    const out = href === undefined || href === "" ? undefined : outside(String(href), true)
    if (!out) return open.call(window, href, target, features)
    openInBrowser(out)
    return null
  }
})()
