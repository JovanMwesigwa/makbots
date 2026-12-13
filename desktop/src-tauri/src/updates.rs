//! App updates: checks Makbots' GitHub releases (`plugins.updater` in
//! tauri.conf.json) at launch and every few hours, and on "Check for
//! Updates…". A new version shows a banner in the window (update-banner.js);
//! "Update and restart" downloads it, checks its signature, installs it and
//! restarts the app.
//!
//! The banner's buttons are makbots-desktop:// links caught in `navigate`, so
//! the page needs no native access. The worst a page can do with them is
//! install the signed update that's already waiting.

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_updater::{Update, UpdaterExt as _};

use crate::MAIN;

pub const SCHEME: &str = "makbots-desktop";
pub const BANNER_JS: &str = include_str!("update-banner.js");

const FIRST_CHECK: Duration = Duration::from_secs(10);
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Default)]
pub struct Updates {
    /// The newer version found, ready to install.
    pending: Mutex<Option<Update>>,
    /// A version the user put off with "Later": not announced again on its
    /// own (only when they check by hand).
    later: Mutex<Option<String>>,
    /// What the banner shows, so it comes back after the page reloads.
    banner: Mutex<Option<Value>>,
    busy: AtomicBool,
}

/// Checks at launch and then every few hours, quietly unless there's news.
pub fn watch(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_CHECK);
        loop {
            tauri::async_runtime::block_on(check(&app, false));
            std::thread::sleep(EVERY);
        }
    });
}

pub fn check_now(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { check(&app, true).await });
}

/// Handles the banner's makbots-desktop:// links; false stops the page from
/// navigating to them.
pub fn navigate(app: &AppHandle, url: &Url) -> bool {
    if url.scheme() != SCHEME {
        return true;
    }
    let app = app.clone();
    match url.host_str() {
        Some("update") => {
            tauri::async_runtime::spawn(async move { install(&app).await });
        }
        Some("check") => check_now(&app),
        Some("later") => {
            let updates = app.state::<Updates>();
            let version = updates.pending.lock().unwrap().as_ref().map(|u| u.version.clone());
            *updates.later.lock().unwrap() = version;
            show(&app, None);
        }
        Some("dismiss") => show(&app, None),
        _ => {}
    }
    false
}

/// Puts the banner back after a page load (navigation, reload, sign-in).
pub fn restore(app: &AppHandle) {
    let state = app.state::<Updates>().banner.lock().unwrap().clone();
    if state.is_some() {
        paint(app, state.as_ref());
    }
}

async fn check(app: &AppHandle, by_hand: bool) {
    let updates = app.state::<Updates>();
    if updates.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    if by_hand {
        show(app, Some(json!({ "kind": "checking" })));
    }
    let found = match app.updater() {
        Ok(updater) => updater.check().await,
        Err(error) => Err(error),
    };
    match found {
        Ok(Some(update)) => {
            let version = update.version.clone();
            *updates.pending.lock().unwrap() = Some(update);
            let put_off = updates.later.lock().unwrap().as_deref() == Some(version.as_str());
            if by_hand || !put_off {
                show(app, Some(json!({ "kind": "available", "version": version })));
            }
        }
        Ok(None) => {
            if by_hand {
                let version = app.package_info().version.to_string();
                // Shown once; the banner hides it after a few seconds.
                paint(app, Some(&json!({ "kind": "latest", "version": version })));
                *updates.banner.lock().unwrap() = None;
            }
        }
        Err(error) => {
            eprintln!("Couldn't check for updates: {error}");
            if by_hand {
                show(app, Some(json!({ "kind": "error", "message": "couldn't reach the update server" })));
            }
        }
    }
    updates.busy.store(false, Ordering::SeqCst);
}

async fn install(app: &AppHandle) {
    let updates = app.state::<Updates>();
    let Some(update) = updates.pending.lock().unwrap().clone() else { return };
    if updates.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let version = update.version.clone();
    show(app, Some(json!({ "kind": "downloading", "version": version, "percent": 0 })));

    let mut received = 0usize;
    let mut shown = 0u64;
    let result = update
        .download_and_install(
            |chunk, total| {
                received += chunk;
                if let Some(total) = total.filter(|t| *t > 0) {
                    let percent = (received as u64 * 100 / total).min(100);
                    if percent != shown {
                        shown = percent;
                        show(app, Some(json!({ "kind": "downloading", "version": version, "percent": percent })));
                    }
                }
            },
            || show(app, Some(json!({ "kind": "installing", "version": version }))),
        )
        .await;

    match result {
        Ok(()) => app.restart(),
        Err(error) => {
            eprintln!("Couldn't install the update: {error}");
            updates.busy.store(false, Ordering::SeqCst);
            show(app, Some(json!({ "kind": "error", "message": "the download didn't finish" })));
        }
    }
}

/// Shows (or hides, with None) the banner and remembers it for page loads.
fn show(app: &AppHandle, state: Option<Value>) {
    paint(app, state.as_ref());
    *app.state::<Updates>().banner.lock().unwrap() = state;
}

fn paint(app: &AppHandle, state: Option<&Value>) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let arg = state.map_or_else(|| "null".to_string(), Value::to_string);
        let _ = window.eval(format!("window.__makbotsUpdate && window.__makbotsUpdate({arg})"));
    }
}
