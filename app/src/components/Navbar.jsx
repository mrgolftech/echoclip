import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { PRIMARY_NAV_ITEMS, SIDEBAR_NAV_GROUPS } from '../lib/navigation.js'
import { BRAND } from '../config/brand.js'
import { subscribeThemeChange, toggleThemeMode } from '../lib/theme.js'
import { Icon } from './Icons.jsx'
import './Navbar.css'

export default function Navbar({ user, collapsed = false, onToggleCollapsed, onLogout }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [query, setQuery] = useState(() => searchParams.get('q') || '')
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false)
  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains('dark'))

  useEffect(() => subscribeThemeChange(({ isDark: d }) => setIsDark(d)), [])
  useEffect(() => { if (pathname === '/search') setQuery(searchParams.get('q') || '') }, [pathname, searchParams])

  const handleSearch = (e) => {
    e.preventDefault()
    const t = query.trim()
    if (t) { setMobileSearchOpen(false); navigate('/search?q=' + encodeURIComponent(t)) }
    else navigate('/search')
  }
  const active = (to) => (to === '/' ? pathname === '/' : pathname.startsWith(to))
  const showLogout = pathname !== '/login' && pathname !== '/demo'
  const displayName = user?.nickname || user?.name || '个人设置'

  return <>
    <header className="yt-topbar">
      <div className="yt-topbar-left">
        <button type="button" className="yt-icon-btn yt-menu-btn" onClick={onToggleCollapsed} title={collapsed ? '展开侧边栏' : '收起侧边栏'} aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}>
          <Icon name="menu" size={20} />
        </button>
        <Link to="/" className="yt-brand">
          <img src={BRAND.logo} alt={BRAND.name} className="yt-brand-logo" />
          <span className="yt-brand-wordmark"><strong>{BRAND.name}</strong><sup>{BRAND.badge}</sup></span>
        </Link>
      </div>

      <form className={'yt-search-form ' + (mobileSearchOpen ? 'mobile-open' : '')} onSubmit={handleSearch}>
        {mobileSearchOpen && <button type="button" className="yt-icon-btn yt-search-back" onClick={() => setMobileSearchOpen(false)} aria-label="关闭搜索"><Icon name="arrowLeft" size={20} /></button>}
        <div className="yt-search-box">
          <Icon name="search" size={16} className="yt-search-prefix" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索字幕里的英文、中文或主题..." aria-label="搜索课程字幕" />
          {query && <button type="button" className="yt-search-clear" onClick={() => setQuery('')} aria-label="清空"><Icon name="x" size={15} /></button>}
        </div>
        <button type="submit" className="yt-search-submit" aria-label="搜索">{mobileSearchOpen ? '搜索' : <Icon name="search" size={17} />}</button>
      </form>

      <div className="yt-topbar-right">
        <button type="button" className="yt-icon-btn yt-mobile-search-trigger" onClick={() => setMobileSearchOpen(true)} aria-label="搜索"><Icon name="search" size={20} /></button>
        <button type="button" className="yt-icon-btn" onClick={toggleThemeMode} title={isDark ? '切换浅色模式' : '切换深色模式'} aria-label={isDark ? '切换浅色模式' : '切换深色模式'}><Icon name={isDark ? 'sun' : 'moon'} size={19} /></button>
        <Link to="/settings" className="yt-icon-btn yt-user-link" title={displayName} aria-label={displayName}><Icon name="user" size={20} strokeWidth={1.9} /></Link>
      </div>
    </header>

    <aside className={'sidebar ' + (collapsed ? 'collapsed' : '')}>
      <nav className="sidebar-nav" aria-label="主导航">
        {SIDEBAR_NAV_GROUPS.map((group, gi) => (
          <div className="sidebar-group" key={group.title}>
            {gi > 0 && <div className="sidebar-group-sep" />}
            <span className="sidebar-group-title">{group.title}</span>
            {group.items.map((item) => (
              <Link key={item.to} to={item.to} title={collapsed ? item.label : undefined} className={'side-link ' + (active(item.to) ? 'active' : '')}>
                <Icon name={item.icon} size={20} strokeWidth={active(item.to) ? 2.2 : 1.8} />
                <span className="side-link-label">{item.label}</span>
                <span className="side-link-short">{item.shortLabel || item.label}</span>
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-divider" />
      <div className="sidebar-footer">
        {showLogout && <button className="sidebar-logout" type="button" onClick={() => onLogout?.()} title={collapsed ? '退出登录' : undefined}><Icon name="logOut" size={17} /><span>退出登录</span></button>}
        <small>{BRAND.copyright}</small>
      </div>
    </aside>

    <nav className="mobile-bottom-nav" aria-label="底部导航">
      {PRIMARY_NAV_ITEMS.map((item) => (
        <Link key={item.to} to={item.to} className={active(item.to) ? 'active' : ''}>
          <Icon name={item.icon} size={22} strokeWidth={active(item.to) ? 2.3 : 1.8} /><span>{item.label}</span>
        </Link>
      ))}
    </nav>
  </>
}
