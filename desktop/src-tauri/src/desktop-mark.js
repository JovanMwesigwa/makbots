// Marks every page the window loads as the desktop app's
// (html[data-desktop]), so the site sets itself like a native app: smaller
// type and tighter spacing (globals.css, "Desktop app density"). React
// rebuilds <html>'s attributes as it starts, so the mark is put back
// whenever it's dropped.
(() => {
  const mark = () => {
    const html = document.documentElement
    if (html && !html.hasAttribute("data-desktop")) html.setAttribute("data-desktop", "")
  }
  const watch = () => {
    const html = document.documentElement
    if (!html) return false
    mark()
    new MutationObserver(mark).observe(html, { attributes: true, attributeFilter: ["data-desktop"] })
    return true
  }
  // Windows may run this before <html> exists.
  if (!watch()) {
    const waiting = new MutationObserver(() => {
      if (watch()) waiting.disconnect()
    })
    waiting.observe(document, { childList: true })
  }
})()
