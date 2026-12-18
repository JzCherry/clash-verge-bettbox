use std::{
    fs::File,
    io::{BufWriter, Write as _},
    path::{Path, PathBuf},
    sync::OnceLock,
    time::Duration,
};

use clash_verge_logging::{Type, logging};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use tauri::{AppHandle, ipc::Channel};
use tokio_util::sync::CancellationToken;

use crate::{
    config::Config,
    core::updater::{DownloadEvent, InstallUpdateOutcome},
    utils::dirs,
};

const CUSTOM_REPO: &str = "JzCherry/clash-verge-bettbox";
const CUSTOM_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/JzCherry/clash-verge-bettbox/releases/latest";
const DOWNLOAD_MIRRORS: [&str; 2] = ["https://gh-proxy.org/", "https://update.hwdns.net/"];

pub const CHANNEL_CUSTOM: &str = "custom";
pub const CHANNEL_UPSTREAM: &str = "upstream";

static CUSTOM_DOWNLOAD_CANCEL: OnceLock<Mutex<Option<CancellationToken>>> = OnceLock::new();

fn cancel_slot() -> &'static Mutex<Option<CancellationToken>> {
    CUSTOM_DOWNLOAD_CANCEL.get_or_init(|| Mutex::new(None))
}

struct CancelGuard;

impl Drop for CancelGuard {
    fn drop(&mut self) {
        let _ = cancel_slot().lock().take();
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct UpdateChannelConfig {
    channel: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CustomUpdateInfo {
    pub available: bool,
    pub version: String,
    pub current_version: String,
    pub date: Option<String>,
    pub body: Option<String>,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub sha256_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

fn channel_config_path() -> Result<PathBuf, String> {
    let app_dir = dirs::app_home_dir().map_err(|e| format!("failed to resolve app dir: {e}"))?;
    Ok(app_dir.join("custom_toolbox").join("update_channel.json"))
}

fn update_cache_dir() -> Result<PathBuf, String> {
    let app_dir = dirs::app_home_dir().map_err(|e| format!("failed to resolve app dir: {e}"))?;
    Ok(app_dir.join("custom_toolbox").join("update_cache"))
}

fn normalize_channel(raw: &str) -> &'static str {
    if raw.trim().eq_ignore_ascii_case(CHANNEL_UPSTREAM) {
        CHANNEL_UPSTREAM
    } else {
        CHANNEL_CUSTOM
    }
}

/// 同步读取当前更新通道（默认 `custom`）。
pub fn current_channel() -> String {
    let Ok(path) = channel_config_path() else {
        return CHANNEL_CUSTOM.to_owned();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return CHANNEL_CUSTOM.to_owned();
    };
    let Ok(parsed) = serde_json::from_str::<UpdateChannelConfig>(&raw) else {
        return CHANNEL_CUSTOM.to_owned();
    };
    normalize_channel(&parsed.channel).to_owned()
}

/// 判断当前是否处于官方原版更新通道。
pub fn is_upstream_channel() -> bool {
    current_channel() == CHANNEL_UPSTREAM
}

fn parse_numeric_segments(input: &str) -> Option<Vec<u64>> {
    let mut nums = Vec::new();
    for part in input.split('.') {
        let digits: String = part.chars().take_while(|c| c.is_ascii_digit()).collect();
        if digits.is_empty() {
            return None;
        }
        let val = digits.parse::<u64>().ok()?;
        nums.push(val);
    }
    if nums.is_empty() { None } else { Some(nums) }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum CustomSuffix {
    LegacyBettbox(Vec<u64>),
    Named(u8, String, Vec<u64>),
    Numeric(Vec<u64>),
}

impl CustomSuffix {
    fn rank(&self) -> u8 {
        match self {
            Self::LegacyBettbox(_) => 0,
            Self::Named(rank, _, _) => *rank,
            Self::Numeric(_) => 5,
        }
    }
}

fn named_channel_rank(name: &str) -> u8 {
    match name {
        "alpha" => 1,
        "beta" => 2,
        "rc" => 3,
        _ => 4,
    }
}

/// 解析 `<base>-beta.<N>`、`<base>-bettbox.<custom>` 等衍生版本号，兼容前导 `v` 与 `+build` 后缀。
fn parse_custom_version(raw: &str) -> Option<(Vec<u64>, Option<CustomSuffix>)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let without_build = trimmed.split('+').next().unwrap_or(trimmed);
    if let Some((base_part, suffix_part)) = without_build.split_once('-') {
        let base = parse_numeric_segments(base_part)?;
        if let Some(rest) = suffix_part.strip_prefix("bettbox.") {
            let custom = parse_numeric_segments(rest)?;
            Some((base, Some(CustomSuffix::LegacyBettbox(custom))))
        } else if suffix_part.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
            let split_idx = suffix_part
                .find(|c: char| !c.is_ascii_alphabetic())
                .unwrap_or(suffix_part.len());
            let name = suffix_part[..split_idx].to_ascii_lowercase();
            let tail = suffix_part[split_idx..].trim_start_matches(['.', '-']);
            let nums = if tail.is_empty() {
                Vec::new()
            } else {
                parse_numeric_segments(tail)?
            };
            let rank = named_channel_rank(&name);
            Some((base, Some(CustomSuffix::Named(rank, name, nums))))
        } else {
            let nums = parse_numeric_segments(suffix_part)?;
            Some((base, Some(CustomSuffix::Numeric(nums))))
        }
    } else {
        let base = parse_numeric_segments(without_build)?;
        Some((base, None))
    }
}

fn compare_segments(a: &[u64], b: &[u64]) -> std::cmp::Ordering {
    let max_len = a.len().max(b.len());
    for idx in 0..max_len {
        let va = a.get(idx).copied().unwrap_or(0);
        let vb = b.get(idx).copied().unwrap_or(0);
        match va.cmp(&vb) {
            std::cmp::Ordering::Equal => continue,
            ord => return ord,
        }
    }
    std::cmp::Ordering::Equal
}

fn compare_suffix(a: &CustomSuffix, b: &CustomSuffix) -> std::cmp::Ordering {
    match a.rank().cmp(&b.rank()) {
        std::cmp::Ordering::Equal => {}
        ord => return ord,
    }
    match (a, b) {
        (CustomSuffix::LegacyBettbox(va), CustomSuffix::LegacyBettbox(vb))
        | (CustomSuffix::Numeric(va), CustomSuffix::Numeric(vb)) => compare_segments(va, vb),
        (CustomSuffix::Named(_, na, va), CustomSuffix::Named(_, nb, vb)) => {
            match na.cmp(nb) {
                std::cmp::Ordering::Equal => compare_segments(va, vb),
                ord => ord,
            }
        }
        _ => std::cmp::Ordering::Equal,
    }
}

/// 判断远端修改版版本号是否高于当前版本。
pub fn is_newer_custom_version(current: &str, remote: &str) -> bool {
    let Some((cur_base, cur_suffix)) = parse_custom_version(current) else {
        return false;
    };
    let Some((rem_base, rem_suffix)) = parse_custom_version(remote) else {
        return false;
    };

    match compare_segments(&rem_base, &cur_base) {
        std::cmp::Ordering::Greater => return true,
        std::cmp::Ordering::Less => return false,
        std::cmp::Ordering::Equal => {}
    }

    match (cur_suffix, rem_suffix) {
        (Some(cur_s), Some(rem_s)) => {
            compare_suffix(&rem_s, &cur_s) == std::cmp::Ordering::Greater
        }
        (None, Some(_)) => true,
        (Some(_), None) => false,
        (None, None) => false,
    }
}

fn select_platform_asset(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    #[cfg(target_os = "windows")]
    {
        #[cfg(target_arch = "x86_64")]
        let arch_hint = "x64";
        #[cfg(target_arch = "aarch64")]
        let arch_hint = "arm64";
        #[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
        let arch_hint = "x86";

        if let Some(asset) = assets.iter().find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.ends_with(".exe") && lower.contains(arch_hint)
        }) {
            return Some(asset);
        }
        return assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with(".exe"));
    }

    #[cfg(target_os = "macos")]
    {
        #[cfg(target_arch = "aarch64")]
        let arch_hints = ["aarch64", "arm64"];
        #[cfg(not(target_arch = "aarch64"))]
        let arch_hints = ["x64", "x86_64", "intel"];

        if let Some(asset) = assets.iter().find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.ends_with(".dmg") && arch_hints.iter().any(|h| lower.contains(h))
        }) {
            return Some(asset);
        }
        return assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with(".dmg"));
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(asset) = assets.iter().find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.ends_with(".appimage") || lower.ends_with(".deb")
        }) {
            return Some(asset);
        }
        return None;
    }
}

fn candidate_download_urls(origin: &str) -> Vec<String> {
    let mut urls = vec![origin.to_owned()];
    if origin.starts_with("https://github.com/") {
        for mirror in DOWNLOAD_MIRRORS {
            urls.push(format!("{mirror}{origin}"));
        }
    }
    urls
}

fn build_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("clashbox-updater")
        .build()
        .map_err(|e| format!("failed to build HTTP client: {e}"))
}

fn sanitize_asset_name(asset_name: &str) -> Result<String, String> {
    let trimmed = asset_name.trim();
    let file_name = Path::new(trimmed)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "invalid installer file name".to_owned())?;
    if file_name.is_empty()
        || file_name == "."
        || file_name == ".."
        || file_name.contains(['/', '\\'])
    {
        return Err("invalid installer file name".to_owned());
    }
    Ok(file_name.to_owned())
}

fn parse_sha256_for_asset(sums_text: &str, asset_name: &str) -> Option<String> {
    let cleaned = sums_text.trim_start_matches('\u{feff}');
    for line in cleaned.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.splitn(2, char::is_whitespace);
        let hash = parts.next()?.trim();
        let file_part = parts.next()?.trim().trim_start_matches('*');
        if hash.len() == 64
            && hash.chars().all(|c| c.is_ascii_hexdigit())
            && file_part == asset_name
        {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

async fn fetch_text_with_mirrors(url: &str, cancel: &CancellationToken) -> Result<String, String> {
    let client = build_http_client(20)?;
    let mut last_err = String::from("no source available");
    for candidate in candidate_download_urls(url) {
        let req = client.get(&candidate).send();
        let resp = tokio::select! {
            res = req => res,
            () = cancel.cancelled() => return Err("cancelled".to_owned()),
        };
        match resp {
            Ok(r) if r.status().is_success() => match r.text().await {
                Ok(text) => return Ok(text),
                Err(e) => last_err = format!("{candidate}: {e}"),
            },
            Ok(r) => last_err = format!("{candidate}: HTTP {}", r.status()),
            Err(e) => last_err = format!("{candidate}: {e}"),
        }
    }
    Err(last_err)
}

async fn download_from_url(
    url: &str,
    tmp_path: &Path,
    cancel: &CancellationToken,
    on_event: &Channel<DownloadEvent>,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .user_agent("clashbox-updater")
        .build()
        .map_err(|e| format!("failed to build download client: {e}"))?;

    let mut resp = tokio::select! {
        res = tokio::time::timeout(Duration::from_secs(20), client.get(url).send()) => {
            res.map_err(|_| format!("connect timeout: {url}"))?
                .map_err(|e| format!("request failed: {e}"))?
        }
        () = cancel.cancelled() => return Err("cancelled".to_owned()),
    };

    if !resp.status().is_success() {
        return Err(format!("HTTP {} from {url}", resp.status()));
    }

    let content_length = resp.content_length();
    let _ = on_event.send(DownloadEvent::Started { content_length });

    let file = File::create(tmp_path).map_err(|e| format!("failed to create temp file: {e}"))?;
    let mut writer = BufWriter::new(file);
    let mut hasher = Sha256::new();

    loop {
        let next_chunk = tokio::select! {
            res = tokio::time::timeout(Duration::from_secs(25), resp.chunk()) => {
                res.map_err(|_| format!("download stalled from {url}"))?
                    .map_err(|e| format!("download stream error: {e}"))?
            }
            () = cancel.cancelled() => return Err("cancelled".to_owned()),
        };

        let Some(chunk) = next_chunk else {
            break;
        };

        writer
            .write_all(&chunk)
            .map_err(|e| format!("failed to write installer: {e}"))?;
        hasher.update(&chunk);
        let _ = on_event.send(DownloadEvent::Progress {
            chunk_length: chunk.len(),
        });
    }

    writer
        .flush()
        .map_err(|e| format!("failed to flush installer: {e}"))?;
    let digest = hasher.finalize();
    let mut hex_hash = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex_hash, "{byte:02x}");
    }
    let _ = on_event.send(DownloadEvent::Finished);
    Ok(hex_hash)
}

#[cfg(target_os = "windows")]
fn nsis_language_id(app_language: &str) -> &'static str {
    match app_language {
        "zh" | "zhtw" => "2052",
        "ru" => "1049",
        "vi" => "1066",
        _ => "1033",
    }
}

#[tauri::command]
#[specta::specta]
pub async fn get_custom_update_channel() -> Result<String, String> {
    Ok(current_channel())
}

#[tauri::command]
#[specta::specta]
pub async fn set_custom_update_channel(channel: String) -> Result<String, String> {
    let trimmed = channel.trim();
    if !trimmed.eq_ignore_ascii_case(CHANNEL_CUSTOM)
        && !trimmed.eq_ignore_ascii_case(CHANNEL_UPSTREAM)
    {
        return Err(format!("unsupported update channel: {channel}"));
    }
    let normalized = normalize_channel(trimmed).to_owned();
    let path = channel_config_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("failed to create update config dir: {e}"))?;
    }
    let payload = serde_json::to_string_pretty(&UpdateChannelConfig {
        channel: normalized.clone(),
    })
    .map_err(|e| format!("failed to serialize update channel: {e}"))?;
    std::fs::write(&path, payload).map_err(|e| format!("failed to save update channel: {e}"))?;

    if normalized == CHANNEL_CUSTOM {
        crate::core::SilentUpdater::global().discard_pending().await;
    }

    logging!(info, Type::System, "[custom-updater] switched update channel to {normalized}");
    Ok(normalized)
}

#[tauri::command]
#[specta::specta]
pub async fn check_custom_update(app_handle: AppHandle) -> Result<CustomUpdateInfo, String> {
    let current_version = app_handle.package_info().version.to_string();
    let client = build_http_client(20)?;
    let resp = client
        .get(CUSTOM_LATEST_RELEASE_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("failed to query {CUSTOM_REPO}: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub API returned HTTP {} for {CUSTOM_REPO}",
            resp.status()
        ));
    }

    let release: GithubRelease = resp
        .json()
        .await
        .map_err(|e| format!("failed to parse GitHub release response: {e}"))?;

    let remote_version = release.tag_name.trim_start_matches(['v', 'V']).to_owned();
    let available = is_newer_custom_version(&current_version, &remote_version);

    let installer_asset = select_platform_asset(&release.assets);
    let sha256_asset = release
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"));

    Ok(CustomUpdateInfo {
        available,
        version: remote_version,
        current_version,
        date: release.published_at,
        body: release.body,
        release_url: release.html_url,
        download_url: installer_asset.map(|a| a.browser_download_url.clone()),
        asset_name: installer_asset.map(|a| a.name.clone()),
        sha256_url: sha256_asset.map(|a| a.browser_download_url.clone()),
    })
}

#[tauri::command]
#[specta::specta]
pub async fn install_custom_update(
    download_url: String,
    asset_name: String,
    sha256_url: Option<String>,
    on_event: Channel<DownloadEvent>,
) -> Result<InstallUpdateOutcome, String> {
    if !download_url.starts_with("https://") {
        return Err("download_url must use https://".to_owned());
    }
    if let Some(url) = &sha256_url
        && !url.starts_with("https://")
    {
        return Err("sha256_url must use https://".to_owned());
    }

    let safe_name = sanitize_asset_name(&asset_name)?;
    let cancel = CancellationToken::new();
    {
        let mut slot = cancel_slot().lock();
        if slot.is_some() {
            return Err("a custom update download is already in progress".to_owned());
        }
        *slot = Some(cancel.clone());
    }
    let _guard = CancelGuard;

    let cache_dir = update_cache_dir()?;
    std::fs::create_dir_all(&cache_dir)
        .map_err(|e| format!("failed to create update cache dir: {e}"))?;

    let tmp_path = cache_dir.join(format!("{safe_name}.tmp"));
    let final_path = cache_dir.join(&safe_name);
    let _ = std::fs::remove_file(&tmp_path);

    let mut actual_sha256 = None;
    let mut last_err = String::from("no download source available");

    for url in candidate_download_urls(&download_url) {
        logging!(info, Type::System, "[custom-updater] downloading update from {url}");
        match download_from_url(&url, &tmp_path, &cancel, &on_event).await {
            Ok(hash) => {
                actual_sha256 = Some(hash);
                break;
            }
            Err(err) => {
                let _ = std::fs::remove_file(&tmp_path);
                if cancel.is_cancelled() || err == "cancelled" {
                    logging!(info, Type::System, "[custom-updater] download cancelled");
                    return Ok(InstallUpdateOutcome::Cancelled);
                }
                logging!(warn, Type::System, "[custom-updater] download failed from {url}: {err}");
                last_err = err;
            }
        }
    }

    let Some(actual_hash) = actual_sha256 else {
        return Err(format!("failed to download update installer: {last_err}"));
    };

    if let Some(sums_url) = sha256_url.as_deref() {
        match fetch_text_with_mirrors(sums_url, &cancel).await {
            Ok(sums_text) => {
                if let Some(expected) = parse_sha256_for_asset(&sums_text, &safe_name) {
                    if expected != actual_hash {
                        let _ = std::fs::remove_file(&tmp_path);
                        return Err(format!(
                            "SHA256 mismatch for {safe_name}: expected {expected}, got {actual_hash}"
                        ));
                    }
                    logging!(info, Type::System, "[custom-updater] SHA256 verified for {safe_name}");
                } else {
                    logging!(
                        warn,
                        Type::System,
                        "[custom-updater] {safe_name} not listed in SHA256SUMS.txt, continuing"
                    );
                }
            }
            Err(err) => {
                if cancel.is_cancelled() || err == "cancelled" {
                    let _ = std::fs::remove_file(&tmp_path);
                    return Ok(InstallUpdateOutcome::Cancelled);
                }
                let _ = std::fs::remove_file(&tmp_path);
                return Err(format!("failed to fetch SHA256SUMS.txt: {err}"));
            }
        }
    }

    if final_path.exists() {
        let _ = std::fs::remove_file(&final_path);
    }
    std::fs::rename(&tmp_path, &final_path)
        .map_err(|e| format!("failed to finalize installer file: {e}"))?;

    let _ = on_event.send(DownloadEvent::Installing);
    logging!(
        info,
        Type::System,
        "[custom-updater] launching installer {}",
        final_path.display()
    );

    // 启动安装器：Windows 下若当前为普通权限且 NSIS 安装包需要管理员权限，
    // 直接 Command::spawn 会返回 os error 740 (ERROR_ELEVATION_REQUIRED)，需回退到 ShellExecuteW("runas") 触发 UAC。
    #[cfg(target_os = "windows")]
    {
        let verge_lang = Config::verge().await.latest_arc().language.clone();
        let lang_id = nsis_language_id(&clash_verge_i18n::current_language(verge_lang.as_deref()));
        let installer_path = final_path.clone();
        let lang_arg = format!("/LANG={lang_id}");
        tokio::task::spawn_blocking(move || {
            launch_windows_installer(&installer_path, &["/P", "/UPDATE", "/R", &lang_arg])
        })
        .await
        .map_err(|e| format!("failed to join installer launcher task: {e}"))??;
    }

    #[cfg(not(target_os = "windows"))]
    {
        open::that(&final_path).map_err(|e| format!("failed to open installer: {e}"))?;
    }

    // 停止 verge-toolbox sidecar 释放安装目录下的文件锁，避免 NSIS 覆盖失败。
    crate::custom_toolbox::shutdown();

    tokio::spawn(async {
        tokio::time::sleep(Duration::from_millis(400)).await;
        crate::feat::quit().await;
    });

    Ok(InstallUpdateOutcome::Installed)
}

#[cfg(target_os = "windows")]
fn encode_wide_null(s: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt as _;
    s.encode_wide().chain(std::iter::once(0)).collect()
}

#[cfg(target_os = "windows")]
fn format_windows_cmdline_args(args: &[&str]) -> String {
    args.iter()
        .map(|arg| {
            if arg.is_empty() || arg.contains([' ', '\t', '"']) {
                format!("\"{}\"", arg.replace('"', "\\\""))
            } else {
                (*arg).to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(target_os = "windows")]
fn launch_windows_installer(installer_path: &Path, args: &[&str]) -> Result<(), String> {
    use std::ffi::OsStr;

    const ERROR_ELEVATION_REQUIRED: i32 = 740;
    const SW_SHOWNORMAL: i32 = 1;
    const SE_ERR_ACCESSDENIED: isize = 5;

    match std::process::Command::new(installer_path).args(args).spawn() {
        Ok(_) => Ok(()),
        Err(err) if err.raw_os_error() == Some(ERROR_ELEVATION_REQUIRED) => {
            logging!(
                info,
                Type::System,
                "[custom-updater] installer requires elevation (os error 740), retrying via ShellExecuteW runas"
            );

            #[link(name = "shell32")]
            unsafe extern "system" {
                fn ShellExecuteW(
                    hwnd: *mut std::ffi::c_void,
                    lp_operation: *const u16,
                    lp_file: *const u16,
                    lp_parameters: *const u16,
                    lp_directory: *const u16,
                    n_show_cmd: i32,
                ) -> *mut std::ffi::c_void;
            }

            let operation = encode_wide_null(OsStr::new("runas"));
            let file = encode_wide_null(installer_path.as_os_str());
            let params_str = format_windows_cmdline_args(args);
            let params = encode_wide_null(OsStr::new(&params_str));
            let dir = installer_path.parent().map(|p| encode_wide_null(p.as_os_str()));
            let dir_ptr = dir.as_ref().map_or(std::ptr::null(), Vec::as_ptr);

            // SAFETY: 所有指针均指向有效的以 NUL 结尾的 UTF-16 缓冲区（或空指针），在调用期间保持存活。
            let result = unsafe {
                ShellExecuteW(
                    std::ptr::null_mut(),
                    operation.as_ptr(),
                    file.as_ptr(),
                    params.as_ptr(),
                    dir_ptr,
                    SW_SHOWNORMAL,
                )
            } as isize;

            if result > 32 {
                Ok(())
            } else if result == SE_ERR_ACCESSDENIED {
                Err("administrator privilege elevation was denied or cancelled (UAC)".to_owned())
            } else {
                Err(format!(
                    "failed to launch elevated installer (ShellExecuteW code {result})"
                ))
            }
        }
        Err(err) => Err(format!("failed to launch installer: {err}")),
    }
}

#[tauri::command]
#[specta::specta]
pub fn cancel_custom_update_download() {
    if let Some(cancel) = cancel_slot().lock().take() {
        cancel.cancel();
    }
}

#[cfg(test)]
mod tests {
    use super::{is_newer_custom_version, parse_sha256_for_asset};

    #[test]
    fn custom_version_comparison_handles_upstream_and_bettbox_segments() {
        assert!(!is_newer_custom_version("2.6.0-bettbox.0.4.0", "2.6.0-bettbox.0.4.0"));
        assert!(!is_newer_custom_version("2.6.0-bettbox.0.4.0", "v2.6.0-bettbox.0.4.0"));
        assert!(is_newer_custom_version("2.6.0-bettbox.0.4.0", "v2.6.0-bettbox.0.5.0"));
        assert!(is_newer_custom_version("2.6.0-bettbox.0.4.0", "2.6.1-bettbox.0.4.0"));
        assert!(!is_newer_custom_version("2.6.1-bettbox.0.4.0", "2.6.0-bettbox.0.9.0"));
        assert!(!is_newer_custom_version("2.6.0-bettbox.0.5.0", "2.6.0-bettbox.0.4.9"));
        assert!(is_newer_custom_version("2.6.0", "2.6.0-bettbox.0.5.0"));
        assert!(!is_newer_custom_version("2.6.0-bettbox.0.4.0", "2.6.0"));

        assert!(is_newer_custom_version("2.6.0-beta.5", "2.6.0-beta.6"));
        assert!(is_newer_custom_version("2.6.0-beta.5", "v2.6.0-beta.10"));
        assert!(!is_newer_custom_version("2.6.0-beta.10", "2.6.0-beta.5"));
        assert!(is_newer_custom_version("2.6.0-beta.5", "2.6.0-rc.1"));
        assert!(!is_newer_custom_version("2.6.0-beta.5", "2.6.0-beta5"));
        assert!(is_newer_custom_version("2.6.0-bettbox.0.5.2", "v2.6.0-beta.5"));
        assert!(!is_newer_custom_version("2.6.0-beta.5", "v2.6.0-bettbox.0.5.2"));
        assert!(is_newer_custom_version("2.6.0-beta.5", "2.6.1-beta.1"));
        assert!(is_newer_custom_version("2.6.0", "2.6.0-beta.5"));
        assert!(!is_newer_custom_version("2.6.0-beta.5", "2.6.0"));
    }

    #[test]
    fn parses_sha256sums_with_bom_and_spaces() {
        let content = "\u{feff}524ee0d255587d05222e409c9e269e5557f317316864e0eb1329b00deab8cdbe  Clash Verge_2.6.0-bettbox.0.4.0_x64-setup.exe\n\
            a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef  ClashBox_2.6.0-beta.5_x64-setup.exe\n";
        assert_eq!(
            parse_sha256_for_asset(content, "Clash Verge_2.6.0-bettbox.0.4.0_x64-setup.exe").as_deref(),
            Some("524ee0d255587d05222e409c9e269e5557f317316864e0eb1329b00deab8cdbe")
        );
        assert_eq!(
            parse_sha256_for_asset(content, "ClashBox_2.6.0-beta.5_x64-setup.exe").as_deref(),
            Some("a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef")
        );
        assert_eq!(parse_sha256_for_asset(content, "other.exe"), None);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn formats_windows_cmdline_args_correctly() {
        use super::format_windows_cmdline_args;
        assert_eq!(
            format_windows_cmdline_args(&["/P", "/UPDATE", "/R", "/LANG=2052"]),
            "/P /UPDATE /R /LANG=2052"
        );
        assert_eq!(
            format_windows_cmdline_args(&["/D=C:\\Program Files\\Clash Verge"]),
            "\"/D=C:\\Program Files\\Clash Verge\""
        );
    }
}
