//! Connecting an app (Gmail, Calendar, GitHub…) from the desktop app happens
//! in the browser, like signing in: Google and others refuse sign-in inside
//! an app's own web view, and the browser has the user's accounts.
//!
//! 1. In this window, a Connect button goes to /api/desktop/browser?to=…
//!    (makbots' server picks that address when the page is in the app). It's
//!    caught here and opened in the default browser instead, which goes on
//!    to the provider's sign-in page.
//! 2. When the provider is done, the browser opens
//!    makbots-desktop://open?path=… (the page that started, with
//!    ?connected or ?connect_error), and `open_url` shows it here.

use tauri::{AppHandle, Manager, Url};
use tauri_plugin_opener::OpenerExt as _;

use crate::MAIN;

const BROWSER_PATH: &str = "/api/desktop/browser";

/// Catches the window's way out to a provider and opens it in the browser.
/// False stops the window from loading it.
pub fn navigate(app: &AppHandle, url: &Url) -> bool {
    if url.path() != BROWSER_PATH || site(app).is_none_or(|site| site.origin() != url.origin()) {
        return true;
    }
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("Couldn't open the browser: {error}");
        return false;
    }
    // The page's button stops waiting (an event: it has no native access).
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.eval("window.dispatchEvent(new Event('makbots:continue-in-browser'))");
    }
    false
}

/// makbots-desktop://open?path=/… from the browser: show that page of the
/// site here. Only paths on the site the window shows.
pub fn open_url(app: &AppHandle, url: &Url) {
    if url.scheme() != crate::updates::SCHEME || url.host_str() != Some("open") {
        return;
    }
    let Some(path) = url.query_pairs().find(|(k, _)| k == "path").map(|(_, v)| v.into_owned()) else {
        return;
    };
    if !path.starts_with('/') || path.starts_with("//") || path.starts_with("/\\") {
        return;
    }
    let (Some(site), Some(window)) = (site(app), app.get_webview_window(MAIN)) else {
        return;
    };
    let Ok(page) = site.join(&path) else { return };
    if page.origin() != site.origin() {
        return;
    }
    let _ = window.navigate(page);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// The site the window is showing (the live site, or localhost in dev).
fn site(app: &AppHandle) -> Option<Url> {
    app.get_webview_window(MAIN).and_then(|window| window.url().ok())
}
