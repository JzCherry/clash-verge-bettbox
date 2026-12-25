use std::{
    io::{BufRead as _, BufReader},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, OnceLock},
    time::Duration,
};

use clash_verge_logging::{Type, logging};
use serde::{Deserialize, Serialize};

use crate::{config::Config, constants::files, process::AsyncHandler, utils::dirs};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct CustomToolboxInfo {
    pub port: u16,
    pub token: String,
    pub running: bool,
    pub data_dir: String,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct HandshakePayload {
    port: u16,
    pid: u32,
    version: String,
}

#[derive(Default)]
struct ToolboxRuntime {
    child: Option<Child>,
    info: Option<CustomToolboxInfo>,
}

static RUNTIME: OnceLock<Mutex<ToolboxRuntime>> = OnceLock::new();
static INIT_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

fn runtime_cell() -> &'static Mutex<ToolboxRuntime> {
    RUNTIME.get_or_init(|| Mutex::new(ToolboxRuntime::default()))
}

fn init_lock() -> &'static tokio::sync::Mutex<()> {
    INIT_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn target_triple() -> &'static str {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        "x86_64-pc-windows-msvc"
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        "aarch64-pc-windows-msvc"
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        "x86_64-apple-darwin"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "aarch64-apple-darwin"
    }
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        "x86_64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "aarch64-unknown-linux-gnu"
    }
}

fn binary_extension() -> &'static str {
    #[cfg(windows)]
    {
        ".exe"
    }
    #[cfg(not(windows))]
    {
        ""
    }
}

fn resolve_sidecar_binary() -> Result<PathBuf, String> {
    let ext = binary_extension();
    let triple = target_triple();
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(exe_path) = std::env::current_exe()
        && let Some(exe_dir) = exe_path.parent()
    {
        // Tauri 正式打包时会将 externalBin 剥离 target-triple 放在主程序同目录
        candidates.push(exe_dir.join(format!("verge-toolbox{ext}")));
        candidates.push(exe_dir.join(format!("verge-toolbox-{triple}{ext}")));
    }

    // tauri dev / cargo run 开发态回退到 src-tauri/sidecar/
    let manifest_sidecar = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("sidecar")
        .join(format!("verge-toolbox-{triple}{ext}"));
    candidates.push(manifest_sidecar);

    for candidate in &candidates {
        if candidate.is_file() {
            return Ok(candidate.clone());
        }
    }

    let searched = candidates
        .iter()
        .map(|p| p.display().to_string())
        .collect::<Vec<_>>()
        .join("; ");
    Err(format!("verge-toolbox sidecar binary not found; searched: {searched}"))
}

fn generate_hex_token() -> Result<String, String> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(|e| format!("failed to generate random token: {e}"))?;
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    Ok(out)
}

struct RuntimeContext {
    data_dir: String,
    clash_api: String,
    clash_secret: String,
    clash_service_ipc: String,
    clash_sidecar_ipc: String,
    config_path: String,
    profile_name: String,
    webdav_url: String,
    webdav_username: String,
    webdav_password: String,
}

async fn collect_runtime_context() -> RuntimeContext {
    let data_dir = dirs::app_home_dir()
        .map(|dir| dir.join("custom_toolbox"))
        .unwrap_or_else(|_| std::env::temp_dir().join("verge-toolbox"))
        .to_string_lossy()
        .into_owned();

    let clash_info = Config::clash().await.data_arc().get_client_info();
    let clash_api = format!("http://{}", clash_info.server);
    let clash_secret = clash_info.secret.unwrap_or_default();

    let clash_service_ipc = dirs::ipc_path()
        .ok()
        .and_then(|p| dirs::path_to_str(&p).ok().map(str::to_owned))
        .unwrap_or_default();
    let clash_sidecar_ipc = dirs::sidecar_ipc_path()
        .ok()
        .and_then(|p| dirs::path_to_str(&p).ok().map(str::to_owned))
        .unwrap_or_default();

    let config_path = dirs::app_home_dir()
        .map(|dir| dir.join(files::RUNTIME_CONFIG))
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();

    let profiles = Config::profiles().await.data_arc();
    let profile_name = profiles
        .current
        .as_deref()
        .and_then(|uid| {
            profiles
                .get_item(uid)
                .ok()
                .and_then(|item| item.name.as_deref().map(str::to_owned))
                .or_else(|| Some(uid.to_owned()))
        })
        .unwrap_or_default();

    let verge = Config::verge().await.data_arc();
    let webdav_url = verge.webdav_url.as_deref().unwrap_or_default().to_owned();
    let webdav_username = verge.webdav_username.as_deref().unwrap_or_default().to_owned();
    let webdav_password = verge.webdav_password.as_deref().unwrap_or_default().to_owned();

    RuntimeContext {
        data_dir,
        clash_api,
        clash_secret,
        clash_service_ipc,
        clash_sidecar_ipc,
        config_path,
        profile_name,
        webdav_url,
        webdav_username,
        webdav_password,
    }
}

fn spawn_sidecar_blocking(
    bin_path: &Path,
    token: &str,
    ctx: &RuntimeContext,
) -> Result<(Child, HandshakePayload), String> {
    let mut cmd = Command::new(bin_path);
    cmd.arg("--token")
        .arg(token)
        .arg("--data-dir")
        .arg(&ctx.data_dir)
        .arg("--clash-api")
        .arg(&ctx.clash_api)
        .arg("--clash-secret")
        .arg(&ctx.clash_secret)
        .arg("--clash-service-ipc")
        .arg(&ctx.clash_service_ipc)
        .arg("--clash-sidecar-ipc")
        .arg(&ctx.clash_sidecar_ipc)
        .arg("--config-path")
        .arg(&ctx.config_path)
        .arg("--profile")
        .arg(&ctx.profile_name)
        .arg("--parent-pid")
        .arg(std::process::id().to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to spawn verge-toolbox ({}): {e}", bin_path.display()))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "verge-toolbox stdout pipe missing".to_owned())?;

    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    match reader.read_line(&mut line) {
        Ok(0) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("verge-toolbox exited before emitting handshake".to_owned());
        }
        Ok(_) => {}
        Err(e) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("failed to read verge-toolbox handshake: {e}"));
        }
    }

    let payload: HandshakePayload = serde_json::from_str(line.trim()).map_err(|e| {
        let _ = child.kill();
        let _ = child.wait();
        format!("invalid verge-toolbox handshake JSON ({line}): {e}")
    })?;

    // 继续排空 stdout，避免缓冲区写满阻塞
    std::thread::spawn(move || {
        let mut sink = String::new();
        while reader.read_line(&mut sink).map(|n| n > 0).unwrap_or(false) {
            sink.clear();
        }
    });

    if let Some(stderr) = child.stderr.take() {
        std::thread::spawn(move || {
            let mut err_reader = BufReader::new(stderr);
            let mut err_line = String::new();
            while err_reader.read_line(&mut err_line).map(|n| n > 0).unwrap_or(false) {
                logging!(warn, Type::Setup, "[verge-toolbox] {}", err_line.trim_end());
                err_line.clear();
            }
        });
    }

    Ok((child, payload))
}

fn check_existing_running() -> Option<CustomToolboxInfo> {
    let mut guard = match runtime_cell().lock() {
        Ok(g) => g,
        Err(poisoned) => poisoned.into_inner(),
    };
    if let Some(child) = guard.child.as_mut() {
        match child.try_wait() {
            Ok(None) => return guard.info.clone(),
            Ok(Some(status)) => {
                logging!(warn, Type::Setup, "[verge-toolbox] process exited unexpectedly: {status}");
                guard.child = None;
                guard.info = None;
            }
            Err(err) => {
                logging!(warn, Type::Setup, "[verge-toolbox] try_wait failed: {err}");
                guard.child = None;
                guard.info = None;
            }
        }
    }
    None
}

pub async fn ensure_started() -> CustomToolboxInfo {
    if let Some(info) = check_existing_running() {
        return info;
    }

    let _lock = init_lock().lock().await;
    if let Some(info) = check_existing_running() {
        return info;
    }

    let ctx = collect_runtime_context().await;
    let data_dir = ctx.data_dir.clone();

    let bin_path = match resolve_sidecar_binary() {
        Ok(p) => p,
        Err(err) => {
            logging!(error, Type::Setup, "[verge-toolbox] {err}");
            return CustomToolboxInfo {
                port: 0,
                token: String::new(),
                running: false,
                data_dir,
                error: Some(err),
            };
        }
    };

    let token = match generate_hex_token() {
        Ok(t) => t,
        Err(err) => {
            logging!(error, Type::Setup, "[verge-toolbox] {err}");
            return CustomToolboxInfo {
                port: 0,
                token: String::new(),
                running: false,
                data_dir,
                error: Some(err),
            };
        }
    };

    let token_clone = token.clone();
    let spawn_result = tokio::task::spawn_blocking(move || {
        spawn_sidecar_blocking(&bin_path, &token_clone, &ctx)
    })
    .await;

    match spawn_result {
        Ok(Ok((child, handshake))) => {
            logging!(
                info,
                Type::Setup,
                "[verge-toolbox] started v{} pid={} port={}",
                handshake.version,
                handshake.pid,
                handshake.port
            );
            let info = CustomToolboxInfo {
                port: handshake.port,
                token,
                running: true,
                data_dir,
                error: None,
            };
            let mut guard = match runtime_cell().lock() {
                Ok(g) => g,
                Err(poisoned) => poisoned.into_inner(),
            };
            guard.child = Some(child);
            guard.info = Some(info.clone());
            drop(guard);
            // 通过本地 Token 保护的 /api/context 传递敏感字段（如 WebDAV 密码），不经命令行参数暴露
            sync_context_async();
            info
        }
        Ok(Err(err)) => {
            logging!(error, Type::Setup, "[verge-toolbox] {err}");
            CustomToolboxInfo {
                port: 0,
                token: String::new(),
                running: false,
                data_dir,
                error: Some(err),
            }
        }
        Err(join_err) => {
            let err = format!("spawn task panicked: {join_err}");
            logging!(error, Type::Setup, "[verge-toolbox] {err}");
            CustomToolboxInfo {
                port: 0,
                token: String::new(),
                running: false,
                data_dir,
                error: Some(err),
            }
        }
    }
}

pub fn init_async() {
    AsyncHandler::spawn(|| async {
        let _ = ensure_started().await;
    });
}

async fn push_context_now() -> Result<(), String> {
    let Some(info) = check_existing_running() else {
        return Err("verge-toolbox sidecar is not running".to_owned());
    };
    let ctx = collect_runtime_context().await;
    let url = format!("http://127.0.0.1:{}/api/context", info.port);
    let body = serde_json::json!({
        "profile": ctx.profile_name,
        "clash_api": ctx.clash_api,
        "clash_secret": ctx.clash_secret,
        "clash_service_ipc": ctx.clash_service_ipc,
        "clash_sidecar_ipc": ctx.clash_sidecar_ipc,
        "config_path": ctx.config_path,
        "webdav_url": ctx.webdav_url,
        "webdav_username": ctx.webdav_username,
        "webdav_password": ctx.webdav_password,
    });
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|e| format!("failed to build HTTP client: {e}"))?;
    let resp = client
        .post(&url)
        .header("X-Toolbox-Token", &info.token)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("failed to sync context: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("sidecar rejected context sync: HTTP {}", resp.status()));
    }
    Ok(())
}

pub fn sync_context_async() {
    AsyncHandler::spawn(|| async {
        if let Err(err) = push_context_now().await {
            logging!(warn, Type::Setup, "[verge-toolbox] {err}");
        }
    });
}

pub fn shutdown() {
    let (child_opt, info_opt) = {
        let mut guard = match runtime_cell().lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        (guard.child.take(), guard.info.take())
    };

    // 退出前同步触发一次短暂刷盘，确保最后数分钟流量增量不丢失
    if let Some(info) = info_opt
        && info.port > 0
        && let Ok(mut stream) = std::net::TcpStream::connect_timeout(
            &std::net::SocketAddr::from(([127, 0, 0, 1], info.port)),
            Duration::from_millis(300),
        )
    {
        use std::io::{Read as _, Write as _};
        let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
        let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
        let req = format!(
            "POST /api/traffic/flush HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nX-Toolbox-Token: {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            info.port, info.token
        );
        if stream.write_all(req.as_bytes()).is_ok() {
            let mut buf = [0u8; 256];
            let _ = stream.read(&mut buf);
        }
    }

    if let Some(mut child) = child_opt {
        let _ = child.kill();
        let _ = child.wait();
        logging!(info, Type::System, "[verge-toolbox] sidecar stopped");
    }
}

/// 隐藏主窗口并在 Windows 上兜底处理 `tao` `WindowFlags::VISIBLE` 缓存失步导致的静默失效。
pub fn hide_main_window_reliably(window: &tauri::WebviewWindow) {
    if let Err(err) = window.hide() {
        logging!(warn, Type::Window, "[custom-toolbox] window.hide() failed: {err}");
    }

    #[cfg(target_os = "windows")]
    if window.is_visible().unwrap_or(false) {
        logging!(
            warn,
            Type::Window,
            "[custom-toolbox] main window still visible after hide(), applying Win32 ShowWindow(SW_HIDE) fallback"
        );
        match window.hwnd() {
            Ok(hwnd) => {
                const SW_HIDE: i32 = 0;

                #[link(name = "user32")]
                unsafe extern "system" {
                    fn ShowWindow(hwnd: *mut std::ffi::c_void, cmd_show: i32) -> i32;
                }

                // SAFETY: `hwnd.0` comes from Tauri's live main window handle on the UI thread.
                unsafe {
                    let _ = ShowWindow(hwnd.0, SW_HIDE);
                }
            }
            Err(err) => {
                logging!(
                    warn,
                    Type::Window,
                    "[custom-toolbox] failed to get main window HWND for hide fallback: {err}"
                );
            }
        }

        if window.is_visible().unwrap_or(false) {
            logging!(
                warn,
                Type::Window,
                "[custom-toolbox] main window still visible after Win32 fallback, toggling show/hide to resync tao state"
            );
            let _ = window.show();
            let _ = window.hide();
        }
    }
}

#[tauri::command]
#[specta::specta]
pub async fn get_custom_toolbox_info() -> Result<CustomToolboxInfo, String> {
    Ok(ensure_started().await)
}

#[tauri::command]
#[specta::specta]
pub async fn sync_custom_toolbox_context() -> Result<(), String> {
    let _ = ensure_started().await;
    push_context_now().await
}
