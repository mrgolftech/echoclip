import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../services/api'
import { Icon } from '../components/Icons'
import AdminUsersTab from './AdminUsersTab'
import AdminInvitesTab from './AdminInvitesTab'
import AdminAuditTab from './AdminAuditTab'
import AdminConfigTab from './AdminConfigTab'
import './SettingsDetail.css'
import './AdminPanel.css'

const TABS = [
  ['users', '用户统计'],
  ['audit', '审计日志'],
  ['invites', '邀请码'],
  ['config', '系统配置'],
]

export default function AdminPanel({ user }) {
  const [tab, setTab] = useState('users')
  const [overview, setOverview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState(null)

  const showToast = useCallback((msg, type = 'success') => {
    setToast({ msg, type })
    window.setTimeout(() => setToast(null), 2600)
  }, [])

  const loadOverview = useCallback(async () => {
    try {
      const res = await api.getAdminOverview()
      setOverview(res?.data || res)
      setError('')
    } catch (e) {
      setError(e?.message || '无管理员权限或加载失败')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { loadOverview() }, [loadOverview])

  return (
    <div className="settings-detail">
      {toast && <div className={'toast toast-' + toast.type}>{toast.msg}</div>}
      <Link to="/settings" className="back"><Icon name="arrowLeft" size={16} />返回设置</Link>
      <h1>管理后台</h1>

      {loading ? <div className="settings-card"><p className="muted">正在加载控制台…</p></div> : error ? (
        <div className="settings-card">
          <p className="muted">{error}（当前账号：{user?.phone || '未知'}）</p>
          <Link to="/settings" className="save-btn" style={{ textDecoration: 'none' }}>返回设置</Link>
        </div>
      ) : (
        <>
          <div className="admin-metrics">
            <div className="admin-metric"><strong>{overview?.usersTotal ?? 0}</strong><span>总用户（24h 活 {overview?.usersActive24h ?? 0}）</span></div>
            <div className="admin-metric"><strong>{overview?.invitesUnused ?? 0}</strong><span>可用邀请码（已用 {overview?.invitesUsed ?? 0}）</span></div>
            <div className="admin-metric"><strong>{overview?.auditTotal ?? 0}</strong><span>审计日志条数</span></div>
            <div className="admin-metric"><strong>{overview?.rateLimit?.enabled ? overview.rateLimit.apiMax : '关闭'}</strong><span>API 限流上限</span></div>
          </div>

          <div className="admin-tabs" role="tablist" aria-label="管理后台模块">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={'admin-tab' + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>

          {tab === 'users' && <AdminUsersTab currentUserId={user?.id} onToast={showToast} onChanged={loadOverview} />}
          {tab === 'audit' && <AdminAuditTab retentionDays={overview?.siteConfig?.auditRetentionDays || 90} onToast={showToast} onChanged={loadOverview} />}
          {tab === 'invites' && <AdminInvitesTab onToast={showToast} onChanged={loadOverview} />}
          {tab === 'config' && <AdminConfigTab overview={overview} onToast={showToast} onChanged={loadOverview} />}
        </>
      )}
    </div>
  )
}
