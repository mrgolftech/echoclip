import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BRAND } from '../config/brand.js'
import './DemoLogin.css'

export default function DemoLogin({ authenticate }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const handleSubmit = (e) => {
    e.preventDefault(); setError(''); setLoading(true)
    const r = authenticate(password)
    if (!r.success) setError(r.error)
    setLoading(false)
  }
  return (
    <div className="demo-login"><div className="demo-login-container">
      <div className="logo"><img src={BRAND.logo} alt={BRAND.name} className="logo-img" /><h1 className="logo-text">{BRAND.name}</h1><p className="logo-subtitle">{BRAND.tagline} · 试用体验</p></div>
      <form onSubmit={handleSubmit} className="demo-form">
        <div className="input-group"><input type="password" placeholder="请输入试用口令" value={password} onChange={(e) => setPassword(e.target.value)} className="password-input" autoFocus /></div>
        <button type="submit" className="submit-btn" disabled={loading}>{loading ? '验证中...' : '开始体验'}</button>
        {error && <div className="error-message">{error}</div>}
      </form>
      <div className="demo-notice"><p>试用期间，收藏和本子仅保存在当前浏览器本地</p><p>已有账号？<Link to="/login">前往账号登录</Link></p></div>
    </div></div>
  )
}
