import { useCallback, useEffect, useState } from 'react'
import api from '../services/api'

const ACTION_FILTERS = [['all', '全部'], ['auth.', '登录认证'], ['admin.', '管理操作']]
const ACTION_LABELS = {
  'auth.login': ['登录成功', 'is-ok'],
  'auth.login_failed': ['登录失败', 'is-danger'],
  'auth.register': ['新用户注册', 'is-ok'],
  'auth.change_password': ['修改密码', ''],
  'auth.reset_password': ['重置密码', ''],
  'admin.rate_limit_update': ['修改限流', 'is-admin'],
  'admin.rate_limit_reset': ['重置限流', 'is-admin'],
  'admin.site_config_update': ['修改站点配置', 'is-admin'],
  'admin.media_source_update': ['切换媒体源', 'is-admin'],
  'admin.invite_generate': ['签发邀请码', 'is-admin'],
  'admin.invite_void': ['作废邀请码', 'is-danger'],
  'admin.user_status_update': ['启停用户', 'is-admin'],
  'admin.user_kick_devices': ['踢出设备', 'is-admin'],
  'admin.audit_prune': ['清理日志', ''],
}

function fmtTime(v) {
  if (!v) return '—'
  const d = new Date(String(v).includes('T') ? v : String(v).replace(' ', 'T') + 'Z')
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export default function AdminAuditTab({ retentionDays = 90, onToast, onChanged }) {
  const [action, setAction] = useState('all')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ items: [], total: 0, limit: 25 })
  const [loading, setLoading] = useState(true)
  const [pruning, setPruning] = useState(false)

  const load = useCallback(async (act = action, kw = q, p = page) => {
    setLoading(true)
    try {
      const res = await api.getAdminAuditLogs({ action: act, q: kw, page: p, limit: 25 })
      setData(res?.data || { items: [], total: 0, limit: 25 })
    } catch (e) { onToast(e?.message || '加载审计日志失败', 'error') } finally { setLoading(false) }
  }, [action, onToast, page, q])

  useEffect(() => { load(action, q, page) }, [action, load, page, q])

  const prune = async () => {
    setPruning(true)
    try {
      const res = await api.pruneAdminAuditLogs(retentionDays)
      onToast(res?.message || '已清理过期日志')
      setPage(1); await load(action, q, 1); onChanged?.()
    } catch (e) { onToast(e?.message || '清理失败', 'error') } finally { setPruning(false) }
  }

  const totalPages = Math.max(1, Math.ceil((data.total || 0) / (data.limit || 25)))

  return (
    <section className="settings-card">
      <div className="admin-card-head">
        <h2>审计日志（{data.total}）</h2>
        <div className="admin-filter-group">
          {ACTION_FILTERS.map(([k, lb]) => (
            <button key={k} type="button" className={'admin-filter-btn' + (action === k ? ' active' : '')} onClick={() => { setAction(k); setPage(1) }}>{lb}</button>
          ))}
          <button type="button" className="admin-filter-btn" disabled={pruning} onClick={prune}>清理 {retentionDays} 天前</button>
        </div>
      </div>
      <div className="admin-toolbar">
        <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} placeholder="按手机号、源 IP、目标或详情搜索…" />
      </div>
      {loading ? <p className="muted">正在加载审计日志…</p> : data.items.length === 0 ? <p className="muted">暂无审计日志记录</p> : (
        <div className="admin-list">
          {data.items.map((item) => {
            const [lb, cls] = ACTION_LABELS[item.action] || [item.action, '']
            return (
              <article key={item.id} className="admin-row-card">
                <div className="admin-row-top">
                  <div className="admin-row-title">
                    <span className={'admin-badge ' + cls}>{lb}</span>
                    <span className="admin-mono">{item.phone || '系统'}</span>
                    {item.target && <span className="admin-badge admin-mono">{item.target}</span>}
                  </div>
                  <span className="admin-badge">{fmtTime(item.created_at)}</span>
                </div>
                <div className="admin-meta-grid">
                  <span>源 IP：<b className="admin-mono">{item.ip || '—'}</b></span>
                  {item.detail && <span>详情：<b className="admin-mono">{item.detail}</b></span>}
                </div>
                {item.user_agent && <div className="admin-audit-detail">UA: {item.user_agent}</div>}
              </article>
            )
          })}
        </div>
      )}
      {totalPages > 1 && (
        <div className="admin-pager">
          <button type="button" className="admin-mini-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</button>
          <span>第 {page} / {totalPages} 页</span>
          <button type="button" className="admin-mini-btn" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>下一页</button>
        </div>
      )}
    </section>
  )
}
