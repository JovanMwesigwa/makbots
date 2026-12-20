//! Files the page downloads (a session's receipt…). The web view drops a
//! download unless the app takes it, so this does: it's saved to Downloads
//! under the name the page gave it (never over another file: "name (1).png"),
//! then shown in Finder.

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use tauri::{webview::DownloadEvent, AppHandle, Runtime, Webview};
use tauri_plugin_opener::OpenerExt as _;

/// The download handler for a window: allows each download where the web
/// view chose (Downloads), and reveals the file once it's saved.
pub fn handler<R: Runtime>(
    app: AppHandle<R>,
) -> impl Fn(Webview<R>, DownloadEvent<'_>) -> bool + Send + Sync + 'static {
    // Where each download went, by its URL: on macOS the finish doesn't say.
    let saving: Arc<Mutex<HashMap<String, PathBuf>>> = Arc::default();
    move |_webview, event| {
        match event {
            DownloadEvent::Requested { url, destination } => {
                if let Ok(mut saving) = saving.lock() {
                    saving.insert(url.to_string(), destination.clone());
                }
            }
            DownloadEvent::Finished { url, path, success } => {
                let saved = saving.lock().ok().and_then(|mut saving| saving.remove(url.as_str()));
                match path.or(saved) {
                    Some(file) if success => {
                        if let Err(error) = app.opener().reveal_item_in_dir(&file) {
                            eprintln!("Couldn't show {}: {error}", file.display());
                        }
                    }
                    _ => eprintln!("The download from {url} didn't finish"),
                }
            }
            _ => {}
        }
        true
    }
}
