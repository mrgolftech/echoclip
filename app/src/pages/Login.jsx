import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import api from '../services/api'
import { AUTH_TOKEN_KEY, AUTH_USER_KEY } from '../config/app-contract.js'
import { BRAND } from '../config/brand.js'
import { detectDeviceName, getOrCreateDeviceId } from '../lib/device.js'
import { subscribeThemeChange, toggleThemeMode } from '../lib/theme.js'
import { Icon } from '../components/Icons.jsx'
import './Login.css'

const HIGHLIGHTS = [
  { icon: 'play', title: '地道短视频精听', desc: '逐句中英字幕同步，自由变速与单句循环' },
  { icon: 'headphones', title: '点词即查真人发音', desc: '内置双语词典与英美真人音标，所见即所学' },
  { icon: 'sparkles', title: '生词本与艾宾浩斯复习', desc: '收藏高频表达，构建个人专属语料库' },
]
const extractCode = (v) => v.trim().match(/activate\/([a-zA-Z0-9_-]+)/)?.[1] || v.trim()

export default function Login({ onLogin }) {
  const navigate = useNavigate()
  const [authMode, setAuthMode] = useState('login')
  const [inviteCode, setInviteCode] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [registerConfirm, setRegisterConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains('dark'))
  const [modal, setModal] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [modalError, setModalError] = useState('')
  const [accountPhone, setAccountPhone] = useState('')
  const [resetToken, setResetToken] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [modalLoading, setModalLoading] = useState(false)
  const [resetComplete, setResetComplete] = useState(false)

  useEffect(() => subscribeThemeChange(({ isDark: d }) => setIsDark(d)), [])
  const switchMode = (m) => { setAuthMode(m); setError('') }
  const closeModal = () => {
    if (modalLoading) return
    setModal(''); setRecoveryCode(''); setModalError(''); setAccountPhone('')
    setResetToken(''); setNewPassword(''); setConfirmPassword(''); setResetComplete(false)
  }

  const runModal = async (fn, fallbackMsg) => {
    setModalLoading(true); setModalError('')
    try { await fn() } catch (err) { setModalError(err.message || fallbackMsg) } finally { setModalLoading(false) }
  }
  const findAccount = () => {
    const code = extractCode(recoveryCode)
    if (!code) return setModalError('请输入注册码')
    setAccountPhone('')
    runModal(async () => {
      const r = await api.getActivationInfo(code)
      if (r?.success === false) throw new Error(r.message || '注册码无效')
      if (!r?.phone) throw new Error('该注册码尚未注册账号')
      setAccountPhone(r.phone)
    }, '查询失败')
  }
  const verifyResetCode = () => {
    const code = extractCode(recoveryCode)
    if (!code) return setModalError('请输入注册码')
    runModal(async () => {
      const r = await api.verifyActivationLink(code)
      if (r?.success === false) throw new Error(r.message || '验证失败')
      setResetToken(code); setAccountPhone(r?.phone || r?.data?.phone || '')
    }, '验证失败')
  }
  const resetPassword = () => {
    if (newPassword.length < 6) return setModalError('新密码长度至少 6 位')
    if (newPassword !== confirmPassword) return setModalError('两次输入的密码不一致')
    runModal(async () => {
      const r = await api.resetPasswordByLink(resetToken, newPassword)
      if (r?.success === false) throw new Error(r.message || '重置失败')
      setResetComplete(true)
    }, '重置失败')
  }

  const handleSubmit = async (e) => {
    e.preventDefault(); setError('')
    const isReg = authMode === 'register'
    if (isReg) {
      if (!extractCode(inviteCode)) return setError('请输入注册码')
      if (!/^1[3-9]\d{9}$/.test(phone.trim())) return setError('请输入正确的 11 位手机号')
      if (password.length < 6) return setError('密码长度至少 6 位')
      if (password !== registerConfirm) return setError('两次输入的密码不一致')
    }
    setLoading(true)
    try {
      const deviceId = getOrCreateDeviceId(), deviceName = detectDeviceName()
      const r = isReg
        ? await api.register({ code: extractCode(inviteCode), phone: phone.trim(), password, deviceId, deviceName })
        : await api.login(phone.trim(), password, deviceId, deviceName)
      if (r.success && r.data?.token) {
        localStorage.setItem(AUTH_TOKEN_KEY, r.data.token)
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(r.data.user))
        onLogin?.(r.data); navigate('/')
      } else setError(r.error || r.message || (isReg ? '注册失败' : '登录失败'))
    } catch (err) {
      setError(err instanceof TypeError ? '网络错误，请重试' : err.message || (isReg ? '注册失败' : '登录失败'))
    } finally { setLoading(false) }
  }

  const isReg = authMode === 'register'
  return (
    <div className="login-stage">
      <div className="login-ambient" aria-hidden="true"><span className="ambient-orb orb-1" /><span className="ambient-orb orb-2" /><span className="ambient-orb orb-3" /><div className="ambient-grid" /></div>
      <button type="button" className="login-theme-btn" onClick={toggleThemeMode} title={isDark ? '切换浅色模式' : '切换深色模式'} aria-label={isDark ? '切换浅色模式' : '切换深色模式'}><Icon name={isDark ? 'sun' : 'moon'} size={18} /></button>

      <div className="login-shell">
        <section className="login-showcase">
          <div className="login-brand-row">
            <img src={BRAND.logo} alt={BRAND.name} className="login-brand-logo" />
            <div className="login-brand-meta"><strong>{BRAND.name}</strong><span>{BRAND.badge}</span></div>
            <div className="eq-bars" aria-hidden="true"><i /><i /><i /><i /><i /></div>
          </div>
          <h1 className="login-headline">像刷视频一样<br /><span>沉浸式精听地道英语</span></h1>
          <div className="login-highlights">{HIGHLIGHTS.map((item, idx) => (
            <div key={item.title} className="highlight-item" style={{ '--stagger': idx }}>
              <div className="highlight-icon"><Icon name={item.icon} size={18} /></div>
              <div><h3>{item.title}</h3><p>{item.desc}</p></div>
            </div>
          ))}</div>
        </section>

        <section className="login-card-wrap">
          <div className="login-card">
            <div className="login-card-head">
              <div className="login-mobile-brand"><img src={BRAND.logo} alt={BRAND.name} /><strong>{BRAND.name}</strong><div className="eq-bars eq-bars-sm" aria-hidden="true"><i /><i /><i /><i /></div></div>
              <h2>{isReg ? '注册新账号' : '欢迎回来'}</h2>
              <p>{isReg ? '输入管理员发放的注册码即可完成开通' : '登录您的 ' + BRAND.name + ' 学习账号'}</p>
            </div>
            <div className="login-mode-tabs" role="tablist" aria-label="认证方式">
              <button type="button" role="tab" aria-selected={!isReg} className={!isReg ? 'active' : ''} onClick={() => switchMode('login')}>账号登录</button>
              <button type="button" role="tab" aria-selected={isReg} className={isReg ? 'active' : ''} onClick={() => switchMode('register')}>注册码注册</button>
            </div>
            <form onSubmit={handleSubmit} className="login-form">
              {isReg && <div className="login-field"><label htmlFor="login-code">注册码</label><div className="login-input-wrap"><Icon name="gift" size={17} className="input-leading-icon" /><input id="login-code" type="text" value={inviteCode} onChange={(e) => setInviteCode(e.target.value.toUpperCase())} placeholder="请输入注册码（如 ECHO-XXXX-XXXX）" autoComplete="off" required /></div></div>}
              <div className="login-field"><label htmlFor="login-phone">手机号</label><div className="login-input-wrap"><Icon name="phone" size={17} className="input-leading-icon" /><input id="login-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="请输入手机号" autoComplete="username" required autoFocus={!isReg} /></div></div>
              <div className="login-field"><label htmlFor="login-password">{isReg ? '设置密码' : '密码'}</label><div className="login-input-wrap">
                <Icon name="lock" size={17} className="input-leading-icon" />
                <input id="login-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={isReg ? '请设置至少 6 位登录密码' : '请输入登录密码'} autoComplete={isReg ? 'new-password' : 'current-password'} required />
                <button type="button" className="input-trailing-btn" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? '隐藏密码' : '显示密码'}><Icon name={showPassword ? 'eyeOff' : 'eye'} size={17} /></button>
              </div></div>
              {isReg && <div className="login-field"><label htmlFor="login-confirm">确认密码</label><div className="login-input-wrap"><Icon name="lock" size={17} className="input-leading-icon" /><input id="login-confirm" type={showPassword ? 'text' : 'password'} value={registerConfirm} onChange={(e) => setRegisterConfirm(e.target.value)} placeholder="请再次输入密码" autoComplete="new-password" required /></div></div>}
              {error && <div className="login-error" role="alert">{error}</div>}
              <button type="submit" className="login-submit" disabled={loading}>{loading ? <span className="btn-spinner" /> : <Icon name="play" size={15} />}<span>{loading ? (isReg ? '正在注册...' : '正在登录...') : (isReg ? '验证注册码并登录' : '立即登录')}</span></button>
              <div className="login-links"><button type="button" onClick={() => setModal('account')}>忘记账号</button><span aria-hidden="true">·</span><button type="button" onClick={() => setModal('password')}>忘记密码</button></div>
            </form>
          </div>
          <p className="login-footnote">{BRAND.copyright}</p>
        </section>
      </div>

      {modal && (
        <div className="login-modal-overlay" onClick={closeModal}>
          <div className="login-modal" role="dialog" aria-modal="true" aria-label={modal === 'account' ? '忘记账号' : '忘记密码'} onClick={(e) => e.stopPropagation()}>
            <header><h2>{modal === 'account' ? '忘记账号' : '忘记密码'}</h2><button type="button" className="modal-close-btn" aria-label="关闭" onClick={closeModal}><Icon name="x" size={18} /></button></header>
            {modal === 'password' && resetComplete ? <p className="login-modal-success">密码重置成功！请关闭窗口后登录。</p> : <>
              {!resetToken && <>
                <p className="login-modal-desc">{modal === 'account' ? '请输入您注册时使用的注册码，查询绑定手机号。' : '请输入您注册时使用的注册码以验证身份。'}</p>
                <input type="text" value={recoveryCode} onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())} placeholder="请输入注册码（如 ECHO-XXXX-XXXX）" />
                <small>如之前使用激活链接注册，也可直接粘贴原链接。</small>
              </>}
              {accountPhone && <p className="login-account-result">账号（手机号）：<strong>{accountPhone}</strong></p>}
              {modal === 'password' && resetToken && <div className="login-reset-fields">
                <input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="新密码（至少 6 位）" />
                <input type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="确认新密码" />
              </div>}
              {modalError && <p className="login-modal-error">{modalError}</p>}
              {modal === 'account'
                ? <button type="button" className="login-modal-primary" disabled={modalLoading} onClick={findAccount}>{modalLoading ? '查询中…' : '查询账号'}</button>
                : resetToken
                  ? <button type="button" className="login-modal-primary" disabled={modalLoading} onClick={resetPassword}>{modalLoading ? '重置中…' : '确认重置密码'}</button>
                  : <button type="button" className="login-modal-primary" disabled={modalLoading} onClick={verifyResetCode}>{modalLoading ? '验证中…' : '下一步'}</button>}
            </>}
          </div>
        </div>
      )}
    </div>
  )
}
