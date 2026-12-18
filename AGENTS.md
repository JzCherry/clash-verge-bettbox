# 项目开发与发布规范（Agent 自动读取）

本项目是 **Clash Verge Rev × Bettbox 能力移植工程**，采用「独立外挂（`overlay/`）+ Go Sidecar（`toolbox-core/`）+ 幂等注入脚本（`scripts/`）」架构。

## 1. 版本号提升与自动编译发布规范（强制）

- 根目录的 `VERSION` 文件控制 **ClashBox** 衍生构建版本号（GitHub Release Tag 格式为 `v<upstream>-<VERSION>`，如 `v2.6.0-beta.5`，Release 标题为 `ClashBox 2.6.0 beta 5`）。
- `.github/workflows/build-verge.yml` 在推送到 `main` 时会先检查目标 Release Tag 是否已存在；**若未递增 `VERSION`，CI 会直接跳过编译与发布**。
- **强制要求**：只要本次改动涉及以下任一目录/文件，在提交并推送到 `main` 之前，**必须递增根目录 `VERSION` 文件的版本号**（同时重新运行 `node scripts/apply-patch.mjs` 使本地 Sidecar 版本号同步）：
  - `overlay/**`
  - `toolbox-core/**`
  - `scripts/**`
  - `.github/workflows/build-verge.yml`
- **版本号递增约定**：
  - 每次变更递增值序号，例如 `beta.5` → `beta.6`（若切换通道可使用 `rc.1` 等）
- 若仅修改纯文档（如 `README.md`、`GUIDE.md`、`AGENTS.md`）且用户未要求重新发版，则不递增 `VERSION`。

## 2. 目录边界与开发约定

- **禁止直接手改 `upstream/clash-verge-rev/`**：所有前端改动写入 `overlay/src/custom/`，Tauri 胶水写入 `overlay/src-tauri/src/`，对上游的最小挂载点通过 `scripts/apply-patch.mjs` 注入。
- **Go Sidecar（`toolbox-core/`）安全约定**：在 Windows 平台避免引入易触发杀软启发式误报的 Win32 API 组合（如 `GetDC` + `GetDIBits`）或不必要的 `os/exec` 依赖；优先使用纯 Go 标准库实现。

## 3. 改动后验证清单

1. Go 单元测试：在 `toolbox-core/` 下运行相关包的 `go test`（Go 临时编译目录已通过 `GOTMPDIR` 固定至项目根目录 `.tmp/go/`，`scripts/build-sidecar.mjs` 也会自动注入该目录，本机可通过 `go env -w` 持久化）
2. 构建 Sidecar 并同步补丁：`node scripts/apply-patch.mjs`
3. 前端类型检查：在 `upstream/clash-verge-rev/` 下运行 `pnpm.cmd exec tsc --noEmit`
4. 提交推送前检查 `VERSION` 是否已按规则递增（如涉及代码改动）
