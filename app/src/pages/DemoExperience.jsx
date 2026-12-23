import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import DemoLogin from './DemoLogin'
import Episode from './Episode'
import { DEMO_EPISODE, getDemoCounts } from '../lib/demo-storage.js'
import { useDemoAuth } from '../hooks/useDemoAuth.js'
import './DemoExperience.css'

export default function DemoExperience() {
  const { isAuthenticated, isLoading, login } = useDemoAuth()
  const [counts, setCounts] = useState(getDemoCounts)
  useEffect(() => {
    const update = () => setCounts(getDemoCounts())
    window.addEventListener('demo-storage-changed', update)
    return () => window.removeEventListener('demo-storage-changed', update)
  }, [])
  if (isLoading) return <div className="demo-loading" aria-label="正在加载试用">加载中…</div>
  if (!isAuthenticated) return <DemoLogin authenticate={login} />
  return (
    <div className="demo-experience">
      <div className="demo-banner">试用体验中 · 收藏和本子仅保存在本地<Link to="/login">前往账号登录 →</Link></div>
      <Episode demoMode demoEpisode={DEMO_EPISODE} />
      <aside className="demo-counts" aria-label="试用收藏和本子"><span>★ {counts.favorites}</span><span>▰ {counts.notebooks}</span></aside>
    </div>
  )
}
