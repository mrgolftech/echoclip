export const NAV_BREAKPOINT_PX = 768
export const SIDEBAR_STORAGE_KEY = 'sidebarCollapsed'
export const SIDEBAR_WIDTHS = { expanded: 224, collapsed: 72 }

// Mobile bottom bar: strictly 4 core tabs (Home / Clips / Vocab / Me)
export const PRIMARY_NAV_ITEMS = [
  { to: '/', label: '首页', icon: 'home' },
  { to: '/clips', label: '语境', icon: 'film' },
  { to: '/vocab', label: '背词', icon: 'graduationCap' },
  { to: '/settings', label: '我的', icon: 'user' },
]

// PC sidebar: grouped sections for richer workspace navigation
export const SIDEBAR_NAV_GROUPS = [
  {
    title: '学习',
    items: [
      { to: '/', label: '首页', shortLabel: '首页', icon: 'home' },
      { to: '/clips', label: '原声语境', shortLabel: '语境', icon: 'film' },
      { to: '/vocab', label: '背词计划', shortLabel: '背词', icon: 'graduationCap' },
    ],
  },
  {
    title: '语料',
    items: [
      { to: '/notebooks', label: '复习本', shortLabel: '复习', icon: 'bookOpen' },
      { to: '/favorites', label: '收藏夹', shortLabel: '收藏', icon: 'heart' },
      { to: '/review-stats', label: '学习统计', shortLabel: '统计', icon: 'barChart' },
    ],
  },
  {
    title: '系统',
    items: [
      { to: '/settings', label: '设置', shortLabel: '设置', icon: 'settings' },
    ],
  },
]

export const navigationKindForWidth = (w) => w >= NAV_BREAKPOINT_PX ? 'desktop-sidebar' : 'mobile-bottom-nav'
export const appShellForPath = (p) => /^\/episode\/[^/]+\/?$/.test(p) ? 'episode' : 'primary'
