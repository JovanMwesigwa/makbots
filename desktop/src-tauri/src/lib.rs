//! Makbots for the desktop: a native window around the makbots web app.
//!
//! The window loads the live site (`build.frontendDist`; in `pnpm dev`,
//! `build.devUrl`: the local web app on port 3001), so it looks and works
//! exactly like the web app and updates with every web deploy. Agents keep
//! running on makbots' servers; closing the window only hides it.
//!
//! The site gets no access to native commands: no capability grants it any.
//! Keep it that way when local tools arrive (agents writing code on this
//! machine): those must take their orders from makbots' backend over a paired,
//! authenticated channel and ask the user here, never from the remote page.

mod browser;
mod downloads;
mod external;
mod signin;
mod updates;

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse,
    window::Color,
    AppHandle, Manager, RunEvent, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};
use tauri_plugin_deep_link::DeepLinkExt as _;
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt as _;

const MAIN: &str = "main";
const CHECK_UPDATES: &str = "check-updates";

/// The top of the web app's sky gradient (`--g-sky`), so the see-through
/// macOS title bar blends into the page.
const SKY_LIGHT: Color = Color(0xe4, 0xee, 0xfc, 0xff);
const SKY_DARK: Color = Color(0x0f, 0x11, 0x14, 0xff);

fn sky(theme: Theme) -> Color {
    match theme {
        Theme::Dark => SKY_DARK,
        _ => SKY_LIGHT,
    }
}

/// Ctrl+Option+M on macOS, Ctrl+Alt+M elsewhere: shows or hides makbots.
fn toggle_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyM)
}

pub fn run() {
    tauri::Builder::default()
        // A second launch focuses the running app instead.
        // (With its deep-link feature, a makbots-desktop:// link reaches the
        // running app too.)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
        .plugin(tauri_plugin_deep_link::init())
        .manage(signin::BrowserSignIn::default())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed && *shortcut == toggle_shortcut() {
                        toggle(app);
                    }
                })
                .build(),
        )
        .menu(app_menu)
        // Every menu's events, the tray's included.
        .on_menu_event(|app, event| {
            if event.id().as_ref() == CHECK_UPDATES {
                show(app);
                updates::check_now(app);
            }
        })
        .setup(|app| {
            main_window(app.handle())?;
            tray(app.handle())?;
            updates::watch(app.handle());
            // makbots-desktop:// links from the browser (signing in, connecting an app).
            let links = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    signin::open_url(&links, &url);
                    browser::open_url(&links, &url);
                }
            });
            // macOS registers the scheme from the bundle; elsewhere, at run time.
            #[cfg(any(windows, target_os = "linux"))]
            if let Err(error) = app.deep_link().register_all() {
                eprintln!("Couldn't register makbots-desktop:// links: {error}");
            }
            // Another app may own the shortcut already: makbots still works.
            use tauri_plugin_global_shortcut::GlobalShortcutExt as _;
            if let Err(error) = app.global_shortcut().register(toggle_shortcut()) {
                eprintln!("Couldn't register the shortcut: {error}");
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("couldn't start makbots")
        .run(|app, event| {
            // macOS: clicking the Dock icon brings the window back.
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = event {
                show(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

/// The standard menu (Edit's copy and paste included), plus "Check for
/// Updates…" in the app menu on macOS.
fn app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    #[cfg(target_os = "macos")]
    if let Some(app_menu) = menu.items()?.first().and_then(|item| item.as_submenu().cloned()) {
        let check = MenuItem::with_id(app, CHECK_UPDATES, "Check for Updates…", true, None::<&str>)?;
        app_menu.insert(&check, 1)?;
    }
    Ok(menu)
}

fn main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let opener = app.clone();
    let navigator = app.clone();
    let loaded = app.clone();
    let downloader = app.clone();
    // /api/desktop/start marks the window as the app's (sign in then
    // continues in the browser), then goes on to makbots.
    let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("/api/desktop/start".into()))
        .title("Makbots")
        .initialization_script(updates::BANNER_JS)
        .initialization_script(external::LINKS_JS)
        // Signing in, connecting apps and links that leave makbots continue
        // in the browser; the update banner's buttons are makbots-desktop://
        // links.
        .on_navigation(move |url| {
            signin::navigate(&navigator, url)
                && browser::navigate(&navigator, url)
                && external::navigate(&navigator, url)
                && updates::navigate(&navigator, url)
        })
        // Downloads (a session's receipt) are saved to Downloads and shown.
        .on_download(downloads::handler(downloader))
        .on_page_load(move |_window, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                updates::restore(&loaded);
            }
        })
        .inner_size(1280.0, 820.0)
        .min_inner_size(900.0, 600.0)
        .center()
        // Links meant for a new tab (docs, dashboards, explorers) open in
        // the default browser.
        .on_new_window(move |url, _features| {
            if let Err(error) = opener.opener().open_url(url.as_str(), None::<&str>) {
                eprintln!("Couldn't open {url}: {error}");
            }
            NewWindowResponse::Deny
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Transparent)
        .hidden_title(true);
    let window = builder.build()?;
    let _ = window.set_background_color(Some(sky(window.theme().unwrap_or(Theme::Light))));

    let handle = window.clone();
    window.on_window_event(move |event| match event {
        // Closing hides makbots; the tray, the Dock or the shortcut bring it
        // back, and Quit ends it.
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = handle.hide();
        }
        WindowEvent::ThemeChanged(theme) => {
            let _ = handle.set_background_color(Some(sky(*theme)));
        }
        _ => {}
    });
    Ok(window)
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Makbots", true, None::<&str>)?;
    let check = MenuItem::with_id(app, CHECK_UPDATES, "Check for updates…", true, None::<&str>)?;
    let login = CheckMenuItem::with_id(
        app,
        "login",
        "Open at login",
        true,
        app.autolaunch().is_enabled().unwrap_or(false),
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit Makbots", true, Some("CmdOrCtrl+Q"))?;
    let menu = Menu::with_items(
        app,
        &[&open, &check, &login, &PredefinedMenuItem::separator(app)?, &quit],
    )?;

    let login_item = login.clone();
    TrayIconBuilder::with_id("makbots")
        .icon(app.default_window_icon().cloned().expect("the app has an icon"))
        .tooltip("Makbots")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => show(app),
            "login" => {
                let autostart = app.autolaunch();
                let on = autostart.is_enabled().unwrap_or(false);
                let result = if on { autostart.disable() } else { autostart.enable() };
                if let Err(error) = result {
                    eprintln!("Couldn't change Open at login: {error}");
                }
                let _ = login_item.set_checked(autostart.is_enabled().unwrap_or(false));
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle(app: &AppHandle) {
    match app.get_webview_window(MAIN) {
        Some(window) if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) => {
            let _ = window.hide();
        }
        _ => show(app),
    }
}
