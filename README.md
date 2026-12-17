# Clash Verge Rev × Bettbox 能力移植工程

将 Bettbox 的核心网络工具能力以**独立外挂 + Go Sidecar (`verge-toolbox`)** 形态无侵入集成进 **Clash Verge Rev**（对上游仅修改 8 个挂载点），同时保留零魔改 `verge-mihomo` 与一键跟随上游升级的能力。

## 已移植功能清单

- **长期流量统计**（独立侧边栏入口 `/traffic`）：持续订阅 `/connections` 按天 gzip 持久化存储（支持 30 / 90 / 180 / 365 天或永久保留），提供日 / 周 / 月趋势柱状图、环形概览以及**域名（支持子域名下钻）、进程、节点、配置、规则**五大维度排行与搜索。
- **多源网络测速**（独立侧边栏入口 `/speedtest`）：支持不切换全局节点直接指定任意出站节点测速，内置 Apple / Cloudflare / Ookla 三测速源、HTTP/1.1 & H2 & H3(QUIC) 自动回退、空载延迟、抖动、负载延迟、RPM、实时波形与历史记录。
- **连通性测试**（升级原 `/unlock` 入口）：覆盖 19 个 AI / 流媒体 / 常用服务 / 国内与港澳台平台，支持单节点流式检测、单平台独立重测，以及**多节点并发批量矩阵测试**。
- **首页 IP 风险检测**：首页卡片展示出口 IP、地区、ASN/ISP、一键隐私打码及 Scamalytics 风险评分（含 Proxy/VPN/机房/Tor 标记与 24 小时本地缓存）。
- **自动化同步构建**：提供 [build-verge.yml](./.github/workflows/build-verge.yml) 每 6 小时自动检测上游最新 Release、注入并发布带有 `v<upstream>-bettbox.<VERSION>` 版本号（由根目录 [VERSION](./VERSION) 控制）的 GitHub Release 安装包。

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
