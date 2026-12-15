//! Links that leave makbots open in the default browser. The page script
//! (`external-links.js`) turns such a click into
//! makbots-desktop://external?url=…, caught here. `on_new_window` stays as
//! a fallback for anything the script doesn't see.

use tauri::{AppHandle, Url};
use tauri_plugin_opener::OpenerExt as _;

pub const LINKS_JS: &str = include_str!("external-links.js");

/// Opens makbots-desktop://external?url=… in the browser. False stops the
/// window from loading it.
pub fn navigate(app: &AppHandle, url: &Url) -> bool {
    if url.scheme() != crate::updates::SCHEME || url.host_str() != Some("external") {
        return true;
    }
    let target = url
        .query_pairs()
        .find(|(key, _)| key == "url")
        .and_then(|(_, value)| Url::parse(&value).ok());
    match target {
        // Web pages and email only: never files or other apps' schemes.
        Some(target) if matches!(target.scheme(), "http" | "https" | "mailto") => {
            if let Err(error) = app.opener().open_url(target.as_str(), None::<&str>) {
                eprintln!("Couldn't open {target}: {error}");
            }
        }
        _ => eprintln!("Not opening {url}"),
    }
    false
}
