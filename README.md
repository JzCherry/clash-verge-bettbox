# ClashBox（Clash Verge Rev × Bettbox 能力移植版）

> **非官方衍生构建声明**：本项目是基于 [Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev) 的第三方非官方修改与扩展构建，融合/移植了源自 [Bettbox](https://github.com/appshubcc/Bettbox) 的部分网络工具能力。本项目与 Clash Verge Rev、Bettbox 及 Mihomo 官方无隶属或背书关系；由本构建产生的问题请在本仓库提交 Issue，勿向上游官方反馈。

将 Bettbox 的核心网络工具能力以**独立外挂 + Go Sidecar (`verge-toolbox`)** 形态无侵入集成进 **Clash Verge Rev**（对上游仅做最小化挂载点注入），同时保留零魔改 `verge-mihomo` 与一键跟随上游升级的能力。

## 已移植功能清单

- **长期流量统计**（独立侧边栏入口 `/traffic`）：持续订阅 `/connections` 按天 gzip 持久化存储（支持 30 / 90 / 180 / 365 天或永久保留），提供日 / 周 / 月趋势柱状图、环形概览以及**域名（支持子域名下钻）、进程、节点、配置、规则**五大维度排行与搜索。
- **多源网络测速**（独立侧边栏入口 `/speedtest`）：支持不切换全局节点直接指定任意出站节点测速，内置 Apple / Cloudflare / Ookla 三测速源、HTTP/1.1 & H2 & H3(QUIC) 自动回退、空载延迟、抖动、负载延迟、RPM、实时波形与历史记录。
- **连通性测试**（升级原 `/unlock` 入口）：覆盖 19 个 AI / 流媒体 / 常用服务 / 国内与港澳台平台，支持单节点流式检测、单平台独立重测，以及**多节点并发批量矩阵测试**。
- **首页 IP 风险检测**：首页卡片展示出口 IP、地区、ASN/ISP、一键隐私打码及 Scamalytics 风险评分（含 Proxy/VPN/机房/Tor 标记与 24 小时本地缓存）。
- **双通道应用更新检查**：在「设置 → Verge 高级设置」中支持自由切换 **修改版（直连本仓库）** 与 **官方原版（上游 Clash Verge Rev）** 更新来源；修改版支持应用内镜像加速下载、SHA-256 自动校验与原地覆盖升级，更新弹窗直接展示置顶的版本更新说明（与 GitHub Release 同步）。
- **自动化同步构建**：提供 [build-verge.yml](./.github/workflows/build-verge.yml) 每 6 小时自动检测上游最新 Release、注入并发布带有 `v<upstream>-<VERSION>` 版本号（如 `v2.6.0-beta.6`，由根目录 [VERSION](./VERSION) 控制）的 **ClashBox** GitHub Release 安装包；更新说明统一在根目录 [CHANGELOG.md](./CHANGELOG.md) 维护，发版时自动置顶同步至 GitHub Release 页面与应用内更新弹窗。

完整架构说明、本机实测环境记录、换新设备从零部署步骤与上游升级指南请查阅：
👉 **[GUIDE.md](./GUIDE.md)**

## 常用命令速查

```powershell
# 1. 仅编译 Go Sidecar（输出至 toolbox-core/bin/）
node scripts/build-sidecar.mjs

# 2. 编译 Sidecar 并注入 overlay 到 upstream/clash-verge-rev（幂等可重复运行）
node scripts/apply-patch.mjs

# 3. 还原 upstream/clash-verge-rev 到干净的上游状态
node scripts/reset-upstream.mjs

# 4. 启动本地开发模式 / 打包（在 upstream/clash-verge-rev 下）
pnpm.cmd dev
pnpm.cmd build
```

## 开源协议与版权声明

- 本仓库及其衍生构建产物遵循 **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)** 开源协议分发。
- 本项目基于并整合/借鉴了以下上游开源项目的代码与能力，特此保留并致谢其原版权与协议声明：
  - **[clash-verge-rev/clash-verge-rev](https://github.com/clash-verge-rev/clash-verge-rev)** — `GPL-3.0-only`
  - **[appshubcc/Bettbox](https://github.com/appshubcc/Bettbox)** — `GPL-3.0`
  - **[MetaCubeX/mihomo](https://github.com/MetaCubeX/mihomo)** — `GPL-3.0`
- **对应源码与修改记录（GPL-3.0 第 5、6 条）**：本仓库完整公开所有外挂前端模块（`overlay/`）、Go Sidecar 源码（`toolbox-core/`）及补丁注入脚本（`scripts/apply-patch.mjs`），并在每次 GitHub Release 中标注所基于的上游 Clash Verge Rev 精确版本 Tag 及本仓库对应提交记录。
- **商标与第三方标识说明**：`Clash Verge Rev`、`Bettbox` 及连通性检测界面中展示的各第三方平台名称与图标，其版权与商标均归各自权利人所有，仅作功能标识用途。
