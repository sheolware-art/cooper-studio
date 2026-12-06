#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod complete;
mod files;
mod git;
mod github;
mod secrets;
mod ai;
mod addons;
mod tools;
mod extensions;
mod vsix;
mod openvsx;
mod acp;
mod rest;
mod mcp;
mod testrun;
mod oauth;
mod remote;
mod update;
mod providers;
mod chats;
mod memory;
mod notify;
mod snapshot;
mod codesearch;
mod fetch;
mod ollama;
mod whisper;
mod tts;
mod inspect;
mod lsp;
mod pty;
mod watchdog;
mod history;
mod window;
mod web;
mod report;
mod compare;
mod ports;
mod termfix;
mod browser;
mod staticmodel;

#[tauri::command]
fn quiet_mode() -> bool {
    std::env::var("COOPER_QUIET").map(|v| v == "1").unwrap_or(false)
}

fn main() {
    let mut builder = tauri::Builder::default()
        .manage(pty::Ptys::default())
        .manage(lsp::Servers::default())
        .manage(mcp::Mcp::default())
        .manage(watchdog::Watchdog::default())
        .invoke_handler(tauri::generate_handler![
            pty::pty_default_shell,
            pty::pty_shells,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_mode,
            pty::pty_signal,
            pty::pty_kill,
            complete::pty_complete,
            complete::pty_history,
            files::read_many,
            files::move_to_trash,
            files::restore_from_trash,
            files::clipboard_files,
            files::clipboard_set_text,
            files::open_path,
            git::git_run,
            git::proc_run,
            git::proc_pipe,
            inspect::free_port,
            inspect::inspector_targets,
            lsp::lsp_which,
            lsp::lsp_start,
            lsp::lsp_send,
            lsp::lsp_stop,
            watchdog::watchdog_beat,
            watchdog::watchdog_recovered,
            quiet_mode,
            github::github_status,
            github::github_sign_in,
            github::github_sign_out,
            github::github_repos,
            github::github_create_repo,
            github::github_open,
            github::github_pr,
            github::github_open_token_page,
            ai::ai_stream,
            ai::ai_get,
            ai::ai_post,
            browser::browser_start,
            browser::browser_stop,
            browser::browser_running,
            staticmodel::static_model_status,
            staticmodel::static_model_get,
            staticmodel::static_model_cancel,
            staticmodel::static_model_remove,
            ai::ai_cancel,
            providers::ai_providers,
            providers::ai_set_key,
            providers::ai_clear_key,
            providers::ai_add_custom,
            providers::ai_remove_custom,
            providers::ai_open_page,
            chats::ai_chat_list,
            chats::ai_chat_save,
            chats::ai_chat_load,
            chats::ai_chat_delete,
            memory::ai_memory_get,
            memory::ai_memory_set,
            notify::notify_desktop,
            snapshot::ai_snapshot,
            ai::ai_shell,
            addons::debugpy_status,
            addons::debugpy_install,
            addons::debugpy_cancel,
            addons::debugpy_latest,
            addons::debugpy_remove,
            addons::addons_usage,
            addons::debug_build_dir,
            tools::tools_status,
            tools::tools_latest,
            tools::tool_install,
            tools::tool_cancel,
            tools::tool_remove,
            extensions::extensions_list,
            extensions::extension_peek,
            extensions::extension_add,
            extensions::extension_remove,
            extensions::extension_download,
            extensions::extensions_folder,
            extensions::extension_write,
            extensions::extension_file,
            vsix::vsix_peek,
            vsix::vsix_add,
            openvsx::openvsx_search,
            openvsx::openvsx_preview,
            openvsx::openvsx_install,
            openvsx::openvsx_cancel,
            acp::acp_registry,
            acp::acp_install,
            acp::acp_cancel,
            acp::acp_agents,
            acp::acp_add_custom,
            acp::acp_remove,
            acp::acp_launch,
            acp::acp_term_create,
            acp::acp_term_output,
            acp::acp_term_wait,
            acp::acp_term_kill,
            acp::acp_term_release,
            rest::http_send,
            extensions::official_file,
            report::app_log_tail,
            report::app_log_write,
            report::app_log_folder,
            report::app_details,
            compare::compare_folders,
            extensions::extension_guide,
            mcp::mcp_config_path,
            mcp::mcp_spawn,
            mcp::mcp_send,
            mcp::mcp_stop,
            mcp::mcp_interrupt,
            mcp::mcp_http,
            testrun::test_run,
            testrun::test_cancel,
            github::github_sync_push,
            github::github_sync_pull,
            oauth::oauth_http,
            oauth::oauth_listen,
            oauth::oauth_open,
            oauth::oauth_wait,
            oauth::mcp_oauth_finish,
            oauth::mcp_oauth_signed_in,
            oauth::mcp_oauth_clear,
            remote::remote_set,
            remote::remote_get,
            ports::ports_forward,
            ports::ports_list,
            ports::ports_stop,
            ports::ports_listening,
            termfix::port_owners,
            termfix::port_stop,
            termfix::path_programs,
            ports::ports_open,
            remote::remote_wrap,
            remote::remote_terminal,
            remote::remote_mount_dir,
            update::app_update_check,
            history::history_save,
            history::history_list,
            history::history_read,
            window::launch_folder,
            window::new_window,
            web::web_read,
            update::app_update_install,
            codesearch::ai_find,
            ollama::ollama_status,
            ollama::ollama_latest,
            ollama::ollama_install,
            ollama::ollama_cancel,
            ollama::ollama_start,
            ollama::ollama_stop,
            ollama::ollama_remove,
            ollama::ollama_delete_model,
            ollama::ollama_import,
            ollama::ollama_import_cancel,
            whisper::whisper_status,
            whisper::whisper_install,
            whisper::whisper_get_model,
            whisper::whisper_catalog,
            whisper::whisper_latest,
            whisper::whisper_cancel,
            whisper::whisper_delete_model,
            whisper::whisper_remove,
            whisper::whisper_transcribe,
            tts::tts_status,
            tts::tts_install,
            tts::tts_get_voice,
            tts::tts_cancel,
            tts::tts_delete_voice,
            tts::tts_remove,
            tts::tts_speak,
        ])
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            watchdog::start(app.handle().clone());
            #[cfg(all(target_os = "linux", target_env = "gnu"))]
            std::thread::spawn(|| {
                for wait in [8u64, 20, 60] {
                    std::thread::sleep(std::time::Duration::from_secs(wait));
                    unsafe { libc::malloc_trim(0) };
                }
            });
            secrets::init(app.handle());
            #[cfg(target_os = "linux")]
            if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
                let _ = window.with_webview(|w| {
                    use webkit2gtk::glib::object::Cast;
                    use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt, WebContextExt, WebViewExt};
                    let view = w.inner();
                    if let Some(context) = view.context() {
                        context.set_cache_model(webkit2gtk::CacheModel::DocumentViewer);
                    }
                    if let Some(settings) = view.settings() {
                        settings.set_javascript_can_access_clipboard(true);
                        settings.set_enable_media_stream(true);
                    }
                    view.connect_permission_request(|_, request| {
                        if let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() {
                            if media.is_for_audio_device() && !media.is_for_video_device() {
                                request.allow();
                                return true;
                            }
                        }
                        false
                    });
                });
            }
            if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
                let _ = window.show();
            }
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("cooperfile", |_ctx, request, responder| {
            std::thread::spawn(move || responder.respond(files::serve(&request)));
        });

    {
        let mut logs = tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .level_for("tauri_plugin_updater", log::LevelFilter::Off)
            .max_file_size(1_000_000)
            .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
            .clear_targets()
            .target(tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                file_name: Some(report::LOG_NAME.into()),
            }));
        if cfg!(debug_assertions) {
            logs = logs.target(tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout));
        }
        builder = builder.plugin(logs.build());
    }

    #[cfg(desktop)]
    {
        use tauri_plugin_window_state::StateFlags;

        builder = builder.plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED,
                )
                .build(),
        );
    }

    builder
        .build(tauri::generate_context!())
        .expect("failed to start Cooper Studio")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                pty::kill_all(app);
                lsp::stop_all(app);
                mcp::stop_all(app);
                ollama::stop();
                ports::stop_all();
                browser::stop();
                acp::stop_all();
            }
        });
}
