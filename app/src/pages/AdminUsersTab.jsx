import { useCallback, useEffect, useState } from 'react'
import api from '../services/api'

function fmtTime(val) {
  if (!val) return '从未活跃'
  const d = new Date(String(val).includes('T') ? val : String(val).replace(' ', 'T') + 'Z')
  if (Number.isNaN(d.getTime())) return String(val)
  return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export default function AdminUsersTab({ currentUserId, onToast, onChanged }) {
  const [users, setUsers] = useState([])
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [resetResult, setResetResult] = useState(null)

  const load = useCallback(async (keyword = '') => {
    setLoading(true)
    try {
      const res = await api.getAdminUsers(keyword)
      setUsers(Array.isArray(res?.data) ? res.data : [])
    } catch (e) { onToast(e?.message || '加载用户列表失败', 'error') } finally { setLoading(false) }
  }, [onToast])

  useEffect(() => { load('') }, [load])

  const toggleStatus = async (u) => {
    setBusyId(u.id)
    try {
      const res = await api.setAdminUserStatus(u.id, u.is_active === 0)
      onToast(res?.message || '状态已更新')
      await load(q); onChanged?.()
    } catch (e) { onToast(e?.message || '操作失败', 'error') } finally { setBusyId(null) }
  }

  const kickDevices = async (u) => {
    setBusyId(u.id)
    try {
      const res = await api.kickAdminUserDevices(u.id)
      onToast(res?.message || '已踢出设备')
      await load(q)
    } catch (e) { onToast(e?.message || '操作失败', 'error') } finally { setBusyId(null) }
  }

  const issueResetCode = async (u) => {
    setBusyId(u.id)
    try {
      const res = await api.createAdminUserResetCode(u.id, 30)
      if (res?.data?.code) setResetResult(res.data)
      onToast(res?.message || '已生成一次性重置码')
    } catch (e) { onToast(e?.message || '生成重置码失败', 'error') } finally { setBusyId(null) }
  }

  const copyText = async (text) => {
    try { await navigator.clipboard.writeText(text); onToast('已复制重置码') } catch { onToast('复制失败，请手动复制', 'error') }
  }

  return (
    <section className="settings-card">
      <div className="admin-card-head"><h2>用户活跃与使用统计（{users.length}）</h2></div>
      <div className="admin-toolbar">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(q)} placeholder="按手机号、昵称或源 IP 搜索…" />
        <button type="button" className="admin-btn-primary" onClick={() => load(q)}>搜索</button>
      </div>
      {resetResult && (
        <div className="admin-row-card" style={{ marginBottom: 12 }}>
          <div className="admin-row-top">
            <div className="admin-row-title">
              <span>一次性重置码（仅显示一次）</span>
              <span className="admin-badge is-ok">{resetResult.ttlMinutes} 分钟有效</span>
            </div>
            <button type="button" className="admin-mini-btn" onClick={() => setResetResult(null)}>关闭</button>
          </div>
          <div className="admin-meta-grid">
            <span>目标账号：<b className="admin-mono">{resetResult.phone}</b></span>
            <span>重置码：<b className="admin-mono">{resetResult.code}</b></span>
            <span>到期时间（UTC）：<b className="admin-mono">{resetResult.expiresAt}</b></span>
          </div>
          <div className="admin-row-actions">
            <button type="button" className="admin-mini-btn" onClick={() => copyText(resetResult.code)}>复制重置码</button>
          </div>
        </div>
      )}
      {loading ? <p className="muted">正在加载用户统计…</p> : users.length === 0 ? <p className="muted">未找到匹配用户</p> : (
        <div className="admin-list">
          {users.map((u) => (
            <article key={u.id} className="admin-row-card">
              <div className="admin-row-top">
                <div className="admin-row-title">
                  <span className="admin-mono">{u.phone}</span>
                  {(u.nickname || u.name) && <span>· {u.nickname || u.name}</span>}
                  {u.role === 'admin' && <span className="admin-badge is-admin">管理员</span>}
                  <span className={'admin-badge ' + (u.is_active ? 'is-ok' : 'is-danger')}>{u.is_active ? '正常' : '已停用'}</span>
                </div>
                <span className="admin-badge">ID #{u.id}</span>
              </div>
              <div className="admin-meta-grid">
                <span>最近使用：<b>{fmtTime(u.last_active_at)}</b></span>
                <span>源 IP：<b className="admin-mono">{u.last_ip || '—'}</b></span>
                <span>登录设备：<b>{u.device_count || 0} 台</b>{u.last_device ? `（${u.last_device}）` : ''}</span>
                <span>已学课程：<b>{u.studied_videos || 0}/{u.started_videos || 0}</b></span>
                <span>收藏：<b>{u.favorites_count || 0}</b></span>
                <span>复习本/打卡：<b>{u.notebooks_count || 0} 本 · {u.review_count || 0} 次</b></span>
                <span>笔记：<b>{u.notes_count || 0}</b></span>
                <span>注册时间：<b>{fmtTime(u.created_at)}</b></span>
              </div>
              <div className="admin-row-actions">
                <button type="button" className="admin-mini-btn" disabled={busyId === u.id} onClick={() => issueResetCode(u)}>生成重置码</button>
                {u.id !== currentUserId && (
                  <>
                    <button type="button" className={'admin-mini-btn' + (u.is_active ? ' danger' : '')} disabled={busyId === u.id} onClick={() => toggleStatus(u)}>{u.is_active ? '停用账号' : '恢复启用'}</button>
                    <button type="button" className="admin-mini-btn" disabled={busyId === u.id} onClick={() => kickDevices(u)}>下线全部设备</button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
