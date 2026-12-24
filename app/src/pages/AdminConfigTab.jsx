import { useEffect, useState } from 'react'
import api from '../services/api'

const PRESETS = [
  { label: '宽松日常', cfg: { enabled: true, apiWindowSec: 900, apiMax: 3000, authWindowSec: 900, authMax: 30, authSkipSuccess: true } },
  { label: '默认平衡', cfg: { enabled: true, apiWindowSec: 900, apiMax: 1500, authWindowSec: 900, authMax: 20, authSkipSuccess: true } },
  { label: '严格防护', cfg: { enabled: true, apiWindowSec: 900, apiMax: 400, authWindowSec: 900, authMax: 8, authSkipSuccess: true } },
]
const MEDIA_MODES = [['cdn', 'CDN 直连'], ['local-first', '本地优先'], ['local', '纯本地']]

export default function AdminConfigTab({ overview, onToast, onChanged }) {
  const [rl, setRl] = useState(overview?.rateLimit || { enabled: true, apiWindowSec: 900, apiMax: 1500, authWindowSec: 900, authMax: 20, authSkipSuccess: true })
  const [site, setSite] = useState(overview?.siteConfig || { allowRegistration: true, maxDevicesPerUser: 0, auditRetentionDays: 90, siteNotice: '' })
  const [rlBusy, setRlBusy] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)
  const [siteBusy, setSiteBusy] = useState(false)
  const [mediaBusy, setMediaBusy] = useState(false)

  useEffect(() => {
    if (overview?.rateLimit) setRl(overview.rateLimit)
    if (overview?.siteConfig) setSite(overview.siteConfig)
  }, [overview])

  const saveRl = async () => {
    setRlBusy(true)
    try {
      const res = await api.updateAdminRateLimit({
        enabled: rl.enabled, apiWindowSec: Number(rl.apiWindowSec), apiMax: Number(rl.apiMax),
        authWindowSec: Number(rl.authWindowSec), authMax: Number(rl.authMax), authSkipSuccess: rl.authSkipSuccess,
      })
      if (res?.data) setRl(res.data)
      onToast(res?.message || '限流策略已生效'); onChanged?.()
    } catch (e) { onToast(e?.message || '保存失败', 'error') } finally { setRlBusy(false) }
  }

  const resetRl = async () => {
    setResetBusy(true)
    try {
      const res = await api.resetAdminRateLimit()
      onToast(res?.message || '已清空限流计数')
    } catch (e) { onToast(e?.message || '重置失败', 'error') } finally { setResetBusy(false) }
  }

  const saveSite = async () => {
    setSiteBusy(true)
    try {
      const res = await api.updateAdminSiteConfig({
        allowRegistration: site.allowRegistration,
        maxDevicesPerUser: Number(site.maxDevicesPerUser),
        auditRetentionDays: Number(site.auditRetentionDays),
        siteNotice: site.siteNotice,
      })
      if (res?.data) setSite(res.data)
      window.dispatchEvent(new Event('site-notice-updated'))
      onToast(res?.message || '站点配置已保存'); onChanged?.()
    } catch (e) { onToast(e?.message || '保存失败', 'error') } finally { setSiteBusy(false) }
  }

  const switchMedia = async (mode) => {
    if (mediaBusy || overview?.mediaSource === mode) return
    setMediaBusy(true)
    try {
      const res = await api.setAdminMediaSource(mode)
      onToast('媒体模式已切换为：' + (res?.mode || mode)); onChanged?.()
    } catch (e) { onToast(e?.message || '切换失败', 'error') } finally { setMediaBusy(false) }
  }

  return (
    <>
      <section className="settings-card">
        <div className="admin-card-head">
          <h2>API 限流策略</h2>
          <div className="admin-presets">
            {PRESETS.map((p) => <button key={p.label} type="button" className="admin-preset-btn" onClick={() => setRl(p.cfg)}>{p.label}</button>)}
          </div>
        </div>
        <div className="admin-switch-row">
          <div className="admin-switch-copy"><b>启用 API 限流保护</b><span>免重启即时生效，关闭后放行全部接口请求</span></div>
          <button type="button" role="switch" aria-checked={rl.enabled} className={'admin-toggle' + (rl.enabled ? ' on' : '')} onClick={() => setRl((p) => ({ ...p, enabled: !p.enabled }))} />
        </div>
        <div className="admin-grid-2">
          <div className="admin-field">
            <label htmlFor="rl-api-win">常规 API 窗口（秒）</label>
            <input id="rl-api-win" type="number" min="10" max="86400" value={rl.apiWindowSec} disabled={!rl.enabled} onChange={(e) => setRl((p) => ({ ...p, apiWindowSec: e.target.value }))} />
          </div>
          <div className="admin-field">
            <label htmlFor="rl-api-max">常规 API 最大请求数</label>
            <input id="rl-api-max" type="number" min="20" max="100000" value={rl.apiMax} disabled={!rl.enabled} onChange={(e) => setRl((p) => ({ ...p, apiMax: e.target.value }))} />
          </div>
          <div className="admin-field">
            <label htmlFor="rl-auth-win">登录防暴破窗口（秒）</label>
            <input id="rl-auth-win" type="number" min="60" max="86400" value={rl.authWindowSec} disabled={!rl.enabled} onChange={(e) => setRl((p) => ({ ...p, authWindowSec: e.target.value }))} />
          </div>
          <div className="admin-field">
            <label htmlFor="rl-auth-max">登录最大尝试次数</label>
            <input id="rl-auth-max" type="number" min="3" max="500" value={rl.authMax} disabled={!rl.enabled} onChange={(e) => setRl((p) => ({ ...p, authMax: e.target.value }))} />
          </div>
        </div>
        <div className="admin-switch-row">
          <div className="admin-switch-copy"><b>登录限流仅统计失败尝试</b><span>开启后正常重登与重装 App 不计入限流</span></div>
          <button type="button" role="switch" aria-checked={rl.authSkipSuccess} disabled={!rl.enabled} className={'admin-toggle' + (rl.authSkipSuccess ? ' on' : '')} onClick={() => setRl((p) => ({ ...p, authSkipSuccess: !p.authSkipSuccess }))} />
        </div>
        <div className="admin-actions">
          <button type="button" className="admin-btn-primary" onClick={saveRl} disabled={rlBusy}>{rlBusy ? '保存中…' : '保存限流策略'}</button>
          <button type="button" className="admin-btn-ghost" onClick={resetRl} disabled={resetBusy}>{resetBusy ? '清空中…' : '清空计数桶'}</button>
        </div>
      </section>

      <section className="settings-card">
        <div className="admin-card-head"><h2>站点基础配置</h2></div>
        <div className="admin-switch-row">
          <div className="admin-switch-copy"><b>允许新用户通过邀请码注册</b><span>关闭后注册接口拒绝新注册，已有账号不受影响</span></div>
          <button type="button" role="switch" aria-checked={site.allowRegistration} className={'admin-toggle' + (site.allowRegistration ? ' on' : '')} onClick={() => setSite((p) => ({ ...p, allowRegistration: !p.allowRegistration }))} />
        </div>
        <div className="admin-grid-2">
          <div className="admin-field">
            <label htmlFor="sc-max-dev">单账号最大登录设备数</label>
            <input id="sc-max-dev" type="number" min="0" max="50" value={site.maxDevicesPerUser} onChange={(e) => setSite((p) => ({ ...p, maxDevicesPerUser: e.target.value }))} />
            <small>填 0 表示不限制，超出自动下线最早设备</small>
          </div>
          <div className="admin-field">
            <label htmlFor="sc-ret-days">审计日志保留天数</label>
            <input id="sc-ret-days" type="number" min="7" max="365" value={site.auditRetentionDays} onChange={(e) => setSite((p) => ({ ...p, auditRetentionDays: e.target.value }))} />
            <small>用于审计日志页面的清理按钮默认天数</small>
          </div>
        </div>
        <div className="admin-field">
          <label htmlFor="sc-notice">站点备注 / 公告</label>
          <input id="sc-notice" type="text" maxLength={300} placeholder="可选，留空表示无公告" value={site.siteNotice} onChange={(e) => setSite((p) => ({ ...p, siteNotice: e.target.value }))} />
        </div>
        <div className="admin-actions">
          <button type="button" className="admin-btn-primary" onClick={saveSite} disabled={siteBusy}>{siteBusy ? '保存中…' : '保存站点配置'}</button>
        </div>
      </section>

      <section className="settings-card">
        <div className="admin-card-head"><h2>媒体交付模式</h2></div>
        <p className="muted">音视频默认 CDN 直连，封面固定本地；异常时可免重启秒切</p>
        <div className="admin-seg-row">
          {MEDIA_MODES.map(([mode, label]) => (
            <button key={mode} type="button" className={'admin-seg-btn' + (overview?.mediaSource === mode ? ' active' : '')} disabled={mediaBusy} onClick={() => switchMedia(mode)}>{label}</button>
          ))}
        </div>
      </section>
    </>
  )
}
