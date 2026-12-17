# Clash Verge Rev 定制外挂工程指南（Bettbox 能力移植版）

本项目采用**「独立外挂仓库 + Go Sidecar 引擎 + 幂等注入脚本」**架构，将 **Bettbox**（`appshubcc/Bettbox`）的核心增强能力移植至 **Clash Verge Rev**（`clash-verge-rev/clash-verge-rev`）中，同时将对上游代码的修改控制在约 50 行以内的极薄挂载点，确保未来升级 Clash Verge Rev 新版本时可以低冲突甚至零冲突一键合并构建。

---

## 1. 总体架构与模块职责

```text
+-------------------------------------------------------------------+
| Clash Verge Rev (Tauri 2 + React + TypeScript + Rust)             |
|                                                                   |
|  前端独立目录: src/custom/                                         |
|   ├── pages/speed-test.tsx       (网络测速独立侧边栏入口)          |
|   ├── pages/traffic-stats.tsx    (长期流量统计独立侧边栏入口)       |
|   ├── pages/connectivity.tsx     (连通性测试升级入口 /unlock)       |
|   ├── components/ip-risk-card.tsx(首页 IP 风险检测卡片)             |
|   └── i18n.ts / api/toolbox.ts   (独立多语言词典 & HTTP/SSE 客户端) |
|                                                                   |
|  后端极薄胶水: src-tauri/src/custom_toolbox.rs                     |
|   └── 启停 verge-toolbox、注入 Token、同步 Profile、暴露 1 个 IPC   |
+---------------------------------+---------------------------------+
                                  |
             本地 127.0.0.1 随机端口 + X-Toolbox-Token
                                  v
+-------------------------------------------------------------------+
| verge-toolbox (独立 Go Sidecar 二进制，零魔改官方 verge-mihomo)   |
|  1. 长期流量统计采集/持久化 (订阅 /connections + 按天存储)          |
|  2. 多源网络测速引擎 (复用 Bettbox speedtest.go，支持任意节点)       |
|  3. 单/批量连通性测试 (内置代理拨号，不切换全局节点)                |
|  4. IP 归属与风险评分缓存                                          |
+-------------------------------------------------------------------+
```

### 为什么不直接修改 `verge-mihomo` 内核？
- 保持 `verge-mihomo` 与官方上游完全一致，可以无痛跟进 Mihomo 官方内核安全更新和协议支持。
- 测速与批量连通性测试在 `verge-toolbox` 内部按需实例化节点拨号，**完全不切换主程序当前选中的全局/规则节点，不会打断正在进行的下载、SSH 或游戏连接**。
- 长期流量统计通过订阅原版内核的 WebSocket 接口进行增量聚合，按天持久化在独立目录中，重装或升级 Verge 不会丢失历史记录。

---

## 2. 本机实测环境与工具链清单（Windows x64）

以下为当前开发机实测通过的编译环境与路径信息（供排查与新设备对照）：

| 组件 | 实测版本 | 安装路径 / 来源 | 说明 |
| :--- | :--- | :--- | :--- |
| 操作系统 | Windows (x64) | — | PowerShell 5.1 默认执行策略会拦截 `.ps1`，命令行建议用 `pnpm.cmd` / `npm.cmd` |
| Git | `2.55.0.windows.3` | `C:\Program Files\Git\cmd\git.exe` | 已初始化当前外挂仓库，浅克隆上游到 `upstream/` 与 `.reference/` |
| Node.js | `v24.18.0` | `C:\Program Files\nodejs\node.exe` | 用于运行注入脚本、Vite 与前端构建 |
| pnpm | `12.29.0` | `%APPDATA%\npm\pnpm.cmd` | 通过 `npm.cmd install -g pnpm@12.29.0` 安装到用户目录（避免系统目录 EPERM） |
| Go | `1.27.5 windows/amd64` | `C:\Program Files\Go\bin\go.exe` | 通过 `winget install --id GoLang.Go -e` 安装，编译 `verge-toolbox` |
| Rust | `rustup 1.29.3` / `rustc 1.100.1` / `cargo 1.100.1` | `%USERPROFILE%\.cargo\bin\` | 通过 `winget install --id Rustlang.Rustup -e` 安装（满足 `Cargo.toml` 要求 `>= 1.100`） |
| MSVC & Windows SDK | VS 2026 BuildTools 18 (`MSVC 14.51.36231`) + Windows Kits `10.0.26100.0` | `C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools` | Rust 链接与 Tauri 编译必需 |
| 当前对齐上游版本 | `clash-verge-rev v2.6.0` | `upstream/clash-verge-rev` | `Bettbox` 参考源码位于 `.reference/Bettbox` (`main`) |

---

## 3. 换新设备从零部署全流程

在新 Windows 电脑上按以下 4 步即可恢复全部环境并直接编译：

### 第 1 步：安装基础工具链
在 PowerShell（普通权限即可）执行：

```powershell
winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements
winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
winget install --id GoLang.Go -e --accept-source-agreements --accept-package-agreements
winget install --id Rustlang.Rustup -e --accept-source-agreements --accept-package-agreements
# 安装 MSVC C++ 构建工具与 Windows SDK（若机器未安装 Visual Studio）
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

安装完成后**重开一个终端**，安装匹配版本的 `pnpm`：

```powershell
npm.cmd install -g pnpm@12.29.0
```

验证全部工具可用：

```powershell
git --version; node --version; pnpm.cmd --version; go version; rustc --version; cargo --version
```

### 第 2 步：拉取外挂仓库与上游源码
进入你的外挂仓库根目录后，浅克隆对应版本的上游仓库（`upstream/` 已被 `.gitignore` 忽略）：

```powershell
git clone --depth 1 --branch v2.6.0 https://github.com/clash-verge-rev/clash-verge-rev.git upstream/clash-verge-rev
# 如需对照 Bettbox 源码可额外克隆：
git clone --depth 1 --branch main https://github.com/appshubcc/Bettbox.git .reference/Bettbox
```

### 第 3 步：编译 Go Sidecar 并注入挂钩
```powershell
node scripts/apply-patch.mjs
```
> 该脚本会自动调用 `scripts/build-sidecar.mjs` 编译 `toolbox-core` 为 `verge-toolbox-x86_64-pc-windows-msvc.exe`，拷贝独立前后端文件到 `upstream/clash-verge-rev`，并幂等地打上挂载点。

### 第 4 步：安装依赖、拉取内核资源并运行 / 打包
```powershell
cd upstream/clash-verge-rev
pnpm.cmd install --frozen-lockfile
pnpm.cmd prebuild

# 本地开发模式热更新启动：
pnpm.cmd dev

# 或编译正式安装包（NSIS，位于 target/release/bundle/）：
pnpm.cmd build
```

> **实测构建提示**：
> - Windows PowerShell 下若策略禁用 `.ps1`，请始终使用 `pnpm.cmd` / `npm.cmd`。
> - `pnpm.cmd prebuild` 在 Windows 上结尾会尝试对服务文件执行 `chmod 755` 并打印 `'chmod' is not recognized` 警告，属于上游脚本逻辑，不影响构建结果（已实际生成文件）。
> - `src/custom/` 中 MUI v7 的布局/字重属性请优先写在 `sx={{ ... }}` 内，以通过 `tsrs -p . --noEmit` 严格检查；`src-tauri/src/custom_toolbox.rs` 严禁使用 `.unwrap()` / `.expect()`。

---

## 4. 仓库目录结构与挂载点索引

### 4.1 外挂仓库目录结构
```text
Clash_自修改/
├── GUIDE.md                         # 本指南（架构、环境、部署、升级全手册）
├── README.md                        # 简要说明与常用命令
├── .gitignore                       # 忽略 upstream/、.reference/、bin/、node_modules/
├── toolbox-core/                    # 独立 Go Sidecar 源码（v0.4.0）
│   ├── go.mod
│   ├── cmd/verge-toolbox/           # 命令行入口、动态端口握手与父进程守卫
│   └── internal/
│       ├── traffic/                 # 长期流量统计（WS 采集 + 按天 gzip 存储）
│       ├── nodeproxy/               # 通用节点解析与按节点独立拨号（TCP/UDP）
│       ├── speedtest/               # 网络测速引擎（Apple/Cloudflare/Ookla + H1/H2/H3）
│       ├── iprisk/                  # 出口 IP 归属与 Scamalytics 风险评分缓存
│       ├── connectivity/            # 19 平台单节点/批量多节点连通性检测
│       └── server/                  # 本地 HTTP/SSE 服务、CORS、Token 鉴权
├── .github/workflows/
│   └── build-verge.yml              # GitHub Actions 自动同步上游版本并打包
├── overlay/                         # 纯新增独立代码（直接覆盖进上游，无冲突）
│   ├── src/custom/
│   │   ├── api/toolbox.ts           # Tauri IPC 获取端口/Token + Fetch 封装
│   │   ├── i18n.ts                  # 独立中/繁/英词典（不改上游 locale json）
│   │   ├── navigation.tsx           # 新增侧边栏入口定义
│   │   ├── components/
│   │   │   ├── sidecar-status-banner.tsx
│   │   │   └── ip-risk-card.tsx     # 首页 IP 风险卡片
│   │   └── pages/
│   │       ├── speed-test.tsx       # 网络测速页
│   │       ├── traffic-stats.tsx    # 流量统计页
│   │       └── connectivity.tsx     # 连通性测试页
│   └── src-tauri/src/custom_toolbox.rs  # Rust Sidecar 管理器（无 unwrap，隐藏黑框）
├── scripts/
│   ├── build-sidecar.mjs            # 编译 Go Sidecar 为 Tauri target triple 二进制
│   ├── apply-patch.mjs              # 幂等注入脚本（支持重复执行）
│   └── reset-upstream.mjs           # 一键清理恢复上游干净 git 状态
├── upstream/clash-verge-rev/        # 上游源码工作目录（被 git 忽略）
└── .reference/Bettbox/              # Bettbox 参考源码（被 git 忽略）
```

### 4.2 对 Clash Verge Rev 上游的精确挂载点（仅 8 处）
所有注入点均带有 `[custom-toolbox]` 标记，以后增改挂载或手动排查时可直接按此表定位：

| 上游文件 | 修改内容 | 用途 |
| :--- | :--- | :--- |
| `src/services/i18n.ts` | 顶部引入并调用 `applyCustomTranslations` | 在切换语言与初始化时动态注入自定义译文，不改上游翻译 JSON |
| `src/pages/_navigation-meta.ts` | 新增 `speedtest`、`/speedtest` 与 `traffic`、`/traffic` | 声明两个独立导航元数据 |
| `src/pages/_navigation.tsx` | 插入 `...customNavEntries`，将 `unlock` 组件改为 `ConnectivityPage` | 注册侧边栏独立入口并升级连通性测试页 |
| `src/pages/home.tsx` | 将 `preloadIpInfoCard` 指向 `@/custom/components/ip-risk-card` | 挂载首页 IP 风险检测卡片 |
| `src-tauri/src/lib.rs` | 声明 `pub mod custom_toolbox;`、在 `resolve_setup_async()` 后启动、在 `RunEvent::Exit` 关闭 | 绑定 Sidecar 与主进程生命周期 |
| `src-tauri/src/ipc.rs` | 注册 `crate::custom_toolbox::get_custom_toolbox_info` | 前端获取端口与 Token 的唯一 Tauri IPC 命令 |
| `src-tauri/src/cmd/profile.rs` | 在 `patch_profiles_config` 成功后调用 `sync_context_async()` | 切换订阅配置时同步最新 Profile 名称给 Sidecar |
| `src-tauri/tauri.conf.json` | 在 `bundle.externalBin` 数组加入 `"sidecar/verge-toolbox"` | 打包安装包时自动打入 Sidecar 二进制 |

> **关键设计原则**：由于除 `get_custom_toolbox_info` 外的所有数据接口均通过 `verge-toolbox` 的本地 HTTP/SSE 提供，今后新增测速参数、流量维度或工具箱功能时，**不需要再修改 `ipc.rs` 或 Rust IPC 契约**。

---

## 5. Clash Verge Rev 上游升级同步指南

当 `clash-verge-rev` 发布新版本（例如 `v2.7.0`）时，按以下 4 步升级：

1. **清理或切换到新 Tag**：
   ```powershell
   # 先清理旧的注入改动
   node scripts/reset-upstream.mjs
   # 拉取并切换到新版本 Tag（如是浅克隆，直接重新浅克隆或 fetch tag）
   cd upstream/clash-verge-rev
   git fetch --depth 1 origin tag v2.7.0
   git checkout FETCH_HEAD
   cd ../..
   ```
2. **重新执行注入脚本**：
   ```powershell
   node scripts/apply-patch.mjs
   ```
   - 若上游未重构上述 8 处锚点，脚本会直接提示 `All hooks applied cleanly!`。
   - 若上游调整了某文件写法，`apply-patch.mjs` 会明确报错 `Anchor not found in <文件路径>`，此时打开对应文件查看新写法并更新 `scripts/apply-patch.mjs` 中对应的锚点字符串即可。
3. **快速校验注入完整性**：
   ```powershell
   git -C upstream/clash-verge-rev diff --stat
   cd upstream/clash-verge-rev
   pnpm.cmd install --frozen-lockfile
   pnpm.cmd prebuild
   pnpm.cmd web:build
   ```
4. **验证 Rust 与重新打包**：
   ```powershell
   cargo check --manifest-path src-tauri/Cargo.toml
   pnpm.cmd build
   ```

---

## 6. 持久化数据目录说明

`verge-toolbox` 的所有持久化数据（长期流量统计、测速历史、IP 风险缓存等）均独立保存在 Clash Verge 数据目录下的 `custom_toolbox` 子目录中：

- **开发版（`tauri dev`）**：`%APPDATA%\io.github.clash-verge-rev.clash-verge-rev.dev\custom_toolbox`
- **正式版（`tauri build` 安装包）**：`%APPDATA%\io.github.clash-verge-rev.clash-verge-rev\custom_toolbox`

其中长期流量统计存储在 `<custom_toolbox>/traffic_stats/` 下：
- `YYYY-MM-DD.json.gz`：按天 gzip 压缩存储的流量快照（含 24 小时分布、域名及子域名、进程、节点、配置、规则），单日自动限制超大条目以防膨胀；
- `settings.json`：记录开启状态、明细开关及保留天数（默认 90 天，可在界面设置为 `30 / 90 / 180 / 365` 天或 `0` 表示永久保留）。

网络测速数据存储在 `<custom_toolbox>/speedtest/` 下：
- `settings.json`：保存测速源（Apple / Cloudflare / Ookla）、传输协议（H2 / H3 / H1）、单向时长、多线程开关及首选 Ookla 节点；
- `history.json`：保留最近 100 条历史测速记录。

IP 风险评分缓存存储在 `<custom_toolbox>/ip_cache/` 下：
- `risk_<ip>.json`：按 IP 缓存 Scamalytics 风险评分与标记（24 小时 TTL，支持卡片弹窗内手动强制重测）。

> `verge-toolbox` 内嵌了与上游对齐的 `github.com/metacubex/mihomo v1.19.35` 拨号协议栈（约 45.0 MB，安装包压缩后约 15 MB），因此可以在不切换 Verge 主程序全局代理的前提下独立完成任意节点测速与批量连通性检测。

> 升级、卸载重装或通过 `reset-upstream.mjs` 切换代码版本**不会删掉该目录**。换新电脑时直接打包备份此 `custom_toolbox` 文件夹即可迁移全部历史流量与测速记录。

---

## 7. GitHub Actions 自动同步上游构建

仓库已内置 [.github/workflows/build-verge.yml](./.github/workflows/build-verge.yml)，支持三种触发方式：
- **定时自动检查**：每 6 小时（`0 */6 * * *`）自动检测 `clash-verge-rev` 最新 Release Tag，若对应的 `<upstream>-bettbox.<VERSION>` Release 尚未发布则自动拉取、注入并打包发布；
- **推送触发**：当本仓库 `main` 分支的 `VERSION`、`overlay/**`、`toolbox-core/**`、`scripts/**` 或工作流文件更新时自动重新构建；
- **手动触发**：在 GitHub 仓库 Actions 页面运行 `Build Clash Verge Rev (Bettbox Enhanced)`，留空 `verge_tag` 自动拉取上游最新 Release Tag（也可填入指定版本号如 `v2.6.0`），并支持勾选 `force_rebuild` 强制重编覆盖。

构建产物版本号与 GitHub Release Tag 格式统一为 `v<upstream>-bettbox.<VERSION>`（例如 `v2.6.0-bettbox.0.4.0`，由根目录 `VERSION` 文件控制），自动上传 Windows x64 NSIS `.exe` 安装包与 `SHA256SUMS.txt` 至 GitHub Releases。

---

## 8. 移植路线图与当前进度

| 阶段 | 目标内容 | 状态 |
| :--- | :--- | :--- |
| **阶段 1** | 本机环境搭建、外挂仓库骨架、`verge-toolbox` Go Sidecar 基座、`apply-patch.mjs` 注入脚本、文档 `GUIDE.md` | **已完成** |
| **阶段 2** | 长期流量统计全量移植（`/connections` WS 增量采集、按天持久化、自定义保留天数、域名/子域名/进程/节点/配置/规则多维排行与趋势图） | **已完成** |
| **阶段 3** | 网络测速全量移植（复用 Bettbox `speedtest.go`、不切全局指定任意节点、Apple/Cloudflare/Ookla、H1/H2/H3、负载延迟、实时曲线与历史） | **已完成** |
| **阶段 4** | 连通性测试增强版（19 平台单节点/批量多节点并发矩阵）+ 首页 IP 风险检测卡片（Scamalytics 评分+隐私打码）+ GitHub Actions 自动打包 | **已完成（全 5 包 Go 单测、`v0.4.0` 冒烟、`web:build`、`cargo check` 全通过）** |
