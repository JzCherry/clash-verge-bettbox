import BarChartOutlinedIcon from '@mui/icons-material/BarChartOutlined'
import SpeedOutlinedIcon from '@mui/icons-material/SpeedOutlined'
import { type ComponentType, type ReactNode } from 'react'

import ConnectivityPage from '@/custom/pages/connectivity'
import SpeedTestPage from '@/custom/pages/speed-test'
import TrafficStatsPage from '@/custom/pages/traffic-stats'

export interface CustomNavEntry {
  key: 'speedtest' | 'traffic'
  label: string
  path: string
  icon: ReactNode[]
  Component: ComponentType
}

export const customNavEntries: CustomNavEntry[] = [
  {
    key: 'speedtest',
    label: 'custom.nav.speedtest',
    path: '/speedtest',
    icon: [<SpeedOutlinedIcon key="mui" />, <SpeedOutlinedIcon key="svg" />],
    Component: SpeedTestPage,
  },
  {
    key: 'traffic',
    label: 'custom.nav.traffic',
    path: '/traffic',
    icon: [<BarChartOutlinedIcon key="mui" />, <BarChartOutlinedIcon key="svg" />],
    Component: TrafficStatsPage,
  },
]

export { ConnectivityPage }
