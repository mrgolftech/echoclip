import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import api from '../services/api.js'
import { AUTH_TOKEN_KEY } from '../config/app-contract.js'
import { detectDeviceName, getOrCreateDeviceId } from '../lib/device.js'
import './Activate.css'

export default function Activate({ token, onActivated }) {
  const navigate = useNavigate()
  const [info, setInfo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [activated, setActivated] = useState(false)
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [email, setEmail] = useState('')

  useEffect(() => {
    let cancelled = false
    api.getActivationInfo(token).then((r) => {
      if (cancelled) return
      if (r?.success === false) throw new Error(r.message || '链接无效')
      setInfo(r?.data ?? r)
    }).catch((err) => { if (!cancelled) setError(err.message || '获取链接信息失败') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [token])

  const activate = async (payload) => {
    setSubmitting(true); setError('')
    try {
      const r = await api.activateAccount(token, { ...payload, deviceId: getOrCreateDeviceId(), deviceName: detectDeviceName() })
      if (r?.success === false) throw new Error(r.message || '激活失败')
      const p = r?.data ?? r, authToken = r?.token || p?.token
      if (authToken) { localStorage.setItem(AUTH_TOKEN_KEY, authToken); onActivated?.(p); sessionStorage.setItem('justActivated', '1'); navigate('/') }
      else setActivated(true)
    } catch (err) { setError(err.message || '激活失败') } finally { setSubmitting(false) }
  }

  const submitRegistration = (e) => {
    e.preventDefault()
    const p = phone.trim(), em = email.trim()
    if (!/^1[3-9]\d{9}$/.test(p)) return setError('手机号格式不正确')
    if (password.length < 6) return setError('密码至少 6 位')
    if (password !== confirmPassword) return setError('两次输入的密码不一致')
    if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return setError('邮箱格式不正确')
    activate({ phone: p, password, ...(em ? { email: em } : {}) })
  }

  if (loading) return <div className="activate-page"><div className="activate-card">加载中…</div></div>
  if (error && !info) return <div className="activate-page"><div className="activate-card activate-center"><div className="activate-icon">❌</div><h1>链接无效</h1><p className="activate-error">{error}</p><button type="button" className="activate-primary" onClick={() => navigate('/login')}>返回登录</button></div></div>
  if (activated || info?.used) return <div className="activate-page"><div className="activate-card activate-center"><div className="activate-icon">✅</div><h1>{activated ? '账号激活成功' : '该账号已激活'}</h1><p>{activated ? '您现在可以使用账号密码登录了' : '请直接使用账号密码登录'}</p>{info?.phone && <p className="activate-account">账号：<strong>{info.phone}</strong></p>}<button type="button" className="activate-primary" onClick={() => navigate('/login')}>去登录</button></div></div>
  if (info?.status === 'pending') return <div className="activate-page"><form className="activate-card" onSubmit={submitRegistration}><h1>激活您的账号</h1><p>请填写以下信息完成激活</p><label>手机号 *</label><input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="请输入您的手机号" /><label>设置密码 *</label><input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 6 位" /><label>确认密码 *</label><input type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="再次输入密码" /><label>邮箱（选填）</label><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="可用于后续找回密码" />{error && <p className="activate-error">{error}</p>}<button className="activate-primary" type="submit" disabled={submitting}>{submitting ? '激活中…' : '激活账号并登录'}</button><small>请保存好您的激活链接，后续可用于找回账号密码。</small></form></div>
  return <div className="activate-page"><div className="activate-card"><h1>账号激活</h1><div className="activate-account"><span>手机号（账号）</span><strong>{info?.phone}</strong></div><div className="activate-account"><span>初始密码</span><strong>{info?.password}</strong></div><p>请妥善保存您的账号密码，激活后即可登录使用。</p>{error && <p className="activate-error">{error}</p>}<button type="button" className="activate-primary" disabled={submitting} onClick={() => activate({})}>{submitting ? '激活中…' : '激活账号'}</button></div></div>
}
