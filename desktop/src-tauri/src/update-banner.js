// The desktop app's update banner, added to every page the window loads.
// The native side calls window.__makbotsUpdate(state) to show or change it.
// Buttons answer through makbots-desktop:// links that the native side
// catches, so the page itself gets no native access. It lives in a shadow
// root on <html>, out of React's way; the page's --g-* tokens style it, so it
// follows the app's theme.
(() => {
  if (window.__makbotsUpdate) return

  const CSS = `
    :host { all: initial; }
    .bar {
      position: fixed; z-index: 2147483647; top: 12px; left: 50%;
      transform: translateX(-50%);
      display: flex; align-items: center; gap: 10px;
      max-width: calc(100vw - 24px); padding: 6px 6px 6px 14px;
      border-radius: 12px;
      background: var(--g-glass-pop, #ffffffe6);
      -webkit-backdrop-filter: var(--g-blur, blur(28px) saturate(170%));
      backdrop-filter: var(--g-blur, blur(28px) saturate(170%));
      box-shadow: var(--g-sh-pop, 0 0 0 .5px #28468c1f, 0 24px 56px -12px #1e3c8c57);
      color: var(--g-text, #191e27);
      font: 470 13px/18px var(--font-inter, "Inter"), system-ui, -apple-system, sans-serif;
      letter-spacing: -0.003em;
      animation: rise .22s var(--g-ease-fade, ease-out);
    }
    .dot { width: 6px; height: 6px; border-radius: 999px; flex: none; background: var(--g-primary, #8639ac); }
    .bar.error .dot { background: var(--g-danger, #d33a3c); }
    .text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .text b { font-weight: 550; }
    .meta { color: var(--g-text-3, #535963); font-variant-numeric: tabular-nums; }
    .actions { display: flex; gap: 4px; flex: none; }
    .actions:empty { display: none; }
    a {
      display: inline-flex; align-items: center; height: 28px; padding: 0 10px;
      border-radius: 8px; text-decoration: none; cursor: default;
      font: 550 13px/18px inherit; font-family: inherit; letter-spacing: -0.003em;
      color: var(--g-text-2, #3f4550);
      transition: background .12s var(--g-ease-color, ease);
    }
    a:hover { background: var(--g-hover, #1e3c820d); }
    a.primary { background: var(--g-primary, #8639ac); color: var(--g-on-accent, #fff); }
    a.primary:hover { background: var(--g-primary-hover, var(--g-primary, #8639ac)); }
    a:active { transform: scale(.97); }
    a:focus-visible { outline: none; box-shadow: 0 0 0 1.5px var(--g-accent, #903bba), 0 0 0 4px var(--g-accent-soft, #903bba26); }
    .track { width: 120px; height: 4px; border-radius: 999px; background: var(--g-sunk, #14285a0d); overflow: hidden; flex: none; }
    .fill { height: 100%; border-radius: 999px; background: var(--g-primary, #8639ac); transition: width .2s ease; }
    @keyframes rise { from { opacity: 0; transform: translate(-50%, -4px); } }
    @media (prefers-reduced-motion: reduce) { .bar { animation: none; } a, .fill { transition: none; } }
  `

  let host = null
  let hideTimer = null

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const link = (action, label, primary) =>
    `<a href="makbots-desktop://${action}"${primary ? ' class="primary"' : ""}>${esc(label)}</a>`

  function render(state) {
    clearTimeout(hideTimer)
    if (!state) {
      host?.remove()
      host = null
      return
    }
    if (!host || !host.isConnected) {
      host = document.createElement("makbots-update")
      host.attachShadow({ mode: "open" })
      document.documentElement.appendChild(host)
    }
    const v = esc(state.version ?? "")
    let text = ""
    let actions = ""
    let extra = ""
    switch (state.kind) {
      case "available":
        text = `<b>Makbots ${v} is out.</b> <span class="meta">Restart to get it.</span>`
        actions = link("later", "Later") + link("update", "Update and restart", true)
        break
      case "downloading":
        text = `Downloading Makbots ${v}… <span class="meta">${state.percent ?? 0}%</span>`
        extra = `<div class="track"><div class="fill" style="width:${state.percent ?? 0}%"></div></div>`
        break
      case "installing":
        text = `Installing Makbots ${v}. It restarts in a moment.`
        break
      case "checking":
        text = "Checking for updates…"
        break
      case "latest":
        text = `You're on the latest version <span class="meta">(${v})</span>.`
        hideTimer = setTimeout(() => render(null), 4000)
        break
      case "error":
        text = `Couldn't update: ${esc(state.message ?? "something went wrong")}`
        actions = link("dismiss", "Dismiss") + link("check", "Try again", true)
        break
    }
    host.shadowRoot.innerHTML =
      `<style>${CSS}</style>` +
      `<div class="bar ${esc(state.kind)}" role="status" aria-live="polite">` +
      `<span class="dot"></span><span class="text">${text}</span>${extra}` +
      `<span class="actions">${actions}</span></div>`
  }

  Object.defineProperty(window, "__makbotsUpdate", { value: render })
})()
