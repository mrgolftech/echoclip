export const NAV_BREAKPOINT_PX = 768
export const SIDEBAR_STORAGE_KEY = 'sidebarCollapsed'
export const SIDEBAR_WIDTHS = { expanded: 224, collapsed: 72 }
export const PRIMARY_NAV_ITEMS = [
  { to: '/', label: '首页', icon: 'home' }, { to: '/favorites', label: '收藏', icon: 'heart' },
  { to: '/notebooks', label: '复习', icon: 'bookOpen' }, { to: '/settings', label: '设置', icon: 'settings' },
]
export const navigationKindForWidth = (w) => w >= NAV_BREAKPOINT_PX ? 'desktop-sidebar' : 'mobile-bottom-nav'
export const appShellForPath = (p) => /^\/episode\/[^/]+\/?$/.test(p) ? 'episode' : 'primary'
