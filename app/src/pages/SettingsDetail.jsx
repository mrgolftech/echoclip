import { Link, useNavigate, useParams } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import api from '../services/api'
import { getOrCreateDeviceId } from '../lib/device.js'
import { Icon } from '../components/Icons'
import { BRAND } from '../config/brand.js'
import {
  cancelOfflineDownload,
  clearOfflineCache,
  clearWebAssetCache,
  deleteOfflineEpisode,
  formatBytes,
  getWebAssetCacheStats,
  listOfflineCache,
  subscribeOfflineEvents,
  supportsOfflineCache,
  supportsWebAssetCache,
} from '../lib/native.js'
import './SettingsDetail.css'

const TITLES = { profile: '修改资料', devices: '设备管理', offline: '离线缓存管理', feedback: '意见反馈', more: '更多设置', about: '关于 ' + BRAND.name }
const FEEDBACK_TYPES = [['suggestion', '功能建议'], ['bug', 'Bug反馈'], ['content', '内容问题'], ['other', '其他']]
const MORE_LINKS = [
  { to: '/settings/devices', icon: 'monitor', label: '设备管理' },
  { to: '/settings/feedback', icon: 'messageSquare', label: '意见反馈' },
  { to: '/settings/about', icon: 'info', label: '关于 ' + BRAND.name },
]

function formatDeviceDate(raw) {
  if (!raw) return '--'
  const d = new Date(raw)
  if (isNaN(d)) return raw
  const p = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
}

export default function SettingsDetail({ user, onUserUpdate }) {
  const navigate = useNavigate()
  const { section } = useParams()
  const [devices, setDevices] = useState([])
  const [nickname, setNickname] = useState(user?.nickname || user?.name || '')
  const [email, setEmail] = useState(user?.email || '')
  const [feedbackType, setFeedbackType] = useState('')
  const [feedback, setFeedback] = useState('')
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [pwd, setPwd] = useState({ old: '', next: '', confirm: '' })
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState({ type: '', text: '' })
  const currentDeviceId = useMemo(() => getOrCreateDeviceId(), [])
  const offlineSupported = useMemo(() => supportsOfflineCache(), [])
  const webCacheSupported = useMemo(() => supportsWebAssetCache(), [])
  const [offlineData, setOfflineData] = useState(() => (offlineSupported ? listOfflineCache() : { totalBytes: 0, cachedCount: 0, items: [] }))
  const [webCacheStats, setWebCacheStats] = useState(() => (webCacheSupported ? getWebAssetCacheStats() : { fileCount: 0, totalBytes: 0, ready: false }))

  useEffect(() => {
    if (section !== 'offline' || !offlineSupported) return undefined
    setOfflineData(listOfflineCache())
    if (webCacheSupported) setWebCacheStats(getWebAssetCacheStats())
    return subscribeOfflineEvents(() => setOfflineData(listOfflineCache()))
  }, [offlineSupported, section, webCacheSupported])

  useEffect(() => {
    if (section !== 'devices') return
    api.getDevices().then((d) => setDevices((d.data || d || []).map((dev) => ({ ...dev, is_current: String(dev.device_id) === String(currentDeviceId) })))).catch(() => setDevices([]))
  }, [currentDeviceId, section])

  useEffect(() => {
    if (!toast.text) return
    const t = setTimeout(() => setToast({ type: '', text: '' }), 3000)
    return () => clearTimeout(t)
  }, [toast])

  const submitFeedback = async (e) => {
    e.preventDefault()
    if (!feedbackType) return alert('请选择反馈类型')
    if (feedback.trim().length < 10) return alert('详细描述至少需要10个字')
    try {
      const res = await api.submitFeedback({ type: feedbackType, content: feedback.trim() })
      if (res?.success === false) return alert('提交失败：' + (res.message || '未知错误'))
      alert('感谢您的反馈！'); setFeedback(''); setFeedbackType(''); navigate('/settings')
    } catch (err) { alert('提交失败：' + (err.message || '未知错误')) }
  }

  const saveProfile = async () => {
    const name = nickname.trim(), em = email.trim()
    if (!name) return alert('请输入昵称')
    setSaving(true)
    try {
      const re = await api.updateProfile({ nickname: name })
      if (em) try { await api.updateEmail?.(em) } catch {}
      if (re?.success !== false) { onUserUpdate?.({ nickname: name, ...(em ? { email: em } : {}) }); setToast({ type: 'success', text: '保存成功！' }) }
      else setToast({ type: 'error', text: '保存失败：' + (re?.message || '未知错误') })
    } catch (e) { setToast({ type: 'error', text: '保存失败：' + (e.message || '未知错误') }) }
    finally { setSaving(false) }
  }

  const changePassword = async () => {
    setToast({ type: '', text: '' })
    if (!pwd.old || !pwd.next || !pwd.confirm) return setToast({ type: 'error', text: '请填写所有密码字段' })
    if (pwd.next.length < 6) return setToast({ type: 'error', text: '新密码长度至少 6 位' })
    if (pwd.next !== pwd.confirm) return setToast({ type: 'error', text: '两次输入的新密码不一致' })
    if (pwd.old === pwd.next) return setToast({ type: 'error', text: '新密码不能与原密码相同' })
    try {
      const re = await api.changePassword(pwd.old, pwd.next)
      if (re?.success === false) return setToast({ type: 'error', text: re.message || '修改失败' })
      setToast({ type: 'success', text: '密码修改成功！' })
      setTimeout(() => { setPwd({ old: '', next: '', confirm: '' }); setToast({ type: '', text: '' }); setPasswordOpen(false) }, 1500)
    } catch (e) { setToast({ type: 'error', text: e.message || '修改失败' }) }
  }

  const removeDevice = async (id) => {
    try { await api.removeDevice(id); setDevices((cur) => cur.filter((d) => d.id !== id)); setToast({ type: 'success', text: '设备已移除' }) }
    catch (err) { setToast({ type: 'error', text: err.message || '移除设备失败' }) }
  }

  return (
    <section className="settings-detail">
      {toast.text && <div className={'toast toast-' + toast.type}>{toast.text}</div>}
      <Link to="/settings" className="back"><Icon name="arrowLeft" size={18} /> 返回</Link>
      <h1>{TITLES[section] || '设置'}</h1>

      {section === 'profile' && <>
        <div className="settings-card">
          <label className="field-label">昵称</label>
          <div className="input-wrap">
            <input value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={20} placeholder="请输入昵称" />
            <span className="char-count">{nickname.length} / 20</span>
          </div>
        </div>
        <div className="settings-card">
          <label className="field-label">邮箱（选填）</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="请输入邮箱地址" />
        </div>
        <div className="settings-card">
          <button className="expand-toggle" onClick={() => setPasswordOpen(!passwordOpen)} type="button">
            <span>密码修改</span><Icon name={passwordOpen ? 'chevronUp' : 'chevronRight'} size={18} />
          </button>
          {passwordOpen && <div className="password-fields">
            <input type="password" value={pwd.old} onChange={(e) => setPwd((p) => ({ ...p, old: e.target.value }))} placeholder="当前密码" />
            <input type="password" value={pwd.next} onChange={(e) => setPwd((p) => ({ ...p, next: e.target.value }))} placeholder="新密码（至少6位）" />
            <input type="password" value={pwd.confirm} onChange={(e) => setPwd((p) => ({ ...p, confirm: e.target.value }))} placeholder="确认新密码" />
            <button className="save-btn" onClick={changePassword}>修改密码</button>
          </div>}
        </div>
        <button className="save-btn" onClick={saveProfile} disabled={saving}>{saving ? '保存中...' : '保存资料'}</button>
      </>}

      {section === 'devices' && (
        <div className="settings-card">
          <p className="muted">最多可登录3台设备</p>
          {devices.length ? devices.map((dev) => (
            <article key={dev.id} className="device-row">
              <div className="device-icon"><Icon name="monitor" size={20} /></div>
              <div className="device-info">
                <b>{dev.name || dev.device_name || 'Unknown Device'}</b>
                <span>{dev.is_current ? <span className="device-current">当前设备</span> : <>最后登录：{formatDeviceDate(dev.last_login_at)}</>}</span>
              </div>
              {!dev.is_current && <button type="button" className="device-delete" title="删除设备" onClick={() => removeDevice(dev.id)}><Icon name="trash" size={16} /></button>}
            </article>
          )) : <p className="muted">暂无设备记录</p>}
        </div>
      )}

      {section === 'offline' && (
        <>
          <div className="settings-card">
            {!offlineSupported ? (
              <p className="muted">当前为网页端环境，离线视频缓存仅在 Android App 内提供。</p>
            ) : <>
              <div className="offline-summary">
                <div>
                  <b>共 {offlineData.cachedCount || 0} 集已缓存</b>
                  <span>已占用本地存储 {formatBytes(offlineData.totalBytes)}</span>
                </div>
                {(offlineData.items?.length > 0) && (
                  <button
                    type="button"
                    className="offline-clear-btn"
                    onClick={() => {
                      if (!window.confirm('确定清空全部离线缓存视频吗？')) return
                      clearOfflineCache()
                      setOfflineData(listOfflineCache())
                      setToast({ type: 'success', text: '已清空全部离线缓存' })
                    }}
                  >清空全部</button>
                )}
              </div>
              {offlineData.items?.length ? offlineData.items.map((item) => (
                <article key={item.episode} className="offline-row">
                  <Link to={`/episode/${item.episode}`} state={{ fromLabel: '返回缓存', fromPath: '/settings/offline' }} className="offline-row-link">
                    <span className="offline-ep-badge">EP {item.episode}</span>
                    <div className="offline-row-info">
                      <b>{item.title || `第 ${item.episode} 期`}</b>
                      <span>
                        {item.status === 'downloading'
                          ? `正在缓存 ${item.progress || 0}%`
                          : `${formatBytes(item.sizeBytes)} · ${item.hasEpisodeData ? '完整离线' : '联网打开一次可补齐离线字幕'} · ${formatDeviceDate(item.cachedAt)}`}
                      </span>
                    </div>
                  </Link>
                  <button
                    type="button"
                    className="device-delete"
                    title={item.status === 'downloading' ? '取消下载' : '删除缓存'}
                    onClick={() => {
                      if (item.status === 'downloading') cancelOfflineDownload(item.episode)
                      else { deleteOfflineEpisode(item.episode); setToast({ type: 'success', text: `已删除第 ${item.episode} 期缓存` }) }
                      setOfflineData(listOfflineCache())
                    }}
                  >
                    <Icon name={item.status === 'downloading' ? 'x' : 'trash'} size={16} />
                  </button>
                </article>
              )) : <p className="muted" style={{ marginTop: 12 }}>还没有本地缓存，进入任意课程页点击视频右上角下载图标即可缓存。</p>}
            </>}
          </div>
          {webCacheSupported && (
            <div className="settings-card">
              <div className="offline-summary offline-summary-plain">
                <div>
                  <b>应用静态资源缓存</b>
                  <span>
                    {webCacheStats.syncing
                      ? `正在后台缓存应用静态资源（已缓存 ${webCacheStats.fileCount || 0} 个文件 · ${formatBytes(webCacheStats.totalBytes)}）…`
                      : webCacheStats.ready
                        ? `已缓存 ${webCacheStats.fileCount || 0} 个文件（${formatBytes(webCacheStats.totalBytes)}）· ${webCacheStats.manifestSynced ? '全站页面可断网秒开' : '已支持断网打开'}`
                        : '首次联网加载后将自动缓存，断网可直接打开已缓存课程'}
                  </span>
                </div>
                {webCacheStats.totalBytes > 0 && (
                  <button
                    type="button"
                    className="offline-clear-btn"
                    onClick={() => {
                      if (!window.confirm('清理后下次联网打开将重新缓存网页静态资源，已缓存的视频不受影响，确定继续吗？')) return
                      clearWebAssetCache()
                      setWebCacheStats(getWebAssetCacheStats())
                      setToast({ type: 'success', text: '已清理应用静态资源缓存' })
                    }}
                  >清理静态缓存</button>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {section === 'feedback' && (
        <form onSubmit={submitFeedback}>
          <div className="settings-card">
            <label className="field-label">反馈类型</label>
            <div className="feedback-grid">{FEEDBACK_TYPES.map(([val, label]) => (
              <button key={val} className={'feedback-type-btn' + (feedbackType === val ? ' selected' : '')} onClick={() => setFeedbackType(val)} type="button">{label}</button>
            ))}</div>
          </div>
          <div className="settings-card">
            <label className="field-label">详细描述</label>
            <div className="input-wrap">
              <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="请详细描述您的建议或问题（至少10个字）" rows={6} />
              <span className="char-count">{feedback.length} / 至少10字</span>
            </div>
          </div>
          <button type="submit" className="submit-btn"><Icon name="send" size={18} /><span>提交反馈</span></button>
        </form>
      )}

      {section === 'more' && (
        <div className="settings-card more-links">{MORE_LINKS.map(({ to, icon, label }) => (
          <Link key={to} to={to} className="more-link-row"><div className="settings-card-icon"><Icon name={icon} size={20} /></div><span className="more-link-label">{label}</span><Icon name="chevronRight" size={18} className="more-link-arrow" /></Link>
        ))}</div>
      )}

      {section === 'about' && (
        <div className="about-wrapper"><div className="about-card">
          <div className="about-hero">
            <img src={BRAND.logo} alt={BRAND.name + ' Logo'} className="about-logo" />
            <div className="about-brand-line"><h2 className="about-title">{BRAND.name}</h2><span className="about-badge">{BRAND.badge}</span><span className="about-ver">{BRAND.version}</span></div>
            <p className="about-tagline">{BRAND.description}</p>
            <p className="about-desc">{BRAND.deploymentNote}</p>
          </div>
          <div className="about-info-list">
            <div className="about-info-row"><span className="about-info-icon"><Icon name="headphones" size={17} /></span><div className="about-info-body"><b>核心能力</b><p>精选原声短视频 · 逐句双语精听 · 即点查词发音 · 间隔记忆复习</p></div></div>
            <div className="about-info-row"><span className="about-info-icon"><Icon name="monitor" size={17} /></span><div className="about-info-body"><b>数据与隐私</b><p>{BRAND.privacyNote}</p></div></div>
            <div className="about-info-row"><span className="about-info-icon"><Icon name="messageSquare" size={17} /></span><div className="about-info-body"><b>建议与反馈</b><p>如发现字幕勘误、播放异常或有新功能想法，欢迎前往<Link to="/settings/feedback" className="about-inline-link">意见反馈</Link>留言。</p></div></div>
          </div>
          <p className="about-footer">{BRAND.copyright}</p>
        </div></div>
      )}
    </section>
  )
}
