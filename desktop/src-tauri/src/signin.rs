//! Signing in through the browser, like most desktop apps: the browser has
//! the user's saved passwords, password manager and Google account (and
//! Google refuses sign-in inside an app's own web view).
//!
//! 1. In this window, sign in and sign up are one "Continue in browser"
//!    button, a link to /api/desktop/continue?mode=signin|signup. It's caught
//!    here and the default browser opens /desktop-signin?challenge=…&mode=…
//!    instead: the challenge is the SHA-256 of a fresh secret that stays in
//!    this app.
//! 2. The user signs in or creates an account there, any way the site offers
//!    (or is signed in already), and clicks "Open Makbots": makbots answers a
//!    one-time code and the browser opens makbots-desktop://signin?code=….
//! 3. That link lands here (`open_url`): the window loads
//!    /api/auth/desktop?code&verifier, which signs it in.
//!
//! The code alone is useless (it needs the secret), and the secret never
//! leaves this app except to redeem it, once. A link someone else sends
//! can't sign this app in: there's no secret waiting for it.

use std::sync::Mutex;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_opener::OpenerExt as _;

use crate::MAIN;

const CONTINUE_PATH: &str = "/api/desktop/continue";

/// The secret of the sign-in in progress, and the site it started on.
#[derive(Default)]
pub struct BrowserSignIn(Mutex<Option<(String, Url)>>);

/// Catches the window's "Continue in browser" link and opens the browser
/// instead. False stops the window from loading it.
pub fn navigate(app: &AppHandle, url: &Url) -> bool {
    if url.path() != CONTINUE_PATH || !same_site(app, url) {
        return true;
    }
    let mut secret = [0u8; 32];
    if getrandom::fill(&mut secret).is_err() {
        return true;
    }
    let secret = URL_SAFE_NO_PAD.encode(secret);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(secret.as_bytes()));

    let signup = url.query_pairs().any(|(k, v)| k == "mode" && v == "signup");
    let mut site = url.clone();
    site.set_path("/");
    site.set_query(None);
    let Ok(mut start) = site.join("/desktop-signin") else { return false };
    start
        .query_pairs_mut()
        .append_pair("challenge", &challenge)
        .append_pair("mode", if signup { "signup" } else { "signin" });
    *app.state::<BrowserSignIn>().0.lock().unwrap() = Some((secret, site));

    if let Err(error) = app.opener().open_url(start.as_str(), None::<&str>) {
        eprintln!("Couldn't open the browser: {error}");
        return false;
    }
    // The page says to finish in the browser (an event: it has no native access).
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.eval("window.dispatchEvent(new Event('makbots:continue-in-browser'))");
    }
    false
}

/// makbots-desktop://signin?code=… from the browser: finish the sign-in in
/// the window, if this app started one.
pub fn open_url(app: &AppHandle, url: &Url) {
    if url.scheme() != crate::updates::SCHEME || url.host_str() != Some("signin") {
        return;
    }
    let Some(code) = url.query_pairs().find(|(k, _)| k == "code").map(|(_, v)| v.into_owned()) else {
        return;
    };
    let Some((secret, site)) = app.state::<BrowserSignIn>().0.lock().unwrap().take() else {
        return;
    };
    let Ok(mut finish) = site.join("/api/auth/desktop") else { return };
    finish.query_pairs_mut().append_pair("code", &code).append_pair("verifier", &secret);
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.navigate(finish);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Only the site the window is showing (the live site, or localhost in dev).
fn same_site(app: &AppHandle, url: &Url) -> bool {
    app.get_webview_window(MAIN)
        .and_then(|window| window.url().ok())
        .is_some_and(|current| current.origin() == url.origin())
}
