import type { i18n as I18nInstance } from 'i18next'
import { useTranslation } from 'react-i18next'

export interface CustomMessages {
  nav: {
    speedtest: string
    traffic: string
    connectivity: string
  }
  status: {
    connected: string
    connecting: string
    disconnected: string
    port: string
    dataDir: string
    profile: string
    version: string
    refresh: string
    stageHint: string
  }
  speedtest: {
    title: string
    subtitle: string
    plannedFeatures: string
    start: string
    again: string
    stop: string
    connecting: string
    latencyPhase: string
    packetLossPhase: string
    downloadPhase: string
    uploadPhase: string
    donePhase: string
    download: string
    upload: string
    peak: string
    average: string
    downloadPeak: string
    uploadPeak: string
    outboundDefaultSelectedFmt: string
    latency: string
    jitter: string
    packetLoss: string
    loadedLatency: string
    rpmAndTraffic: string
    outboundLabel: string
    outboundDefault: string
    outboundDirect: string
    outboundSelectTitle: string
    outboundSearchPlaceholder: string
    quickOutboundsLabel: string
    outboundNoMatch: string
    groupsLabel: string
    nodesLabel: string
    coreStoppedTip: string
    providerLabel: string
    protocolLabel: string
    durationLabel: string
    multiThread: string
    multiThreadDesc: string
    packetLossSetting: string
    packetLossSettingDesc: string
    plTitle: string
    plSubtitle: string
    plStart: string
    plAgain: string
    plStop: string
    plProbing: string
    plConnecting: string
    plPresetQuick: string
    plPresetStandard: string
    plPresetDeep: string
    plTargetAuto: string
    plTargetCloudflare: string
    plTargetGoogle: string
    plTargetMiWiFi: string
    plModeUDP: string
    plModeHTTPFallback: string
    plFallbackUnsupportedTip: string
    plFallbackUnreachableTip: string
    plLossRate: string
    plSentLostFmt: string
    plOutOfOrder: string
    plAvgRtt: string
    plMinMaxFmt: string
    plP95Rtt: string
    plP95Desc: string
    plJitter: string
    plJitterDesc: string
    plTimelineTitle: string
    plLegendOk: string
    plLegendHigh: string
    plLegendOoo: string
    plLegendLost: string
    plGradeExcellent: string
    plGradeGood: string
    plGradeFair: string
    plGradePoor: string
    plIdleHint: string
    plBusyTip: string
    plPacketOk: string
    plPacketHigh: string
    plPacketLost: string
    plPacketOoo: string
    plPacketPending: string
    deviceNameLabel: string
    deviceNamePlaceholder: string
    deviceNameSave: string
    syncTitle: string
    syncConfigured: string
    syncUnconfigured: string
    syncAutoLabel: string
    syncAutoDesc: string
    syncNow: string
    syncing: string
    syncSuccessFmt: string
    syncLastTime: string
    syncAllDevices: string
    historyTabSpeed: string
    historyTabLoss: string
    historyLossEmpty: string
    monTitle: string
    monSubtitle: string
    monRunning: string
    monPaused: string
    monEnable: string
    monProbeNow: string
    monClear: string
    monClearConfirm: string
    monModePeriodic: string
    monModeContinuous: string
    monIntervalFmt: string
    monEverySecFmt: string
    monTargetNode: string
    monTargetFollow: string
    monCompareDirect: string
    monBurstVerify: string
    monRange1h: string
    monRange6h: string
    monRange24h: string
    monRange7d: string
    monAvgLoss: string
    monPeakLoss: string
    monAlerts: string
    monAvgRtt: string
    monDirectVsFmt: string
    monEmpty: string
    monLegendLoss: string
    monLegendDirect: string
    monLegendRtt: string
    monLegendP95: string
    monLegendDirectRtt: string
    monBurstTag: string
    monThresholdLabel: string
    monThresholdFmt: string
    monSelectedCountFmt: string
    monNodesDialogTitle: string
    monNodesDialogHint: string
    monNodesFollowDesc: string
    monNodesMaxFmt: string
    monNodesAllCompareFmt: string
    monNodesClear: string
    monNodesApply: string
    monCoverageFmt: string
    monGapBadge: string
    monGapTooltipFmt: string
    monScaleProxyFirst: string
    monScaleFull: string
    monStripTitle: string
    monStripOk: string
    monStripWarn: string
    monStripAlert: string
    monStripEmpty: string
    monTrackLossTitle: string
    monTrackRttTitle: string
    monRangeLabelFmt: string
    monClampedHintFmt: string
    monRttSpanFmt: string
    monAvgP95Fmt: string
    monDiagBoth: string
    monDiagProxyOnly: string
    monDiagDirectOnly: string
    monDiagMild: string
    monDiagHealthy: string
    monTooltipAvg: string
    monTooltipP95: string
    monTooltipJitter: string
    monTooltipDirect: string
    monTooltipProxyLoss: string
    monTooltipDirectLoss: string
    monTooltipOooFmt: string
    monTooltipHint: string
    monProtoLabel: string
    monProtoUDP: string
    monProtoHTTP: string
    monHttpTargetCustom: string
    monHttpUrlPlaceholder: string
    monHttpUrlApply: string
    monPathHintFmt: string
    monTooltipTarget: string
    monStateOk: string
    monStateMild: string
    monStateWarn: string
    monStateSevere: string
    monStateDown: string
    monZoomIn: string
    monZoomOut: string
    monZoomReset: string
    monWheelZoomTip: string
    monZoomSelectionFmt: string
    monZoomBadge: string
    monHeightSmart: string
    monHeightLinear: string
    monBucketMergedFmt: string
    monZoomExpandHint: string
    monRttToggleShow: string
    monRttToggleHide: string
    monDrilldownTip: string
    monDirectLaneTitle: string
    monMinimapHint: string
    monMergedBadge: string
    monPeakShortFmt: string
    monPeakAvgLabel: string
    settingsTitle: string
    historyTitle: string
    historyEmpty: string
    clearHistory: string
    clearHistoryConfirm: string
    serverSelectTitle: string
    serverAuto: string
    serverSearchPlaceholder: string
    serverRefresh: string
    liveCurveTitle: string
    fallbackHint: string
    errRejected: string
    errBlocked: string
    errTimeout: string
    errUnavailable: string
    errCancelled: string
    credit: string
    close: string
    cancel: string
    confirm: string
    secondsFmt: string
    threadsFmt: string
  }
  traffic: {
    title: string
    subtitle: string
    plannedFeatures: string
    day: string
    week: string
    month: string
    today: string
    upload: string
    download: string
    total: string
    proxyTraffic: string
    directTraffic: string
    trendTitle: string
    trendHourly: string
    trendDaily: string
    trendClickHint: string
    rankTitle: string
    searchPlaceholder: string
    hosts: string
    processes: string
    nodes: string
    profiles: string
    rules: string
    hits: string
    totalHits: string
    peakLabel: string
    emptyData: string
    disabledTip: string
    enableNow: string
    sinceLabel: string
    hostDetailTitle: string
    subdomains: string
    noSubdomains: string
    settingsTitle: string
    enableStats: string
    enableStatsDesc: string
    enableDetail: string
    enableDetailDesc: string
    retentionLabel: string
    retentionPermanent: string
    retentionDaysFmt: string
    storageDir: string
    storageDays: string
    storageSize: string
    wsConnected: string
    wsDisconnected: string
    flushNow: string
    flushDone: string
    clearAll: string
    clearConfirmTitle: string
    clearConfirmDesc: string
    cancel: string
    confirm: string
    close: string
    liveBadge: string
    unknownProfile: string
  }
  connectivity: {
    title: string
    subtitle: string
    plannedFeatures: string
    singleTab: string
    batchTab: string
    startCheck: string
    stopCheck: string
    retestOne: string
    allCategories: string
    catAI: string
    catStreaming: string
    catService: string
    catCNHK: string
    statusPending: string
    statusUnlocked: string
    statusOriginals: string
    statusRestricted: string
    statusUnsupported: string
    statusFailed: string
    batchSetupBtn: string
    batchStartBtn: string
    batchOnlyUnlocked: string
    batchEmpty: string
    batchSelectTitle: string
    batchNodesLabel: string
    batchPlatformsLabel: string
    batchSelectGroup: string
    batchSelectAll: string
    batchClearAll: string
    batchSearchPlaceholder: string
    batchOnlySelected: string
    batchNoMatchingNodes: string
    batchNoNodes: string
    batchSelectedNodesUnit: string
    batchSelectedPlatformsUnit: string
    batchNodeCol: string
    passRate: string
    passedCount: string
    totalPassed: string
    sortBy: string
    sortDefault: string
    sortName: string
    sortLatency: string
    sortStatus: string
    sortDesc: string
    sortAsc: string
    sortReset: string
    sortMultiHint: string
    sortByPlatformsToggle: string
    latencyLabel: string
    summaryTitle: string
    manageTargetsBtn: string
    manageTargetsTitle: string
    manageTargetsEnabledSummary: string
    manageTargetsEnableAll: string
    manageTargetsDisableAll: string
    manageTargetsResetDefault: string
    manageTargetsResetConfirm: string
    manageTargetsAddBtn: string
    manageTargetsAddTitle: string
    manageTargetsNameLabel: string
    manageTargetsNamePlaceholder: string
    manageTargetsUrlLabel: string
    manageTargetsUrlPlaceholder: string
    manageTargetsCategoryLabel: string
    manageTargetsBuiltinTag: string
    manageTargetsCustomTag: string
    manageTargetsMoveUp: string
    manageTargetsMoveDown: string
    manageTargetsEdit: string
    manageTargetsDelete: string
    manageTargetsDragHint: string
    manageTargetsEmpty: string
    manageTargetsNoEnabledTip: string
    manageTargetsInvalidUrl: string
    manageTargetsSave: string
    manageTargetsCancel: string
    close: string
    confirm: string
  }
  ipRisk: {
    badgeReady: string
    badgePending: string
    hint: string
    title: string
    refresh: string
    privacyToggle: string
    protectedMode: string
    riskScore: string
    riskChecking: string
    riskUnavailable: string
    riskLow: string
    riskMedium: string
    riskHigh: string
    riskVeryHigh: string
    riskAlertEnable: string
    riskDetailTitle: string
    forceRecheck: string
    cachedTag: string
    freshTag: string
    tagProxy: string
    tagVPN: string
    tagDatacenter: string
    tagTor: string
    tagClean: string
    asnLabel: string
    ispLabel: string
    locationLabel: string
    sourceLabel: string
    copyIp: string
    copied: string
  }
  updater: {
    channelLabel: string
    channelTooltip: string
    channelCustom: string
    channelUpstream: string
    switchedToCustom: string
    switchedToUpstream: string
    badgeCustom: string
    badgeUpstream: string
    upstreamOverwriteWarning: string
    installerLaunched: string
    manualDownloadTip: string
  }
}

const ZH_CN: CustomMessages = {
  nav: {
    speedtest: '测 速',
    traffic: '统 计',
    connectivity: '检 测',
  },
  status: {
    connected: 'verge-toolbox 引擎已连接',
    connecting: '正在连接 verge-toolbox 引擎...',
    disconnected: 'verge-toolbox 引擎未就绪',
    port: '本地端口',
    dataDir: '数据目录',
    profile: '当前配置',
    version: '引擎版本',
    refresh: '刷新状态',
    stageHint: '当前为阶段 1 引擎基座联调视图，完整模块将在后续阶段接入。',
  },
  speedtest: {
    title: '网络测速',
    subtitle: '复刻 Bettbox 多源吞吐量测速引擎（支持任意指定节点）',
    plannedFeatures: '支持 Apple / Cloudflare / Ookla、H1/H2/H3(QUIC)、空载与负载延迟测试。',
    start: '开始测速',
    again: '重新测速',
    stop: '停止测速',
    connecting: '连接测速服务器',
    latencyPhase: '测试延迟',
    packetLossPhase: '检测丢包',
    downloadPhase: '下载测速',
    uploadPhase: '上传测速',
    donePhase: '测速完成',
    download: '下载速率',
    upload: '上传速率',
    peak: '峰值',
    average: '均值',
    downloadPeak: '下载峰值',
    uploadPeak: '上传峰值',
    outboundDefaultSelectedFmt: '跟随规则（节点选择）',
    latency: '空载延迟',
    jitter: '网络抖动',
    packetLoss: '丢包率',
    loadedLatency: '负载延迟',
    rpmAndTraffic: '响应 / 流量',
    outboundLabel: '测速出站',
    outboundDefault: '跟随规则（默认出口）',
    outboundDirect: '本机直连（DIRECT）',
    outboundSelectTitle: '选择测速出站节点',
    outboundSearchPlaceholder: '搜索策略组或节点名称...',
    quickOutboundsLabel: '快捷出口',
    outboundNoMatch: '没有匹配的策略组或节点',
    groupsLabel: '策略组',
    nodesLabel: '节点列表',
    coreStoppedTip: '内核未运行，当前将直接直连测速',
    providerLabel: '测速源',
    protocolLabel: '传输协议',
    durationLabel: '单向时长',
    multiThread: '多线程并发测试',
    multiThreadDesc: '开启后使用 8 线程并发压测带宽，关闭则单线程测试',
    packetLossSetting: '测速时附带丢包检测',
    packetLossSettingDesc: '在延迟测试后顺带发送 20 个探测包估算当前出站丢包率（约 1.5 秒）',
    plTitle: '丢包检测',
    plSubtitle: '基于 UDP STUN 零重传探测，自动兼容 HTTP 降级',
    plStart: '开始检测',
    plAgain: '重新检测',
    plStop: '停止检测',
    plProbing: '探测中',
    plConnecting: '预检节点中',
    plPresetQuick: '30 包',
    plPresetStandard: '50 包',
    plPresetDeep: '100 包',
    plTargetAuto: '自动优选',
    plTargetCloudflare: 'Cloudflare',
    plTargetGoogle: 'Google',
    plTargetMiWiFi: '小米 (直连)',
    plModeUDP: 'UDP · STUN',
    plModeHTTPFallback: 'HTTP 降级',
    plFallbackUnsupportedTip: '当前出站不支持 UDP 转发，已自动降级为 HTTP 连续探活（受 TCP 重传影响）。',
    plFallbackUnreachableTip: '所有 STUN 目标无 UDP 响应，节点可能关闭了 UDP 转发，已自动降级为 HTTP 探测。',
    plLossRate: '丢包率',
    plSentLostFmt: '收 {rx} / 发 {tx} · 丢 {lost}',
    plOutOfOrder: '乱序 {n}',
    plAvgRtt: '平均延迟',
    plMinMaxFmt: '最小 {min} · 最大 {max} ms',
    plP95Rtt: 'P95 延迟',
    plP95Desc: '95% 分位响应时间',
    plJitter: '网络抖动',
    plJitterDesc: '相邻包延迟波动均值',
    plTimelineTitle: '逐包状态时间线',
    plLegendOk: '正常',
    plLegendHigh: '高延迟',
    plLegendOoo: '乱序',
    plLegendLost: '丢包',
    plGradeExcellent: '极佳',
    plGradeGood: '良好',
    plGradeFair: '一般',
    plGradePoor: '较差',
    plIdleHint: '共享上方所选出站节点，点击「开始检测」发起低流量逐包丢包测试（50 包仅约 2 KB）。',
    plBusyTip: '带宽测速进行中，完成后再检测丢包结果更准确',
    plPacketOk: '正常',
    plPacketHigh: '高延迟',
    plPacketLost: '丢包超时',
    plPacketOoo: '乱序到达',
    plPacketPending: '等待中',
    deviceNameLabel: '设备名称（用于历史记录与多端同步）',
    deviceNamePlaceholder: '默认使用系统主机名',
    deviceNameSave: '保存',
    syncTitle: 'WebDAV 同步（复用 Clash Verge 配置）',
    syncConfigured: '已连接 WebDAV',
    syncUnconfigured: '未检测到 WebDAV 配置，请先在「设置 → 备份」中配置',
    syncAutoLabel: '测速 / 丢包完成后自动同步',
    syncAutoDesc: '将测速历史、丢包历史与 24h 监控记录合并同步至独立目录 clashbox-toolbox/',
    syncNow: '立即同步',
    syncing: '同步中...',
    syncSuccessFmt: '同步成功：测速 {st} · 丢包 {pl} · 监控 {mon}',
    syncLastTime: '上次同步',
    syncAllDevices: '全部设备',
    historyTabSpeed: '带宽测速',
    historyTabLoss: '丢包检测',
    historyLossEmpty: '暂无丢包检测记录',
    monTitle: '24 小时丢包监控',
    monSubtitle: '自动记录全天丢包与延迟变化趋势，定位晚高峰波动',
    monRunning: '监控中',
    monPaused: '已暂停',
    monEnable: '开启监控',
    monProbeNow: '立即采样',
    monClear: '清空监控数据',
    monClearConfirm: '确定清空本地保存的全部丢包监控样本吗？',
    monModePeriodic: '定时巡检',
    monModeContinuous: '连续无盲区',
    monIntervalFmt: '每 {n} 分钟',
    monEverySecFmt: '每 {n} 秒',
    monTargetNode: '监控节点',
    monTargetFollow: '跟随默认策略组',
    monCompareDirect: '国内直连对照',
    monBurstVerify: '异常复核',
    monRange1h: '1 小时',
    monRange6h: '6 小时',
    monRange24h: '24 小时',
    monRange7d: '7 天',
    monAvgLoss: '平均丢包',
    monPeakLoss: '峰值丢包',
    monAlerts: '异常次数',
    monAvgRtt: '平均延迟',
    monDirectVsFmt: '国内直连 {d}%',
    monEmpty: '暂无监控数据。开启监控后会自动采样（也可点击「立即采样」立刻生成一点）。',
    monLegendLoss: '代理丢包',
    monLegendDirect: '国内直连',
    monLegendRtt: '平均延迟',
    monLegendP95: 'P95 延迟',
    monLegendDirectRtt: '直连延迟',
    monBurstTag: '复核确认',
    monThresholdLabel: '告警阈值',
    monThresholdFmt: '阈值 {n}%',
    monSelectedCountFmt: '已选 {n} 个节点',
    monNodesDialogTitle: '选择监控节点（可多选）',
    monNodesDialogHint: '最多同时监控 {n} 个节点或策略组；整轮仅执行一次国内直连对照，共享至各节点样本。',
    monNodesFollowDesc: '不锁定具体节点，始终随系统默认策略组切换',
    monNodesMaxFmt: '最多可同时选择 {n} 个监控目标',
    monNodesAllCompareFmt: '全部对比 ({n})',
    monNodesClear: '清空选择',
    monNodesApply: '应用',
    monCoverageFmt: '共 {n} 次采样 · 覆盖 {start} – {end}（{dur}）',
    monGapBadge: '含中断留白',
    monGapTooltipFmt: '监控中断 · 无采样数据（{dur}）',
    monScaleProxyFirst: '代理优先',
    monScaleFull: '全量缩放',
    monStripTitle: '时段状态概览',
    monStripOk: '正常',
    monStripWarn: '轻微',
    monStripAlert: '告警',
    monStripEmpty: '无数据',
    monTrackLossTitle: '丢包率对比（%）',
    monTrackRttTitle: '延迟与抖动趋势（ms · 自适应区间）',
    monRangeLabelFmt: '量程 0–{max}% · 阈值 {th}%',
    monClampedHintFmt: '量程 0–{max}% · 直连最高 {d}% 已顶边标注',
    monRttSpanFmt: '区间 {min}–{max} ms',
    monAvgP95Fmt: 'P95 均值 {p} ms',
    monDiagBoth: '代理与国内直连同步丢包 · 疑似本地网络波动',
    monDiagProxyOnly: '仅代理丢包 · 疑似节点或跨境线路拥堵',
    monDiagDirectOnly: '国内直连丢包而代理稳定 · 疑似本地至国内目标波动',
    monDiagMild: '代理轻微波动（未达告警阈值）',
    monDiagHealthy: '链路健康 · 无明显丢包波动',
    monTooltipAvg: '平均',
    monTooltipP95: 'P95',
    monTooltipJitter: '抖动',
    monTooltipDirect: '直连',
    monTooltipProxyLoss: '代理丢包',
    monTooltipDirectLoss: '国内直连',
    monTooltipOooFmt: '乱序 {n}',
    monTooltipHint: '拖拽框选放大查看细节 · 缩略条可拖曳/缩放选区 · Ctrl+滚轮缩放 · Shift+拖拽平移 · 双击复位',
    monProtoLabel: '探测协议',
    monProtoUDP: 'UDP (STUN)',
    monProtoHTTP: 'HTTPS (国外网站)',
    monHttpTargetCustom: '自定义 URL',
    monHttpUrlPlaceholder: '输入 https://... 探测地址',
    monHttpUrlApply: '应用',
    monPathHintFmt: '链路：本机 → 代理节点 → {t} → 返程',
    monTooltipTarget: '探测目标',
    monStateOk: '0% 正常',
    monStateMild: '≤{th}% 轻微',
    monStateWarn: '≤20% 偏高',
    monStateSevere: '>20% 严重',
    monStateDown: '100% 断连',
    monZoomIn: '放大',
    monZoomOut: '缩小',
    monZoomReset: '复位全景',
    monWheelZoomTip: '切换滚轮缩放模式（默认按住 Ctrl+滚轮缩放）',
    monZoomSelectionFmt: '选区 {start} – {end}（{dur}）',
    monZoomBadge: '选区',
    monHeightSmart: '智能高度',
    monHeightLinear: '线性',
    monBucketMergedFmt: '每柱聚合 ≤{n} 点（峰值保真）',
    monZoomExpandHint: '拖选此区域可放大查看逐点明细',
    monRttToggleShow: '展开延迟',
    monRttToggleHide: '收起延迟',
    monDrilldownTip: '点击进入单节点精查视图',
    monDirectLaneTitle: '国内直连基线',
    monMinimapHint: '拖拽框选 / 移动选区 / 拖动手柄调整范围 / 双击复位',
    monMergedBadge: '聚合',
    monPeakShortFmt: '峰值 {p}%',
    monPeakAvgLabel: '峰值/均值',
    settingsTitle: '测速设置',
    historyTitle: '测速记录',
    historyEmpty: '暂无测速记录',
    clearHistory: '清空记录',
    clearHistoryConfirm: '确定清空全部测速历史记录吗？',
    serverSelectTitle: '测速服务器（Ookla）',
    serverAuto: '自动优选最低延迟节点',
    serverSearchPlaceholder: '输入城市或运营商关键词筛选...',
    serverRefresh: '测延迟刷新',
    liveCurveTitle: '实时速率曲线',
    fallbackHint: '已自动降级协议',
    errRejected: '测速请求被分流规则拦截（REJECT），请切换出站节点后重试。',
    errBlocked: '测速服务不可用或被当前节点屏蔽，可尝试更换测速源或节点。',
    errTimeout: '连接测速服务器超时，请检查网络或更换节点。',
    errUnavailable: '无法连接到测速服务或节点拨号失败。',
    errCancelled: '测速已手动中止。',
    credit: '测速源由公开第三方 Apple、Cloudflare 与 Speedtest by Ookla 提供。',
    close: '关闭',
    cancel: '取消',
    confirm: '确认',
    secondsFmt: '秒',
    threadsFmt: '线程',
  },
  traffic: {
    title: '流量统计',
    subtitle: '复刻 Bettbox 长期持久化流量统计引擎',
    plannedFeatures: '按天持久化存储域名、进程、节点、配置与规则五维流量统计。',
    day: '日',
    week: '周',
    month: '月',
    today: '回到今天',
    upload: '上传',
    download: '下载',
    total: '总流量',
    proxyTraffic: '代理流量',
    directTraffic: '直连流量',
    trendTitle: '流量趋势',
    trendHourly: '24 小时分布',
    trendDaily: '每日趋势',
    trendClickHint: '点击柱状条可下钻查看该日明细',
    rankTitle: '流量排行',
    searchPlaceholder: '搜索域名、进程、节点、配置或规则...',
    hosts: '域名',
    processes: '进程',
    nodes: '节点',
    profiles: '配置',
    rules: '规则',
    hits: '次命中',
    totalHits: '规则总命中',
    peakLabel: '峰值',
    emptyData: '该时间段内暂无流量记录',
    disabledTip: '流量统计当前已关闭，开启后将自动记录历史流量明细。',
    enableNow: '立即开启',
    sinceLabel: '统计起始于',
    hostDetailTitle: '域名详情',
    subdomains: '子域名明细',
    noSubdomains: '无独立子域名记录',
    settingsTitle: '流量统计设置',
    enableStats: '启用长期流量统计',
    enableStatsDesc: '持续订阅内核连接并按天压缩持久化保存',
    enableDetail: '记录五维明细',
    enableDetailDesc: '记录域名（含子域名）、进程、节点、配置与规则排行',
    retentionLabel: '历史保留时长',
    retentionPermanent: '永久保留',
    retentionDaysFmt: '天',
    storageDir: '持久化目录',
    storageDays: '已存天数',
    storageSize: '占用空间',
    wsConnected: '采集通道在线',
    wsDisconnected: '采集通道等待核心就绪',
    flushNow: '立即刷盘',
    flushDone: '已刷盘保存',
    clearAll: '清空全部记录',
    clearConfirmTitle: '确认清空所有流量记录？',
    clearConfirmDesc: '该操作会永久删除本地保存的全部历史流量统计文件，无法恢复。',
    cancel: '取消',
    confirm: '确认清空',
    close: '关闭',
    liveBadge: '实时采集中',
    unknownProfile: '默认配置',
  },
  connectivity: {
    title: '连通性测试',
    subtitle: '单节点与批量多节点流媒体 / AI / 网站连通性检测',
    plannedFeatures: '支持在不切全局节点的情况下并发检测指定节点解锁情况。',
    singleTab: '单节点检测',
    batchTab: '批量多节点矩阵',
    startCheck: '全部检测',
    stopCheck: '停止检测',
    retestOne: '点击重测此项',
    allCategories: '全部',
    catAI: 'AI 服务',
    catStreaming: '流媒体',
    catService: '常用服务',
    catCNHK: '国内与港澳台',
    statusPending: '待检测',
    statusUnlocked: '已解锁',
    statusOriginals: '仅自制剧',
    statusRestricted: '受限/验证',
    statusUnsupported: '不支持地区',
    statusFailed: '连接失败',
    batchSetupBtn: '选择节点与平台',
    batchStartBtn: '开始批量检测',
    batchOnlyUnlocked: '仅看存在解锁的节点',
    batchEmpty: '请先选择要批量检测的节点和平台，然后点击开始。',
    batchSelectTitle: '配置批量检测范围',
    batchNodesLabel: '选择节点',
    batchPlatformsLabel: '选择检测平台',
    batchSelectGroup: '按策略组选',
    batchSelectAll: '全选',
    batchClearAll: '清空',
    batchSearchPlaceholder: '搜索节点名称、协议或策略组...',
    batchOnlySelected: '仅看已选',
    batchNoMatchingNodes: '没有匹配的节点',
    batchNoNodes: '暂无可用节点',
    batchSelectedNodesUnit: '个节点',
    batchSelectedPlatformsUnit: '个平台',
    batchNodeCol: '节点名称',
    passRate: '通过率',
    passedCount: '通过',
    totalPassed: '总通过数',
    sortBy: '排序项目',
    sortDefault: '默认',
    sortName: '节点名',
    sortLatency: '延迟优先',
    sortStatus: '通过优先',
    sortDesc: '通过优先',
    sortAsc: '未通过优先',
    sortReset: '重置排序',
    sortMultiHint: '可点击多个测试项目按先后顺序组合排序',
    sortByPlatformsToggle: '按平台组合排序',
    latencyLabel: '延迟',
    summaryTitle: '测试结果汇总',
    manageTargetsBtn: '管理目标',
    manageTargetsTitle: '管理连通性测试目标',
    manageTargetsEnabledSummary: '已启用',
    manageTargetsEnableAll: '全部开启',
    manageTargetsDisableAll: '全部关闭',
    manageTargetsResetDefault: '一键恢复默认',
    manageTargetsResetConfirm: '确定恢复为默认目标列表吗？这将还原所有默认内置目标并清空自定义目标。',
    manageTargetsAddBtn: '添加目标',
    manageTargetsAddTitle: '添加自定义检测目标',
    manageTargetsNameLabel: '目标名称',
    manageTargetsNamePlaceholder: '例如：Google / Discord',
    manageTargetsUrlLabel: '检测地址 (URL)',
    manageTargetsUrlPlaceholder: '例如：https://www.google.com/generate_204',
    manageTargetsCategoryLabel: '所属分类',
    manageTargetsBuiltinTag: '内置',
    manageTargetsCustomTag: '自定义',
    manageTargetsMoveUp: '上移',
    manageTargetsMoveDown: '下移',
    manageTargetsEdit: '编辑',
    manageTargetsDelete: '删除',
    manageTargetsDragHint: '支持拖拽左侧手柄或点击上下箭头调整顺序，关闭后将不参与检测。',
    manageTargetsEmpty: '当前没有测试目标，请添加自定义目标或点击「一键恢复默认」。',
    manageTargetsNoEnabledTip: '当前未启用任何测试目标，请点击「管理目标」开启或添加目标。',
    manageTargetsInvalidUrl: '请输入有效的 http:// 或 https:// 地址',
    manageTargetsSave: '保存更改',
    manageTargetsCancel: '取消',
    close: '关闭',
    confirm: '确认',
  },
  ipRisk: {
    badgeReady: 'IP 风险引擎就绪',
    badgePending: 'IP 风险引擎待连接',
    hint: '已接入 Bettbox IP 风险评分、隐私打码与 24 小时本地缓存',
    title: '出口 IP 与风险检测',
    refresh: '手动刷新 IP 与风险',
    privacyToggle: 'IP 隐私保护（隐藏真实 IP）',
    protectedMode: '隐私保护已开启',
    riskScore: '风险评分',
    riskChecking: '评估风险中...',
    riskUnavailable: '暂未获取风险评分',
    riskLow: '低风险',
    riskMedium: '中风险',
    riskHigh: '高风险',
    riskVeryHigh: '极高风险',
    riskAlertEnable: '自动评估 IP 风险',
    riskDetailTitle: 'IP 风险详情（Scamalytics）',
    forceRecheck: '强制重新评估',
    cachedTag: '本地缓存',
    freshTag: '实时评估',
    tagProxy: '代理 IP',
    tagVPN: 'VPN 出口',
    tagDatacenter: '机房数据中心',
    tagTor: 'Tor 出口',
    tagClean: '未命中高危特征',
    asnLabel: 'ASN',
    ispLabel: '运营商',
    locationLabel: '位置',
    sourceLabel: '数据源',
    copyIp: '点击复制 IP',
    copied: '已复制',
  },
  updater: {
    channelLabel: '更新来源',
    channelTooltip:
      '修改版直连 JzCherry/clash-verge-bettbox 仓库获取带 Bettbox 工具箱的构建；官方原版将检测 Clash Verge Rev 上游发布，安装原版会覆盖修改版功能。',
    channelCustom: 'ClashBox（修改版）',
    channelUpstream: '官方原版（上游）',
    switchedToCustom: '已切换为 ClashBox 更新源（本仓库）',
    switchedToUpstream: '已切换为官方原版更新源（上游）',
    badgeCustom: 'ClashBox',
    badgeUpstream: '官方原版',
    upstreamOverwriteWarning:
      '当前为官方原版更新通道：安装官方原版将覆盖修改版内置的 Bettbox 测速、流量统计与增强检测等功能。',
    installerLaunched: '更新安装包校验通过，正在启动安装程序并自动重启...',
    manualDownloadTip: '未匹配到当前系统的安装包，已为你打开发布页手动下载。',
  },
}

const ZH_TW: CustomMessages = {
  nav: {
    speedtest: '測 速',
    traffic: '統 計',
    connectivity: '檢 測',
  },
  status: {
    connected: 'verge-toolbox 引擎已連線',
    connecting: '正在連線 verge-toolbox 引擎...',
    disconnected: 'verge-toolbox 引擎未就緒',
    port: '本地連接埠',
    dataDir: '資料目錄',
    profile: '目前設定',
    version: '引擎版本',
    refresh: '重新整理狀態',
    stageHint: '目前為階段 1 引擎基座聯調檢視，完整模組將在後續階段接入。',
  },
  speedtest: {
    title: '網路測速',
    subtitle: '復刻 Bettbox 多源吞吐量測速引擎（支援任意指定節點）',
    plannedFeatures: '支援 Apple / Cloudflare / Ookla、H1/H2/H3(QUIC)、空載與負載延遲測試。',
    start: '開始測速',
    again: '重新測速',
    stop: '停止測速',
    connecting: '連線測速伺服器',
    latencyPhase: '測試延遲',
    packetLossPhase: '檢測掉包',
    downloadPhase: '下載測速',
    uploadPhase: '上傳測速',
    donePhase: '測速完成',
    download: '下載速率',
    upload: '上傳速率',
    peak: '峰值',
    average: '均值',
    downloadPeak: '下載峰值',
    uploadPeak: '上傳峰值',
    outboundDefaultSelectedFmt: '跟隨規則（節點選擇）',
    latency: '空載延遲',
    jitter: '網路抖動',
    packetLoss: '掉包率',
    loadedLatency: '負載延遲',
    rpmAndTraffic: '回應 / 流量',
    outboundLabel: '測速出站',
    outboundDefault: '跟隨規則（預設出口）',
    outboundDirect: '本機直連（DIRECT）',
    outboundSelectTitle: '選擇測速出站節點',
    outboundSearchPlaceholder: '搜尋策略組或節點名稱...',
    quickOutboundsLabel: '快捷出口',
    outboundNoMatch: '沒有符合條件的策略組或節點',
    groupsLabel: '策略組',
    nodesLabel: '節點列表',
    coreStoppedTip: '核心未執行，目前將直接直連測速',
    providerLabel: '測速源',
    protocolLabel: '傳輸協定',
    durationLabel: '單向時長',
    multiThread: '多執行緒並發測試',
    multiThreadDesc: '開啟後使用 8 執行緒壓測頻寬，關閉則單執行緒測試',
    packetLossSetting: '測速時附帶掉包檢測',
    packetLossSettingDesc: '在延遲測試後順帶發送 20 個探測包估算目前出站掉包率（約 1.5 秒）',
    plTitle: '掉包檢測',
    plSubtitle: '基於 UDP STUN 零重傳探測，自動相容 HTTP 降級',
    plStart: '開始檢測',
    plAgain: '重新檢測',
    plStop: '停止檢測',
    plProbing: '探測中',
    plConnecting: '預檢節點中',
    plPresetQuick: '30 包',
    plPresetStandard: '50 包',
    plPresetDeep: '100 包',
    plTargetAuto: '自動優選',
    plTargetCloudflare: 'Cloudflare',
    plTargetGoogle: 'Google',
    plTargetMiWiFi: '小米 (直連)',
    plModeUDP: 'UDP · STUN',
    plModeHTTPFallback: 'HTTP 降級',
    plFallbackUnsupportedTip: '目前出站不支援 UDP 轉發，已自動降級為 HTTP 連續探活（受 TCP 重傳影響）。',
    plFallbackUnreachableTip: '所有 STUN 目標無 UDP 回應，節點可能關閉了 UDP 轉發，已自動降級為 HTTP 探測。',
    plLossRate: '掉包率',
    plSentLostFmt: '收 {rx} / 發 {tx} · 掉 {lost}',
    plOutOfOrder: '亂序 {n}',
    plAvgRtt: '平均延遲',
    plMinMaxFmt: '最小 {min} · 最大 {max} ms',
    plP95Rtt: 'P95 延遲',
    plP95Desc: '95% 分位回應時間',
    plJitter: '網路抖動',
    plJitterDesc: '相鄰包延遲波動均值',
    plTimelineTitle: '逐包狀態時間線',
    plLegendOk: '正常',
    plLegendHigh: '高延遲',
    plLegendOoo: '亂序',
    plLegendLost: '掉包',
    plGradeExcellent: '極佳',
    plGradeGood: '良好',
    plGradeFair: '一般',
    plGradePoor: '較差',
    plIdleHint: '共用上方所選出站節點，點擊「開始檢測」發起低流量逐包掉包測試（50 包僅約 2 KB）。',
    plBusyTip: '頻寬測速進行中，完成後再檢測掉包結果更準確',
    plPacketOk: '正常',
    plPacketHigh: '高延遲',
    plPacketLost: '掉包逾時',
    plPacketOoo: '亂序到達',
    plPacketPending: '等待中',
    deviceNameLabel: '裝置名稱（用於歷史紀錄與多端同步）',
    deviceNamePlaceholder: '預設使用系統主機名稱',
    deviceNameSave: '儲存',
    syncTitle: 'WebDAV 同步（複用 Clash Verge 設定）',
    syncConfigured: '已連線 WebDAV',
    syncUnconfigured: '未偵測到 WebDAV 設定，請先在「設定 → 備份」中設定',
    syncAutoLabel: '測速 / 掉包完成後自動同步',
    syncAutoDesc: '將測速歷史、掉包歷史與 24h 監控紀錄合併同步至獨立目錄 clashbox-toolbox/',
    syncNow: '立即同步',
    syncing: '同步中...',
    syncSuccessFmt: '同步成功：測速 {st} · 掉包 {pl} · 監控 {mon}',
    syncLastTime: '上次同步',
    syncAllDevices: '全部裝置',
    historyTabSpeed: '頻寬測速',
    historyTabLoss: '掉包檢測',
    historyLossEmpty: '暫無掉包檢測紀錄',
    monTitle: '24 小時掉包監控',
    monSubtitle: '自動紀錄全天掉包與延遲變化趨勢，定位晚高峰波動',
    monRunning: '監控中',
    monPaused: '已暫停',
    monEnable: '開啟監控',
    monProbeNow: '立即採樣',
    monClear: '清空監控資料',
    monClearConfirm: '確定清空本地儲存的全部掉包監控樣本嗎？',
    monModePeriodic: '定時巡檢',
    monModeContinuous: '連續無盲區',
    monIntervalFmt: '每 {n} 分鐘',
    monEverySecFmt: '每 {n} 秒',
    monTargetNode: '監控節點',
    monTargetFollow: '跟隨預設策略組',
    monCompareDirect: '國內直連對照',
    monBurstVerify: '異常複核',
    monRange1h: '1 小時',
    monRange6h: '6 小時',
    monRange24h: '24 小時',
    monRange7d: '7 天',
    monAvgLoss: '平均掉包',
    monPeakLoss: '峰值掉包',
    monAlerts: '異常次數',
    monAvgRtt: '平均延遲',
    monDirectVsFmt: '國內直連 {d}%',
    monEmpty: '暫無監控資料。開啟監控後會自動採樣（也可點擊「立即採樣」立刻產生一點）。',
    monLegendLoss: '代理掉包',
    monLegendDirect: '國內直連',
    monLegendRtt: '平均延遲',
    monLegendP95: 'P95 延遲',
    monLegendDirectRtt: '直連延遲',
    monBurstTag: '複核確認',
    monThresholdLabel: '告警閾值',
    monThresholdFmt: '閾值 {n}%',
    monSelectedCountFmt: '已選 {n} 個節點',
    monNodesDialogTitle: '選擇監控節點（可多選）',
    monNodesDialogHint: '最多同時監控 {n} 個節點或策略組；整輪僅執行一次國內直連對照，共享至各節點樣本。',
    monNodesFollowDesc: '不鎖定具體節點，始終隨系統預設策略組切換',
    monNodesMaxFmt: '最多可同時選擇 {n} 個監控目標',
    monNodesAllCompareFmt: '全部對比 ({n})',
    monNodesClear: '清空選擇',
    monNodesApply: '套用',
    monCoverageFmt: '共 {n} 次採樣 · 覆蓋 {start} – {end}（{dur}）',
    monGapBadge: '含中斷留白',
    monGapTooltipFmt: '監控中斷 · 無採樣資料（{dur}）',
    monScaleProxyFirst: '代理優先',
    monScaleFull: '全量縮放',
    monStripTitle: '時段狀態概覽',
    monStripOk: '正常',
    monStripWarn: '輕微',
    monStripAlert: '告警',
    monStripEmpty: '無資料',
    monTrackLossTitle: '掉包率對比（%）',
    monTrackRttTitle: '延遲與抖動趨勢（ms · 自適應區間）',
    monRangeLabelFmt: '量程 0–{max}% · 閾值 {th}%',
    monClampedHintFmt: '量程 0–{max}% · 直連最高 {d}% 已頂邊標註',
    monRttSpanFmt: '區間 {min}–{max} ms',
    monAvgP95Fmt: 'P95 均值 {p} ms',
    monDiagBoth: '代理與國內直連同步掉包 · 疑似本地網路波動',
    monDiagProxyOnly: '僅代理掉包 · 疑似節點或跨境線路擁堵',
    monDiagDirectOnly: '國內直連掉包而代理穩定 · 疑似本地至國內目標波動',
    monDiagMild: '代理輕微波動（未達告警閾值）',
    monDiagHealthy: '鏈路健康 · 無明顯掉包波動',
    monTooltipAvg: '平均',
    monTooltipP95: 'P95',
    monTooltipJitter: '抖動',
    monTooltipDirect: '直連',
    monTooltipProxyLoss: '代理掉包',
    monTooltipDirectLoss: '國內直連',
    monTooltipOooFmt: '亂序 {n}',
    monTooltipHint: '拖曳框選放大檢視細節 · 縮圖條可拖曳/縮放選區 · Ctrl+滾輪縮放 · Shift+拖曳平移 · 雙擊重設',
    monProtoLabel: '探測協定',
    monProtoUDP: 'UDP (STUN)',
    monProtoHTTP: 'HTTPS (國外網站)',
    monHttpTargetCustom: '自訂 URL',
    monHttpUrlPlaceholder: '輸入 https://... 探測網址',
    monHttpUrlApply: '套用',
    monPathHintFmt: '鏈路：本機 → 代理節點 → {t} → 返程',
    monTooltipTarget: '探測目標',
    monStateOk: '0% 正常',
    monStateMild: '≤{th}% 輕微',
    monStateWarn: '≤20% 偏高',
    monStateSevere: '>20% 嚴重',
    monStateDown: '100% 斷線',
    monZoomIn: '放大',
    monZoomOut: '縮小',
    monZoomReset: '重設全景',
    monWheelZoomTip: '切換滾輪縮放模式（預設按住 Ctrl+滾輪縮放）',
    monZoomSelectionFmt: '選區 {start} – {end}（{dur}）',
    monZoomBadge: '選區',
    monHeightSmart: '智慧高度',
    monHeightLinear: '線性',
    monBucketMergedFmt: '每柱聚合 ≤{n} 點（峰值保真）',
    monZoomExpandHint: '拖選此區域可放大檢視逐點明細',
    monRttToggleShow: '展開延遲',
    monRttToggleHide: '收起延遲',
    monDrilldownTip: '點擊進入單節點精查檢視',
    monDirectLaneTitle: '國內直連基線',
    monMinimapHint: '拖曳框選 / 移動選區 / 拖動手把調整範圍 / 雙擊重設',
    monMergedBadge: '聚合',
    monPeakShortFmt: '峰值 {p}%',
    monPeakAvgLabel: '峰值/均值',
    settingsTitle: '測速設定',
    historyTitle: '測速紀錄',
    historyEmpty: '暫無測速紀錄',
    clearHistory: '清空紀錄',
    clearHistoryConfirm: '確定清空全部測速歷史紀錄嗎？',
    serverSelectTitle: '測速伺服器（Ookla）',
    serverAuto: '自動優選最低延遲節點',
    serverSearchPlaceholder: '輸入城市或營運商關鍵字篩選...',
    serverRefresh: '測延遲重新整理',
    liveCurveTitle: '即時速率曲線',
    fallbackHint: '已自動降級協定',
    errRejected: '測速請求被分流規則攔截（REJECT），請切換出站節點後重試。',
    errBlocked: '測速服務不可用或被目前節點屏蔽，可嘗試更換測速源或節點。',
    errTimeout: '連線測速伺服器逾時，請檢查網路或更換節點。',
    errUnavailable: '無法連線到測速服務或節點撥號失敗。',
    errCancelled: '測速已手動中止。',
    credit: '測速源由公開第三方 Apple、Cloudflare 與 Speedtest by Ookla 提供。',
    close: '關閉',
    cancel: '取消',
    confirm: '確認',
    secondsFmt: '秒',
    threadsFmt: '執行緒',
  },
  traffic: {
    title: '流量統計',
    subtitle: '復刻 Bettbox 長期持久化流量統計引擎',
    plannedFeatures: '按天持久化儲存網域、處理程序、節點、設定檔與規則五維流量統計。',
    day: '日',
    week: '週',
    month: '月',
    today: '回到今天',
    upload: '上傳',
    download: '下載',
    total: '總流量',
    proxyTraffic: '代理流量',
    directTraffic: '直連流量',
    trendTitle: '流量趨勢',
    trendHourly: '24 小時分佈',
    trendDaily: '每日趨勢',
    trendClickHint: '點擊柱狀條可下鑽查看該日明細',
    rankTitle: '流量排行',
    searchPlaceholder: '搜尋網域、處理程序、節點、設定檔或規則...',
    hosts: '網域',
    processes: '處理程序',
    nodes: '節點',
    profiles: '設定檔',
    rules: '規則',
    hits: '次命中',
    totalHits: '規則總命中',
    peakLabel: '峰值',
    emptyData: '該時間區間內暫無流量紀錄',
    disabledTip: '流量統計目前已關閉，開啟後將自動紀錄歷史流量明細。',
    enableNow: '立即開啟',
    sinceLabel: '統計起始於',
    hostDetailTitle: '網域詳情',
    subdomains: '子網域明細',
    noSubdomains: '無獨立子網域紀錄',
    settingsTitle: '流量統計設定',
    enableStats: '啟用長期流量統計',
    enableStatsDesc: '持續訂閱核心連線並按天壓縮持久化儲存',
    enableDetail: '紀錄五維明細',
    enableDetailDesc: '紀錄網域（含子網域）、處理程序、節點、設定檔與規則排行',
    retentionLabel: '歷史保留時長',
    retentionPermanent: '永久保留',
    retentionDaysFmt: '天',
    storageDir: '持久化目錄',
    storageDays: '已存天數',
    storageSize: '佔用空間',
    wsConnected: '採集通道在線',
    wsDisconnected: '採集通道等待核心就緒',
    flushNow: '立即寫入磁碟',
    flushDone: '已寫入磁碟',
    clearAll: '清空全部紀錄',
    clearConfirmTitle: '確認清空所有流量紀錄？',
    clearConfirmDesc: '此操作會永久刪除本地儲存的全部歷史流量統計檔案，無法復原。',
    cancel: '取消',
    confirm: '確認清空',
    close: '關閉',
    liveBadge: '即時採集中',
    unknownProfile: '預設設定',
  },
  connectivity: {
    title: '連通性測試',
    subtitle: '單節點與批次多節點串流媒體 / AI / 網站連通性檢測',
    plannedFeatures: '支援在不切全域節點的情況下並發檢測指定節點解鎖狀況。',
    singleTab: '單節點檢測',
    batchTab: '批次多節點矩陣',
    startCheck: '全部檢測',
    stopCheck: '停止檢測',
    retestOne: '點擊重測此項',
    allCategories: '全部',
    catAI: 'AI 服務',
    catStreaming: '串流媒體',
    catService: '常用服務',
    catCNHK: '國內與港澳台',
    statusPending: '待檢測',
    statusUnlocked: '已解鎖',
    statusOriginals: '僅自製劇',
    statusRestricted: '受限/驗證',
    statusUnsupported: '不支援地區',
    statusFailed: '連線失敗',
    batchSetupBtn: '選擇節點與平台',
    batchStartBtn: '開始批次檢測',
    batchOnlyUnlocked: '僅看存在解鎖的節點',
    batchEmpty: '請先選擇要批次檢測的節點與平台，然後點擊開始。',
    batchSelectTitle: '設定批次檢測範圍',
    batchNodesLabel: '選擇節點',
    batchPlatformsLabel: '選擇檢測平台',
    batchSelectGroup: '按策略組選',
    batchSelectAll: '全選',
    batchClearAll: '清空',
    batchSearchPlaceholder: '搜尋節點名稱、協定或策略組...',
    batchOnlySelected: '僅看已選',
    batchNoMatchingNodes: '沒有符合條件的節點',
    batchNoNodes: '暫無可用節點',
    batchSelectedNodesUnit: '個節點',
    batchSelectedPlatformsUnit: '個平台',
    batchNodeCol: '節點名稱',
    passRate: '通過率',
    passedCount: '通過',
    totalPassed: '總通過數',
    sortBy: '排序項目',
    sortDefault: '預設',
    sortName: '節點名',
    sortLatency: '延遲優先',
    sortStatus: '通過優先',
    sortDesc: '通過優先',
    sortAsc: '未通過優先',
    sortReset: '重設排序',
    sortMultiHint: '可點擊多個測試項目按先後順序組合排序',
    sortByPlatformsToggle: '按平台組合排序',
    latencyLabel: '延遲',
    summaryTitle: '測試結果彙總',
    manageTargetsBtn: '管理目標',
    manageTargetsTitle: '管理連通性測試目標',
    manageTargetsEnabledSummary: '已啟用',
    manageTargetsEnableAll: '全部開啟',
    manageTargetsDisableAll: '全部關閉',
    manageTargetsResetDefault: '一鍵恢復預設',
    manageTargetsResetConfirm: '確定恢復為預設目標清單嗎？這將還原所有預設內建目標並清空自訂目標。',
    manageTargetsAddBtn: '新增目標',
    manageTargetsAddTitle: '新增自訂檢測目標',
    manageTargetsNameLabel: '目標名稱',
    manageTargetsNamePlaceholder: '例如：Google / Discord',
    manageTargetsUrlLabel: '檢測網址 (URL)',
    manageTargetsUrlPlaceholder: '例如：https://www.google.com/generate_204',
    manageTargetsCategoryLabel: '所屬分類',
    manageTargetsBuiltinTag: '內建',
    manageTargetsCustomTag: '自訂',
    manageTargetsMoveUp: '上移',
    manageTargetsMoveDown: '下移',
    manageTargetsEdit: '編輯',
    manageTargetsDelete: '刪除',
    manageTargetsDragHint: '支援拖曳左側把手或點擊上下箭頭調整順序，關閉後將不參與檢測。',
    manageTargetsEmpty: '目前沒有測試目標，請新增自訂目標或點擊「一鍵恢復預設」。',
    manageTargetsNoEnabledTip: '目前未啟用任何測試目標，請點擊「管理目標」開啟或新增目標。',
    manageTargetsInvalidUrl: '請輸入有效的 http:// 或 https:// 網址',
    manageTargetsSave: '儲存變更',
    manageTargetsCancel: '取消',
    close: '關閉',
    confirm: '確認',
  },
  ipRisk: {
    badgeReady: 'IP 風險引擎就緒',
    badgePending: 'IP 風險引擎待連線',
    hint: '已接入 Bettbox IP 風險評分、隱私遮罩與 24 小時本地快取',
    title: '出口 IP 與風險檢測',
    refresh: '手動重新整理 IP 與風險',
    privacyToggle: 'IP 隱私保護（隱藏真實 IP）',
    protectedMode: '隱私保護已開啟',
    riskScore: '風險評分',
    riskChecking: '評估風險中...',
    riskUnavailable: '暫未取得風險評分',
    riskLow: '低風險',
    riskMedium: '中風險',
    riskHigh: '高風險',
    riskVeryHigh: '極高風險',
    riskAlertEnable: '自動評估 IP 風險',
    riskDetailTitle: 'IP 風險詳情（Scamalytics）',
    forceRecheck: '強制重新評估',
    cachedTag: '本地快取',
    freshTag: '即時評估',
    tagProxy: '代理 IP',
    tagVPN: 'VPN 出口',
    tagDatacenter: '機房資料中心',
    tagTor: 'Tor 出口',
    tagClean: '未命中高危特徵',
    asnLabel: 'ASN',
    ispLabel: '營運商',
    locationLabel: '位置',
    sourceLabel: '資料來源',
    copyIp: '點擊複製 IP',
    copied: '已複製',
  },
  updater: {
    channelLabel: '更新來源',
    channelTooltip:
      '修改版直連 JzCherry/clash-verge-bettbox 倉庫取得包含 Bettbox 工具箱的建置；官方原版將檢測 Clash Verge Rev 上游發佈，安裝原版會覆蓋修改版功能。',
    channelCustom: 'ClashBox（修改版）',
    channelUpstream: '官方原版（上游）',
    switchedToCustom: '已切換為 ClashBox 更新源（本倉庫）',
    switchedToUpstream: '已切換為官方原版更新源（上游）',
    badgeCustom: 'ClashBox',
    badgeUpstream: '官方原版',
    upstreamOverwriteWarning:
      '目前為官方原版更新通道：安裝官方原版將覆蓋修改版內建的 Bettbox 測速、流量統計與增強檢測等功能。',
    installerLaunched: '更新安裝包校驗通過，正在啟動安裝程式並自動重啟...',
    manualDownloadTip: '未符合目前系統的安裝包，已為您開啟發佈頁手動下載。',
  },
}

const EN_US: CustomMessages = {
  nav: {
    speedtest: 'Speed Test',
    traffic: 'Traffic Stats',
    connectivity: 'Connectivity',
  },
  status: {
    connected: 'verge-toolbox engine connected',
    connecting: 'Connecting to verge-toolbox engine...',
    disconnected: 'verge-toolbox engine unavailable',
    port: 'Local Port',
    dataDir: 'Data Directory',
    profile: 'Active Profile',
    version: 'Engine Version',
    refresh: 'Refresh',
    stageHint:
      'Stage 1 engine scaffold view. Full modules will be enabled in subsequent stages.',
  },
  speedtest: {
    title: 'Speed Test',
    subtitle: 'Bettbox multi-provider speed test engine (per-node dialer)',
    plannedFeatures: 'Supports Apple / Cloudflare / Ookla, H1/H2/H3 (QUIC), and loaded latency.',
    start: 'Start Test',
    again: 'Run Again',
    stop: 'Stop',
    connecting: 'Connecting',
    latencyPhase: 'Latency',
    packetLossPhase: 'Packet Loss',
    downloadPhase: 'Download',
    uploadPhase: 'Upload',
    donePhase: 'Completed',
    download: 'Download',
    upload: 'Upload',
    peak: 'Peak',
    average: 'Avg',
    downloadPeak: 'Download Peak',
    uploadPeak: 'Upload Peak',
    outboundDefaultSelectedFmt: 'Follow Rule (Selector)',
    latency: 'Idle Latency',
    jitter: 'Jitter',
    packetLoss: 'Packet Loss',
    loadedLatency: 'Loaded Latency',
    rpmAndTraffic: 'RPM / Traffic',
    outboundLabel: 'Outbound',
    outboundDefault: 'Rule / Default',
    outboundDirect: 'Direct (DIRECT)',
    outboundSelectTitle: 'Select Outbound Node',
    outboundSearchPlaceholder: 'Search proxy groups or nodes...',
    quickOutboundsLabel: 'Quick Outbounds',
    outboundNoMatch: 'No matching groups or nodes',
    groupsLabel: 'Proxy Groups',
    nodesLabel: 'Nodes',
    coreStoppedTip: 'Core stopped · testing directly',
    providerLabel: 'Provider',
    protocolLabel: 'Protocol',
    durationLabel: 'Duration',
    multiThread: 'Multi-thread testing',
    multiThreadDesc: 'Use 8 concurrent streams for full bandwidth saturation',
    packetLossSetting: 'Include packet loss check',
    packetLossSettingDesc: 'Send 20 probes after latency test to estimate outbound packet loss (~1.5s)',
    plTitle: 'Packet Loss Test',
    plSubtitle: 'Zero-retransmit UDP STUN probe with automatic HTTP fallback',
    plStart: 'Start Probe',
    plAgain: 'Run Again',
    plStop: 'Stop',
    plProbing: 'Probing',
    plConnecting: 'Checking targets',
    plPresetQuick: '30 pkts',
    plPresetStandard: '50 pkts',
    plPresetDeep: '100 pkts',
    plTargetAuto: 'Auto',
    plTargetCloudflare: 'Cloudflare',
    plTargetGoogle: 'Google',
    plTargetMiWiFi: 'MiWiFi (CN)',
    plModeUDP: 'UDP · STUN',
    plModeHTTPFallback: 'HTTP Fallback',
    plFallbackUnsupportedTip: 'Selected outbound does not support UDP relay. Fell back to HTTP probing (may be masked by TCP retransmission).',
    plFallbackUnreachableTip: 'No UDP response from STUN targets. Node may block UDP relay; fell back to HTTP probing.',
    plLossRate: 'Loss Rate',
    plSentLostFmt: 'Rx {rx} / Tx {tx} · Lost {lost}',
    plOutOfOrder: 'OOO {n}',
    plAvgRtt: 'Avg RTT',
    plMinMaxFmt: 'Min {min} · Max {max} ms',
    plP95Rtt: 'P95 RTT',
    plP95Desc: '95th percentile latency',
    plJitter: 'Jitter',
    plJitterDesc: 'Mean adjacent RTT delta',
    plTimelineTitle: 'Per-Packet Timeline',
    plLegendOk: 'OK',
    plLegendHigh: 'High RTT',
    plLegendOoo: 'Out-of-order',
    plLegendLost: 'Lost',
    plGradeExcellent: 'Excellent',
    plGradeGood: 'Good',
    plGradeFair: 'Fair',
    plGradePoor: 'Poor',
    plIdleHint: 'Uses the selected outbound above. Click Start Probe for a low-data per-packet loss test (~2 KB for 50 packets).',
    plBusyTip: 'Bandwidth test running; wait for completion for accurate packet loss readings',
    plPacketOk: 'OK',
    plPacketHigh: 'High RTT',
    plPacketLost: 'Lost / Timeout',
    plPacketOoo: 'Out-of-order',
    plPacketPending: 'Pending',
    deviceNameLabel: 'Device Name (history & multi-device sync)',
    deviceNamePlaceholder: 'Defaults to system hostname',
    deviceNameSave: 'Save',
    syncTitle: 'WebDAV Sync (reuses Clash Verge settings)',
    syncConfigured: 'WebDAV ready',
    syncUnconfigured: 'No WebDAV config found. Configure it in Settings → Backup first.',
    syncAutoLabel: 'Auto-sync after speed / packet loss tests',
    syncAutoDesc: 'Merges speed test, packet loss, and 24h monitor logs into clashbox-toolbox/',
    syncNow: 'Sync Now',
    syncing: 'Syncing...',
    syncSuccessFmt: 'Synced: {st} speed · {pl} loss · {mon} monitor',
    syncLastTime: 'Last sync',
    syncAllDevices: 'All Devices',
    historyTabSpeed: 'Speed Tests',
    historyTabLoss: 'Packet Loss',
    historyLossEmpty: 'No packet loss records yet',
    monTitle: '24-Hour Packet Loss Monitor',
    monSubtitle: 'Tracks packet loss and latency across the day to catch peak-hour spikes',
    monRunning: 'Running',
    monPaused: 'Paused',
    monEnable: 'Monitor',
    monProbeNow: 'Probe Now',
    monClear: 'Clear Data',
    monClearConfirm: 'Delete all locally stored packet loss monitor samples?',
    monModePeriodic: 'Periodic',
    monModeContinuous: 'Continuous',
    monIntervalFmt: 'Every {n}m',
    monEverySecFmt: 'Every {n}s',
    monTargetNode: 'Nodes',
    monTargetFollow: 'Follow Default Group',
    monCompareDirect: 'CN Direct Baseline',
    monBurstVerify: 'Burst verify',
    monRange1h: '1h',
    monRange6h: '6h',
    monRange24h: '24h',
    monRange7d: '7d',
    monAvgLoss: 'Avg Loss',
    monPeakLoss: 'Peak Loss',
    monAlerts: 'Alerts',
    monAvgRtt: 'Avg RTT',
    monDirectVsFmt: 'CN Direct {d}%',
    monEmpty: 'No samples yet. Enable the monitor or click Probe Now to record a point.',
    monLegendLoss: 'Proxy Loss',
    monLegendDirect: 'CN Direct',
    monLegendRtt: 'Avg RTT',
    monLegendP95: 'P95 RTT',
    monLegendDirectRtt: 'Direct RTT',
    monBurstTag: 'Verified',
    monThresholdLabel: 'Alert',
    monThresholdFmt: 'Alert {n}%',
    monSelectedCountFmt: '{n} nodes selected',
    monNodesDialogTitle: 'Select Monitor Nodes (Multi-select)',
    monNodesDialogHint: 'Monitor up to {n} nodes or groups simultaneously. One domestic direct baseline is shared per cycle.',
    monNodesFollowDesc: 'Do not pin nodes; always follow the active default selector group',
    monNodesMaxFmt: 'Up to {n} targets can be selected',
    monNodesAllCompareFmt: 'Compare All ({n})',
    monNodesClear: 'Clear',
    monNodesApply: 'Apply',
    monCoverageFmt: '{n} samples · {start} – {end} ({dur})',
    monGapBadge: 'Has gaps',
    monGapTooltipFmt: 'Monitoring gap · No data ({dur})',
    monScaleProxyFirst: 'Proxy-first',
    monScaleFull: 'Full scale',
    monStripTitle: 'Status Overview',
    monStripOk: 'OK',
    monStripWarn: 'Mild',
    monStripAlert: 'Alert',
    monStripEmpty: 'No data',
    monTrackLossTitle: 'Packet Loss (%)',
    monTrackRttTitle: 'Latency & Jitter (ms · Auto range)',
    monRangeLabelFmt: 'Scale 0–{max}% · Alert {th}%',
    monClampedHintFmt: 'Scale 0–{max}% · Direct peak {d}% pinned',
    monRttSpanFmt: 'Range {min}–{max} ms',
    monAvgP95Fmt: 'Avg P95 {p} ms',
    monDiagBoth: 'Proxy & CN direct both dropping · Likely local network issue',
    monDiagProxyOnly: 'Proxy-only loss · Likely node or cross-border congestion',
    monDiagDirectOnly: 'CN direct loss while proxy is stable · Check local domestic path',
    monDiagMild: 'Minor proxy fluctuation (below alert threshold)',
    monDiagHealthy: 'Healthy · No notable packet loss',
    monTooltipAvg: 'Avg',
    monTooltipP95: 'P95',
    monTooltipJitter: 'Jitter',
    monTooltipDirect: 'Direct',
    monTooltipProxyLoss: 'Proxy Loss',
    monTooltipDirectLoss: 'CN Direct',
    monTooltipOooFmt: 'OOO {n}',
    monTooltipHint: 'Drag to zoom · Brush minimap to pan/resize · Ctrl+Wheel zoom · Shift+Drag pan · Double-click to reset',
    monProtoLabel: 'Protocol',
    monProtoUDP: 'UDP (STUN)',
    monProtoHTTP: 'HTTPS (Website)',
    monHttpTargetCustom: 'Custom URL',
    monHttpUrlPlaceholder: 'Enter https://... URL',
    monHttpUrlApply: 'Apply',
    monPathHintFmt: 'Path: Local → Proxy → {t} → Return',
    monTooltipTarget: 'Target',
    monStateOk: '0% OK',
    monStateMild: '≤{th}% Mild',
    monStateWarn: '≤20% Warn',
    monStateSevere: '>20% High',
    monStateDown: '100% Down',
    monZoomIn: 'Zoom in',
    monZoomOut: 'Zoom out',
    monZoomReset: 'Reset view',
    monWheelZoomTip: 'Toggle direct wheel zoom (otherwise hold Ctrl+Wheel)',
    monZoomSelectionFmt: 'Zoom {start} – {end} ({dur})',
    monZoomBadge: 'Zoom',
    monHeightSmart: 'Smart H',
    monHeightLinear: 'Linear',
    monBucketMergedFmt: 'Up to {n} pts/bar (peak)',
    monZoomExpandHint: 'Drag-select here to zoom in for per-sample detail',
    monRttToggleShow: 'Show RTT',
    monRttToggleHide: 'Hide RTT',
    monDrilldownTip: 'Click to inspect this node in detail',
    monDirectLaneTitle: 'CN Direct Baseline',
    monMinimapHint: 'Drag to brush / move / resize handles / double-click to reset',
    monMergedBadge: 'Merged',
    monPeakShortFmt: 'Peak {p}%',
    monPeakAvgLabel: 'Peak/Avg',
    settingsTitle: 'Speed Test Settings',
    historyTitle: 'Speed Test History',
    historyEmpty: 'No speed test records yet',
    clearHistory: 'Clear History',
    clearHistoryConfirm: 'Delete all saved speed test records?',
    serverSelectTitle: 'Ookla Server',
    serverAuto: 'Auto-select lowest latency server',
    serverSearchPlaceholder: 'Filter by city or sponsor...',
    serverRefresh: 'Refresh & Ping',
    liveCurveTitle: 'Live Throughput Curve',
    fallbackHint: 'Protocol downgraded',
    errRejected: 'Request blocked by REJECT rule. Choose another outbound and retry.',
    errBlocked: 'Speed test blocked or unavailable on this outbound. Try another provider or node.',
    errTimeout: 'Connection to speed test server timed out.',
    errUnavailable: 'Unable to reach speed test server or dial node.',
    errCancelled: 'Speed test cancelled.',
    credit: 'Powered by public endpoints from Apple, Cloudflare, and Speedtest by Ookla.',
    close: 'Close',
    cancel: 'Cancel',
    confirm: 'Confirm',
    secondsFmt: 's',
    threadsFmt: 'streams',
  },
  traffic: {
    title: 'Traffic Stats',
    subtitle: 'Bettbox long-term persistent traffic analytics',
    plannedFeatures:
      'Daily persistent traffic breakdown across domains, processes, nodes, profiles, and rules.',
    day: 'Day',
    week: 'Week',
    month: 'Month',
    today: 'Today',
    upload: 'Upload',
    download: 'Download',
    total: 'Total',
    proxyTraffic: 'Proxy',
    directTraffic: 'Direct',
    trendTitle: 'Traffic Trend',
    trendHourly: '24-Hour Distribution',
    trendDaily: 'Daily Breakdown',
    trendClickHint: 'Click a bar to inspect that day',
    rankTitle: 'Top Breakdown',
    searchPlaceholder: 'Filter by domain, process, node, profile, or rule...',
    hosts: 'Domains',
    processes: 'Processes',
    nodes: 'Nodes',
    profiles: 'Profiles',
    rules: 'Rules',
    hits: 'hits',
    totalHits: 'Total rule hits',
    peakLabel: 'Peak',
    emptyData: 'No traffic recorded in this period',
    disabledTip: 'Traffic statistics collection is disabled. Enable it to start recording.',
    enableNow: 'Enable',
    sinceLabel: 'Recorded since',
    hostDetailTitle: 'Domain Details',
    subdomains: 'Subdomains',
    noSubdomains: 'No subdomain breakdown available',
    settingsTitle: 'Traffic Statistics Settings',
    enableStats: 'Enable persistent traffic stats',
    enableStatsDesc: 'Continuously collect connections and persist daily compressed snapshots',
    enableDetail: 'Record detailed breakdowns',
    enableDetailDesc: 'Track domains (with subdomains), processes, nodes, profiles, and rules',
    retentionLabel: 'History retention',
    retentionPermanent: 'Keep forever',
    retentionDaysFmt: 'days',
    storageDir: 'Storage directory',
    storageDays: 'Days stored',
    storageSize: 'Disk usage',
    wsConnected: 'Collector stream connected',
    wsDisconnected: 'Waiting for Mihomo core',
    flushNow: 'Flush to disk',
    flushDone: 'Flushed to disk',
    clearAll: 'Clear all history',
    clearConfirmTitle: 'Clear all traffic history?',
    clearConfirmDesc: 'This permanently deletes all saved daily traffic files on disk.',
    cancel: 'Cancel',
    confirm: 'Clear',
    close: 'Close',
    liveBadge: 'Live',
    unknownProfile: 'Default',
  },
  connectivity: {
    title: 'Connectivity Test',
    subtitle: 'Single-node and batch multi-node streaming / AI / site tester',
    plannedFeatures: 'Test selected nodes concurrently without switching global proxy.',
    singleTab: 'Single Node',
    batchTab: 'Batch Matrix',
    startCheck: 'Check All',
    stopCheck: 'Stop',
    retestOne: 'Click to retest',
    allCategories: 'All',
    catAI: 'AI',
    catStreaming: 'Streaming',
    catService: 'Services',
    catCNHK: 'CN / HK / TW',
    statusPending: 'Pending',
    statusUnlocked: 'Unlocked',
    statusOriginals: 'Originals',
    statusRestricted: 'Restricted',
    statusUnsupported: 'Unsupported',
    statusFailed: 'Failed',
    batchSetupBtn: 'Select Nodes & Platforms',
    batchStartBtn: 'Run Batch',
    batchOnlyUnlocked: 'Show nodes with unlocked items only',
    batchEmpty: 'Select nodes and platforms, then click Run Batch.',
    batchSelectTitle: 'Configure Batch Test',
    batchNodesLabel: 'Nodes',
    batchPlatformsLabel: 'Platforms',
    batchSelectGroup: 'By Group',
    batchSelectAll: 'Select All',
    batchClearAll: 'Clear',
    batchSearchPlaceholder: 'Search nodes, protocols, or groups...',
    batchOnlySelected: 'Selected only',
    batchNoMatchingNodes: 'No matching nodes',
    batchNoNodes: 'No available nodes',
    batchSelectedNodesUnit: 'nodes',
    batchSelectedPlatformsUnit: 'platforms',
    batchNodeCol: 'Node',
    passRate: 'Pass Rate',
    passedCount: 'Passed',
    totalPassed: 'Total Passed',
    sortBy: 'Sort by',
    sortDefault: 'Default',
    sortName: 'Node Name',
    sortLatency: 'Latency',
    sortStatus: 'Passed First',
    sortDesc: 'Best first',
    sortAsc: 'Worst first',
    sortReset: 'Reset',
    sortMultiHint: 'Click platforms in order for multi-column priority sorting',
    sortByPlatformsToggle: 'Multi-platform sort',
    latencyLabel: 'Latency',
    summaryTitle: 'Result Summary',
    manageTargetsBtn: 'Manage Targets',
    manageTargetsTitle: 'Manage Connectivity Targets',
    manageTargetsEnabledSummary: 'Enabled',
    manageTargetsEnableAll: 'Enable All',
    manageTargetsDisableAll: 'Disable All',
    manageTargetsResetDefault: 'Restore Defaults',
    manageTargetsResetConfirm: 'Restore the default target list? This resets all built-in targets and removes custom ones.',
    manageTargetsAddBtn: 'Add Target',
    manageTargetsAddTitle: 'Add Custom Target',
    manageTargetsNameLabel: 'Target Name',
    manageTargetsNamePlaceholder: 'e.g. Google / Discord',
    manageTargetsUrlLabel: 'Test URL',
    manageTargetsUrlPlaceholder: 'e.g. https://www.google.com/generate_204',
    manageTargetsCategoryLabel: 'Category',
    manageTargetsBuiltinTag: 'Built-in',
    manageTargetsCustomTag: 'Custom',
    manageTargetsMoveUp: 'Move up',
    manageTargetsMoveDown: 'Move down',
    manageTargetsEdit: 'Edit',
    manageTargetsDelete: 'Delete',
    manageTargetsDragHint: 'Drag the handle or use arrows to reorder. Disabled targets are skipped during tests.',
    manageTargetsEmpty: 'No targets configured. Add a custom target or click Restore Defaults.',
    manageTargetsNoEnabledTip: 'No targets are currently enabled. Click Manage Targets to enable or add targets.',
    manageTargetsInvalidUrl: 'Please enter a valid http:// or https:// URL',
    manageTargetsSave: 'Save Changes',
    manageTargetsCancel: 'Cancel',
    close: 'Close',
    confirm: 'Apply',
  },
  ipRisk: {
    badgeReady: 'IP Risk Engine Ready',
    badgePending: 'IP Risk Engine Standby',
    hint: 'Integrated Bettbox IP risk scoring, privacy mask, and 24h local cache',
    title: 'Exit IP & Risk Detection',
    refresh: 'Refresh IP & Risk',
    privacyToggle: 'Privacy Mask',
    protectedMode: 'Protected Mode',
    riskScore: 'Fraud Score',
    riskChecking: 'Evaluating...',
    riskUnavailable: 'Risk unavailable',
    riskLow: 'Low Risk',
    riskMedium: 'Medium Risk',
    riskHigh: 'High Risk',
    riskVeryHigh: 'Very High Risk',
    riskAlertEnable: 'Auto-check IP risk',
    riskDetailTitle: 'IP Risk Details (Scamalytics)',
    forceRecheck: 'Force Recheck',
    cachedTag: 'Cached',
    freshTag: 'Live',
    tagProxy: 'Proxy',
    tagVPN: 'VPN',
    tagDatacenter: 'Datacenter',
    tagTor: 'Tor Exit',
    tagClean: 'No high-risk flags',
    asnLabel: 'ASN',
    ispLabel: 'ISP',
    locationLabel: 'Location',
    sourceLabel: 'Source',
    copyIp: 'Click to copy IP',
    copied: 'Copied',
  },
  updater: {
    channelLabel: 'Update Channel',
    channelTooltip:
      'Modified builds check JzCherry/clash-verge-bettbox directly. Official Upstream checks Clash Verge Rev releases and will overwrite the modified Bettbox features if installed.',
    channelCustom: 'ClashBox (Modified)',
    channelUpstream: 'Official (Upstream)',
    switchedToCustom: 'Switched to ClashBox update channel (This Repo)',
    switchedToUpstream: 'Switched to Official Upstream update channel',
    badgeCustom: 'ClashBox',
    badgeUpstream: 'Official',
    upstreamOverwriteWarning:
      'Official upstream channel active: installing the official release will overwrite the Bettbox toolbox features in this build.',
    installerLaunched: 'Installer verified. Launching setup and restarting...',
    manualDownloadTip:
      'No installer asset matched this platform; opened the release page for manual download.',
  },
}

const CATALOGS: Record<string, CustomMessages> = {
  zh: ZH_CN,
  zhtw: ZH_TW,
  en: EN_US,
}

export function resolveCustomMessages(language?: string): CustomMessages {
  const normalized = (language ?? '').toLowerCase()
  if (normalized.startsWith('zh-tw') || normalized === 'zhtw' || normalized.startsWith('zh-hk')) {
    return ZH_TW
  }
  if (normalized.startsWith('zh')) {
    return ZH_CN
  }
  return CATALOGS[normalized] ?? EN_US
}

export function applyCustomTranslations(i18n: I18nInstance, language?: string) {
  const targetLang = language || i18n.language || 'zh'
  const msg = resolveCustomMessages(targetLang)
  i18n.addResourceBundle(
    targetLang,
    'translation',
    {
      custom: {
        nav: msg.nav,
      },
      layout: {
        components: {
          navigation: {
            tabs: {
              unlock: msg.nav.connectivity,
            },
          },
        },
      },
    },
    true,
    true,
  )
}

export function useCustomMessages(): CustomMessages {
  const { i18n } = useTranslation()
  return resolveCustomMessages(i18n.language)
}
