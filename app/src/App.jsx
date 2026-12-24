// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only (禁止商用).
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import Navbar from './components/Navbar'
import { AUTH_TOKEN_KEY, AUTH_USER_KEY } from './config/app-contract.js'
import { appShellForPath, SIDEBAR_STORAGE_KEY } from './lib/navigation.js'
import { applyTheme, getStoredTheme } from './lib/theme.js'
import { notifyNativeAppReady } from './lib/native.js'
import api, { clearApiCache } from './services/api'
import './App.css'

const Login = lazy(() => import('./pages/Login'))
const Activate = lazy(() => import('./pages/Activate'))
const DemoExperience = lazy(() => import('./pages/DemoExperience'))
const Home = lazy(() => import('./pages/Home'))
const Episode = lazy(() => import('./pages/Episode'))
const Search = lazy(() => import('./pages/Search'))
const Favorites = lazy(() => import('./pages/Favorites'))
const Notebooks = lazy(() => import('./pages/Notebooks'))
const NotebookDetail = lazy(() => import('./pages/NotebookDetail'))
const ReviewStats = lazy(() => import('./pages/ReviewStats'))
const Settings = lazy(() => import('./pages/Settings'))
const SettingsDetail = lazy(() => import('./pages/SettingsDetail'))
const AdminPanel = lazy(() => import('./pages/AdminPanel'))

const readStoredUser = () => { try { return JSON.parse(localStorage.getItem(AUTH_USER_KEY) || 'null') } catch { return null } }
const Fallback = <div className="page-loading">加载中…</div>

applyTheme(getStoredTheme(), { persist: false })

function SiteNoticeBanner() {
  const [notice, setNotice] = useState('')
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('echoclip_dismissed_notice') || '')
  useEffect(() => {
    let active = true
    const load = () => api.getSiteNotice().then((r) => { if (active) setNotice(String(r?.data?.siteNotice || '').trim()) }).catch(() => {})
    load()
    const onUpdate = () => { clearApiCache('/api/site-notice'); load() }
    window.addEventListener('site-notice-updated', onUpdate)
    return () => { active = false; window.removeEventListener('site-notice-updated', onUpdate) }
  }, [])
  if (!notice || notice === dismissed) return null
  return (
    <div className="site-notice-banner" role="status">
      <span className="site-notice-text">{notice}</span>
      <button type="button" className="site-notice-close" aria-label="关闭公告" onClick={() => { sessionStorage.setItem('echoclip_dismissed_notice', notice); setDismissed(notice) }}>×</button>
    </div>
  )
}

function ProtectedLayout({ user, onLogout, onUserUpdate }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true')
  const toggle = useCallback(() => setCollapsed((c) => (localStorage.setItem(SIDEBAR_STORAGE_KEY, String(!c)), !c)), [])
  return (
    <div className={'app-shell ' + (collapsed ? 'sidebar-collapsed' : '')}>
      <Navbar user={user} collapsed={collapsed} onToggleCollapsed={toggle} onLogout={onLogout} />
      <main className="app-main"><SiteNoticeBanner /><Suspense fallback={Fallback}><Routes>
        <Route path="/" element={<Home />} />
        <Route path="/search" element={<Search />} />
        <Route path="/favorites" element={<Favorites />} />
        <Route path="/notebooks" element={<Notebooks />} />
        <Route path="/notebooks/:notebookId/review" element={<NotebookDetail />} />
        <Route path="/review-stats" element={<ReviewStats />} />
        <Route path="/settings" element={<Settings user={user} onLogout={onLogout} />} />
        <Route path="/settings/admin" element={<AdminPanel user={user} />} />
        <Route path="/settings/:section" element={<SettingsDetail user={user} onUserUpdate={onUserUpdate} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes></Suspense></main>
    </div>
  )
}

export default function App() {
  const { pathname } = useLocation()
  const [user, setUser] = useState(readStoredUser)
  const authenticated = Boolean(localStorage.getItem(AUTH_TOKEN_KEY))
  const activationRoute = pathname.startsWith('/activate/')
  const publicRoute = pathname === '/login' || pathname === '/demo' || activationRoute
  const handleLogin = useCallback((p) => { clearApiCache(); setUser(p?.user || p || readStoredUser()) }, [])
  const handleLogout = useCallback(() => {
    clearApiCache()
    for (const k of [AUTH_TOKEN_KEY, AUTH_USER_KEY, 'auth_token', 'auth_user', 'demo_authenticated', 'demo_auth_expiry']) localStorage.removeItem(k)
    setUser(null)
  }, [])
  const handleUserUpdate = useCallback((updates) => setUser((cur) => {
    const next = { ...(cur || {}), ...updates }
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(next))
    return next
  }), [])
  useEffect(() => {
    const onExp = () => setUser(null)
    window.addEventListener('auth-expired', onExp)
    return () => window.removeEventListener('auth-expired', onExp)
  }, [])
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(notifyNativeAppReady))
    return () => cancelAnimationFrame(id)
  }, [])

  if (!authenticated && !publicRoute) return <Navigate to="/login" replace />
  if (pathname === '/demo') return <Suspense fallback={Fallback}><DemoExperience /></Suspense>
  if (activationRoute) return <Suspense fallback={Fallback}><Activate token={pathname.slice('/activate/'.length)} onActivated={handleLogin} /></Suspense>
  if (pathname === '/login') return authenticated ? <Navigate to="/" replace /> : <Suspense fallback={Fallback}><Login onLogin={handleLogin} /></Suspense>
  if (appShellForPath(pathname) === 'episode') {
    return <main className="episode-app-main"><Suspense fallback={Fallback}><Routes><Route path="/episode/:episode" element={<Episode />} /></Routes></Suspense></main>
  }
  return <ProtectedLayout user={user} onLogout={handleLogout} onUserUpdate={handleUserUpdate} />
}
