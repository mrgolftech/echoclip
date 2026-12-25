import { Link, useNavigate } from 'react-router-dom'
import { useEffect, useState } from 'react'
import api from '../services/api'
import { Icon } from '../components/Icons'
import { BRAND } from '../config/brand.js'
import { applyTheme, getStoredTheme, subscribeThemeChange } from '../lib/theme.js'
import { getPwaState, promptPwaInstall, subscribePwaState } from '../lib/pwa.js'
import { formatBytes, listOfflineCache, subscribeOfflineEvents, supportsOfflineCache } from '../lib/native.js'
import './Settings.css'

const CORPUS_LINKS = [
  { to: '/notebooks', icon: 'bookOpen', title: '我的复习本', sub: '管理自定义生词本与句子闪卡复习' },
  { to: '/favorites', icon: 'heart', title: '我的收藏夹', sub: '查看已收藏的课程、金句与重点词汇' },
  { to: '/review-stats', icon: 'barChart', title: '学习统计', sub: '课程进度、背词打卡与每日学习活跃度' },
]
const WORKSPACE_LINKS = [
  { to: '/settings/devices', icon: 'monitor', title: '登录设备', sub: '查看与管理已授权的登录终端' },
  { to: '/settings/feedback', icon: 'messageSquare', title: '意见反馈', sub: '提交使用问题或功能改进建议' },
  { to: '/settings/about', icon: 'info', title: '关于 ' + BRAND.name, sub: '产品介绍、核心能力与版本信息' },
]
const PWA_STEPS = {
  ios: ['使用 Safari 浏览器打开本站页面', '点击底部工具栏「分享」图标', '选择「添加到主屏幕」并确认即可'],
  android: ['点击浏览器菜单按钮（⋮ / ≡）', '选择「添加到主屏幕」或「安装应用」', '确认后即可在桌面以独立应用打开'],
  desktop: ['在 Chrome / Edge 地址栏右侧点击「安装」图标', '或通过浏览器菜单选择「安装页面为应用」', '安装后可从桌面或任务栏直接启动'],
}

export default function Settings({ user, onLogout }) {
  const navigate = useNavigate()
  const [profileUser, setProfileUser] = useState(user)
  const [theme, setTheme] = useState(getStoredTheme)
  const [pwa, setPwa] = useState(getPwaState)
  const [pwaGuideOpen, setPwaGuideOpen] = useState(false)
  const [pwaInstalling, setPwaInstalling] = useState(false)
  const offlineSupported = supportsOfflineCache()
  const [offlineSummary, setOfflineSummary] = useState(() => (offlineSupported ? listOfflineCache() : null))

  useEffect(() => subscribeThemeChange(({ mode }) => setTheme(mode)), [])
  useEffect(() => subscribePwaState(setPwa), [])
  useEffect(() => {
    if (!offlineSupported) return undefined
    setOfflineSummary(listOfflineCache())
    return subscribeOfflineEvents(() => setOfflineSummary(listOfflineCache()))
  }, [offlineSupported])
  useEffect(() => {
    let active = true
    api.getMe().then((r) => { const cur = r?.data ?? r; if (active && cur) setProfileUser(cur) }).catch(() => {})
    return () => { active = false }
  }, [])

  const handleInstallPwa = async () => {
    if (pwa.canPrompt) {
      setPwaInstalling(true)
      try { await promptPwaInstall() } finally { setPwaInstalling(false) }
      return
    }
    setPwaGuideOpen((o) => !o)
  }

  const cur = profileUser || user
  const phone = cur?.phone || cur?.email || ''
  const displayName = cur?.nickname || cur?.name || phone || '未设置昵称'
  const pwaSteps = PWA_STEPS[pwa.platform] || PWA_STEPS.desktop

  return (
    <section className="pref-page">
      <header className="pref-header"><h1>我的</h1><p>个人语料资产、外观偏好、离线缓存与账号安全</p></header>

      <div className="pref-section">
        <span className="pref-section-label">账号</span>
        <Link to="/settings/profile" className="pref-account-card">
          <div className="pref-account-icon" aria-hidden="true"><Icon name="user" size={21} strokeWidth={1.9} /></div>
          <div className="pref-account-copy"><strong>{displayName}</strong>{phone && phone !== displayName && <span>{phone}</span>}</div>
          <span className="pref-account-action"><span>编辑资料</span><Icon name="chevronRight" size={16} /></span>
        </Link>
      </div>

      <div className="pref-section">
        <span className="pref-section-label">我的语料资产</span>
        <div className="pref-group">
          {CORPUS_LINKS.map((item) => (
            <Link key={item.to} to={item.to} className="pref-link-row">
              <div className="pref-row-icon is-brand"><Icon name={item.icon} size={18} /></div>
              <div className="pref-row-copy"><b>{item.title}</b><span>{item.sub}</span></div>
              <Icon name="chevronRight" size={18} className="pref-chevron" />
            </Link>
          ))}
        </div>
      </div>

      <div className="pref-section">
        <span className="pref-section-label">{pwa.nativeApp ? '显示偏好' : '偏好与桌面应用'}</span>
        <div className="pref-group">
          <div className="pref-row pref-row-stack">
            <div className="pref-row-main">
              <div className="pref-row-icon"><Icon name="monitor" size={18} /></div>
              <div className="pref-row-copy"><b>外观主题</b><span>浅色、深色或自动跟随系统外观</span></div>
            </div>
            <div className="pref-segmented" role="radiogroup" aria-label="外观模式">
              {[['system', '跟随系统', 'monitor'], ['light', '浅色', 'sun'], ['dark', '深色', 'moon']].map(([id, label, icon]) => (
                <button key={id} type="button" role="radio" aria-checked={theme === id} className={'pref-seg-btn' + (theme === id ? ' active' : '')} onClick={() => applyTheme(id)}>
                  <Icon name={icon} size={14} /><span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          {!pwa.nativeApp && (
          <div className={'pref-row pref-row-pwa' + (pwa.standalone ? ' is-installed' : '')}>
            <div className="pref-row-main">
              <div className="pref-row-icon is-brand"><Icon name="smartPhone" size={18} /></div>
              <div className="pref-row-copy">
                <div className="pref-title-inline">
                  <b>添加到桌面（PWA）</b>
                  <span className={'pref-pill' + (pwa.standalone ? ' is-green' : '')}>{pwa.standalone ? '已安装运行' : pwa.canPrompt ? '支持一键安装' : '推荐开启'}</span>
                </div>
                <span>{pwa.standalone ? '当前正以独立桌面应用模式运行 ' + BRAND.name : '添加到手机或电脑桌面，获得独立图标与全屏沉浸学习体验'}</span>
              </div>
            </div>
            {!pwa.standalone && (
              <button type="button" className="pref-pwa-btn" onClick={handleInstallPwa} disabled={pwaInstalling}>
                <Icon name="plus" size={15} /><span>{pwa.canPrompt ? (pwaInstalling ? '拉起安装中…' : '一键安装到桌面') : (pwaGuideOpen ? '收起步骤' : '查看添加步骤')}</span>
              </button>
            )}
          </div>
          )}

          {!pwa.nativeApp && !pwa.standalone && !pwa.canPrompt && pwaGuideOpen && (
            <div className="pref-pwa-guide">
              <ol>{pwaSteps.map((s) => <li key={s}>{s}</li>)}</ol>
              {!pwa.isSecureContext && <p>当前为局域网 HTTP 访问：可通过浏览器菜单添加桌面快捷图标；部署 HTTPS 域名后将自动支持一键安装与离线缓存。</p>}
            </div>
          )}
        </div>
      </div>

      {cur?.role === 'admin' && (
        <div className="pref-section">
          <span className="pref-section-label">系统管理</span>
          <div className="pref-group">
            <Link to="/settings/admin" className="pref-link-row">
              <div className="pref-row-icon is-brand"><Icon name="slidersHorizontal" size={18} /></div>
              <div className="pref-row-copy"><b>管理后台</b><span>配置 API 限流策略、签发注册码与切换媒体源</span></div>
              <Icon name="chevronRight" size={18} className="pref-chevron" />
            </Link>
          </div>
        </div>
      )}

      <div className="pref-section">
        <span className="pref-section-label">学习与设备</span>
        <div className="pref-group">
          {offlineSupported && (
            <Link to="/settings/offline" className="pref-link-row">
              <div className="pref-row-icon is-brand"><Icon name="hardDrive" size={18} /></div>
              <div className="pref-row-copy">
                <b>离线缓存管理</b>
                <span>{offlineSummary?.cachedCount > 0 ? `已缓存 ${offlineSummary.cachedCount} 集 · 共 ${formatBytes(offlineSummary.totalBytes)}` : '管理本地缓存视频，弱网零流量秒开'}</span>
              </div>
              <Icon name="chevronRight" size={18} className="pref-chevron" />
            </Link>
          )}
          {WORKSPACE_LINKS.map((item) => (
          <Link key={item.to} to={item.to} className="pref-link-row">
            <div className="pref-row-icon"><Icon name={item.icon} size={18} /></div>
            <div className="pref-row-copy"><b>{item.title}</b><span>{item.sub}</span></div>
            <Icon name="chevronRight" size={18} className="pref-chevron" />
          </Link>
        ))}</div>
      </div>

      <button type="button" className="pref-logout-btn" onClick={() => { onLogout?.(); navigate('/login') }}><Icon name="logOut" size={17} /><span>退出当前账号</span></button>
    </section>
  )
}
