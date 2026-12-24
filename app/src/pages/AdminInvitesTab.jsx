import { useCallback, useEffect, useState } from 'react'
import api from '../services/api'

const STATUS_OPTS = [['all', '全部'], ['unused', '可用'], ['used', '已用'], ['voided', '已作废']]
const STATUS_LABEL = { unused: ['可用', 'is-ok'], used: ['已用', ''], voided: ['已作废', 'is-danger'] }

function fmtTime(v) {
  if (!v) return '—'
  const d = new Date(String(v).includes('T') ? v : String(v).replace(' ', 'T') + 'Z')
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export default function AdminInvitesTab({ onToast, onChanged }) {
  const [status, setStatus] = useState('all')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ items: [], total: 0, limit: 20 })
  const [loading, setLoading] = useState(true)
  const [genCount, setGenCount] = useState(5)
  const [genBusy, setGenBusy] = useState(false)

  const load = useCallback(async (st = status, kw = q, p = page) => {
    setLoading(true)
    try {
      const res = await api.getAdminInvites({ status: st, q: kw, page: p, limit: 20 })
      setData(res?.data || { items: [], total: 0, limit: 20 })
    } catch (e) { onToast(e?.message || '加载邀请码失败', 'error') } finally { setLoading(false) }
  }, [onToast, page, q, status])

  useEffect(() => { load(status, q, page) }, [load, page, q, status])

  const generate = async () => {
    setGenBusy(true)
    try {
      const n = Math.min(50, Math.max(1, Number.parseInt(String(genCount), 10) || 1))
      const res = await api.generateAdminCodes(n)
      const list = res?.codes || []
      onToast(`已签发 ${list.length} 个邀请码，可在下方清单直接复制`)
      setStatus('all'); setQ(''); setPage(1); await load('all', '', 1); onChanged?.()
    } catch (e) { onToast(e?.message || '生成失败', 'error') } finally { setGenBusy(false) }
  }

  const copyText = async (txt, msg = '已复制') => {
    try { await navigator.clipboard.writeText(txt); onToast(msg) } catch { onToast('请手动长按复制', 'error') }
  }

  const voidCode = async (token) => {
    try {
      const res = await api.voidAdminInvite(token)
      onToast(res?.message || '已作废')
      await load(status, q, page); onChanged?.()
    } catch (e) { onToast(e?.message || '作废失败', 'error') }
  }

  const totalPages = Math.max(1, Math.ceil((data.total || 0) / (data.limit || 20)))

  return (
    <>
      <section className="settings-card">
        <div className="admin-card-head"><h2>批量签发邀请码</h2></div>
        <div className="admin-code-row">
          <input type="number" min="1" max="50" value={genCount} onChange={(e) => setGenCount(e.target.value)} aria-label="数量" />
          <button type="button" className="admin-btn-primary" onClick={generate} disabled={genBusy}>{genBusy ? '生成中…' : '生成邀请码'}</button>
        </div>
      </section>

      <section className="settings-card">
        <div className="admin-card-head">
          <h2>邀请码清单（{data.total}）</h2>
          <div className="admin-filter-group">
            {STATUS_OPTS.map(([k, lb]) => (
              <button key={k} type="button" className={'admin-filter-btn' + (status === k ? ' active' : '')} onClick={() => { setStatus(k); setPage(1) }}>{lb}</button>
            ))}
          </div>
        </div>
        <div className="admin-toolbar">
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} placeholder="按邀请码、手机号、昵称或注册 IP 搜索…" />
        </div>
        {loading ? <p className="muted">正在加载邀请码…</p> : data.items.length === 0 ? <p className="muted">暂无邀请码记录</p> : (
          <div className="admin-list">
            {data.items.map((item) => {
              const [lb, cls] = STATUS_LABEL[item.status] || ['未知', '']
              return (
                <article key={item.id} className="admin-row-card">
                  <div className="admin-row-top">
                    <div className="admin-row-title">
                      <span className="admin-mono">{item.token}</span>
                      <span className={'admin-badge ' + cls}>{lb}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" className="admin-mini-btn" onClick={() => copyText(item.token, '已复制 ' + item.token)}>复制</button>
                      {item.status === 'unused' && <button type="button" className="admin-mini-btn danger" onClick={() => voidCode(item.token)}>作废</button>}
                    </div>
                  </div>
                  <div className="admin-meta-grid">
                    <span>使用者：<b>{item.phone || '未绑定'}{(item.nickname || item.name) ? `（${item.nickname || item.name}）` : ''}{item.user_id ? ` · ID #${item.user_id}` : ''}</b></span>
                    {item.user_id && item.user_active === 0 && <span className="admin-badge is-danger">账号已停用</span>}
                    <span>创建：<b>{fmtTime(item.created_at)}</b></span>
                    {item.used_at && <span>注册时间：<b>{fmtTime(item.used_at)}</b></span>}
                    {item.used_at && <span>注册 IP：<b className="admin-mono">{item.used_ip || item.last_ip || '—'}</b></span>}
                    {item.used_at && item.last_ip && item.used_ip && item.last_ip !== item.used_ip && <span>最近 IP：<b className="admin-mono">{item.last_ip}</b></span>}
                    {item.used_device && <span>注册设备：<b>{item.used_device}</b></span>}
                    {item.email && <span>邮箱：<b className="admin-mono">{item.email}</b></span>}
                    {item.last_active_at && <span>最近活跃：<b>{fmtTime(item.last_active_at)}</b></span>}
                    {item.voided_at && <span>作废：<b>{fmtTime(item.voided_at)}</b></span>}
                  </div>
                  {item.used_user_agent && <div className="admin-audit-detail">注册 UA: {item.used_user_agent}</div>}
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
    </>
  )
}
