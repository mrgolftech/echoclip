import { memo } from 'react'
import { Icon } from '../Icons.jsx'
import DictCardModal from '../DictCardModal'
import ContextClipsModal from '../ContextClipsModal.jsx'
import { SUBTITLE_MODE_MAP } from '../../lib/episode-player.js'
import { applyTheme } from '../../lib/theme.js'
import { formatBytes } from '../../lib/native.js'

export const SettingsModal = memo(function SettingsModal({
  open, onClose, shadowingMode, studyMode, onSelectSubtitleMode,
  videoLoop, autoNext, singleLoop, pauseAtEnd, videoHidden, showVocabMeanings,
  onToggleVideoLoop, onToggleAutoNext, onToggleSingleLoop, onTogglePauseAtEnd,
  onToggleVideoHidden, onToggleVocabMeanings,
  subtitleFontSize, onChangeFontSize, themeMode,
  onOpenDownload, offlineSupported, demoMode, offlineStatus,
  onOfflineAction, onDeleteOffline, author, sourceUrl, onSelectAuthor,
}) {
  if (!open) return null
  return (
    <div className="settings-overlay" onClick={onClose}>
      <div className="settings-panel" onClick={(e) => e.stopPropagation()}>
        <div className="settings-panel-header"><h3>设置</h3><button type="button" data-native-back-close aria-label="关闭设置" onClick={onClose}>×</button></div>
        <div className="settings-panel-body">
          <div className="setting-section">
            <span className="setting-label">字幕模式</span>
            <div className="setting-btn-row">{SUBTITLE_MODE_MAP.map((m) => <button type="button" key={m.id} className={!shadowingMode && studyMode === m.id ? 'active' : ''} onClick={() => onSelectSubtitleMode(m.id)}>{m.label}</button>)}</div>
          </div>
          {[
            ['视频循环', '单集播完自动重头循环', videoLoop, onToggleVideoLoop],
            ['顺序播放', '播完自动跳至下一期', autoNext, onToggleAutoNext],
            ['单句循环', '反复循环播放当前句子', singleLoop, onToggleSingleLoop],
            ['句末暂停', '每句结束自动暂停', pauseAtEnd, onTogglePauseAtEnd],
            ['显示视频画面', '关闭后仅保留音频进入盲听模式', !videoHidden, onToggleVideoHidden],
            ['重点词释义', '画面上显示当前句重点词的意思', showVocabMeanings, onToggleVocabMeanings],
          ].map(([label, desc, on, toggle]) => (
            <div key={label} className={`setting-row${desc ? ' setting-row-description' : ''}`}>
              {desc ? <div><span>{label}</span><small>{desc}</small></div> : <span>{label}</span>}
              <button type="button" aria-label={label} aria-pressed={Boolean(on)} className={`toggle ${on ? 'on' : ''}`} onClick={toggle}><span className="toggle-dot" /></button>
            </div>
          ))}
          <div className="setting-range-section">
            <div className="setting-row"><span>字幕字体大小</span><span className="setting-value">{subtitleFontSize}px</span></div>
            <input type="range" min="12" max="22" step="1" aria-label="字幕字体大小" value={subtitleFontSize} onChange={(e) => onChangeFontSize(Number(e.target.value))} className="setting-range" />
            <div className="setting-range-labels"><span>12px</span><span>22px</span></div>
          </div>
          <div className="setting-section">
            <span className="setting-label">外观</span>
            <div className="setting-btn-row">{[['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(([id, lbl]) => <button key={id} type="button" className={themeMode === id ? 'active' : ''} onClick={() => applyTheme(id)}>{lbl}</button>)}</div>
          </div>
          <div className="setting-row"><span>下载字幕</span><button type="button" className="setting-download-btn" onClick={onOpenDownload}>下载</button></div>
          {offlineSupported && !demoMode && (
            <div className="setting-row setting-row-description">
              <div>
                <span>离线视频缓存</span>
                <small>
                  {offlineStatus.status === 'cached'
                    ? `已缓存至本地（${formatBytes(offlineStatus.sizeBytes)}）`
                    : offlineStatus.status === 'downloading'
                      ? `正在缓存 ${offlineStatus.progress || 0}%`
                      : '缓存后弱网可零流量秒开本集'}
                </small>
              </div>
              <button type="button" className="setting-download-btn" onClick={offlineStatus.status === 'cached' ? onDeleteOffline : onOfflineAction}>
                {offlineStatus.status === 'cached' ? '删除缓存' : offlineStatus.status === 'downloading' ? '取消' : '缓存本集'}
              </button>
            </div>
          )}
          {(author || sourceUrl) && (
            <div className="setting-info-section">
              <span className="setting-label">视频信息</span>
              <div className="setting-info-actions">
                {author && <button type="button" onClick={onSelectAuthor}><Icon name="user" size={16} />{author}</button>}
                {sourceUrl && <a href={sourceUrl} target="_blank" rel="noopener noreferrer"><span aria-hidden="true">▶</span>原链接</a>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
})

export const DownloadModal = memo(function DownloadModal({ open, onClose, onDownload }) {
  if (!open) return null
  return (
    <div className="download-format-overlay" onClick={onClose}>
      <div className="download-format-modal" role="dialog" aria-modal="true" aria-labelledby="download-format-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="download-format-title">选择下载格式</h3>
        <div className="download-format-options">
          {[['dual', '双语字幕', '英文 + 中文翻译', true], ['en', '纯英文', '仅英文原文', false], ['cn', '纯中文', '仅中文翻译', false]].map(([fmt, title, sub, active]) => (
            <button key={fmt} type="button" className={`download-format-option${active ? ' active' : ''}`} onClick={() => onDownload(fmt)}><strong>{title}</strong><small>{sub}</small></button>
          ))}
        </div>
        <button type="button" data-native-back-close className="download-format-cancel" onClick={onClose}>取消</button>
      </div>
    </div>
  )
})

export const NotebookModal = memo(function NotebookModal({
  open, target, notebooks, loading, name, onNameChange, creating, addingId, message,
  onClose, onCreateAndAdd, onAdd,
}) {
  if (!open) return null
  return (
    <div className="notebook-overlay" onClick={onClose}>
      <div className="notebook-modal" role="dialog" aria-modal="true" aria-labelledby="notebook-modal-title" onClick={(e) => e.stopPropagation()}>
        <div className="notebook-modal-header"><h3 id="notebook-modal-title"><Icon name="bookOpen" size={20} />加入本子</h3><button type="button" data-native-back-close aria-label="关闭加入本子" onClick={onClose}>×</button></div>
        <div className="notebook-create-row">
          <input type="text" value={name} onChange={(e) => onNameChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onCreateAndAdd() }} placeholder={`新建本子并添加此${target?.itemType === 'vocab' ? '词汇' : '句子'}`} autoFocus />
          <button type="button" onClick={onCreateAndAdd} disabled={!name.trim() || creating}><Icon name="plus" size={16} />{creating ? '创建中…' : '新建'}</button>
        </div>
        <div className="notebook-list">
          {loading ? <div className="notebook-loading"><span className="notebook-spinner" /></div> : notebooks.length === 0 ? (
            <div className="notebook-empty"><Icon name="bookOpen" size={48} /><p>还没有本子</p><p>在上方输入名称创建第一个本子</p></div>
          ) : <>
            <p className="notebook-list-label">选择一个本子：</p>
            <div className="notebook-list-items">{notebooks.map((nb) => (
              <button type="button" className="notebook-list-item" key={nb.id} disabled={addingId !== null} onClick={() => onAdd(nb)}>
                <span><strong>{nb.name}</strong><small>{nb.sentenceCount} 句子 · {nb.vocabCount} 词汇</small></span>
                {addingId === nb.id ? <span className="notebook-spinner" /> : <Icon name="chevronRight" size={18} />}
              </button>
            ))}</div>
          </>}
        </div>
        {message && <div className={`notebook-message ${message.type}`}>{message.text}</div>}
      </div>
    </div>
  )
})

export const NoteSheet = memo(function NoteSheet({ open, cue, content, onContentChange, hasExisting, saving, onClose, onSave, onDelete }) {
  if (!open) return null
  return (
    <div className="note-overlay" onClick={onClose}>
      <div className="note-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="note-sheet-header"><h3>字幕笔记</h3><button type="button" data-native-back-close disabled={saving} onClick={onClose}>×</button></div>
        {cue && <div className="note-sheet-cue"><p>{cue.text}</p><p className="note-cue-cn">{cue.cn}</p></div>}
        <textarea className="note-textarea" placeholder="写下你的笔记..." value={content} onChange={(e) => onContentChange(e.target.value)} />
        <div className="note-sheet-actions">
          {hasExisting && <button type="button" className="note-btn-delete" disabled={saving} onClick={onDelete}>删除</button>}
          <button type="button" className="note-btn-cancel" disabled={saving} onClick={onClose}>取消</button>
          <button type="button" className="note-btn-save" disabled={saving || !content.trim()} onClick={onSave}>{saving ? '保存中…' : '保存'}</button>
        </div>
      </div>
    </div>
  )
})

export default function EpisodeOverlays({ settings, download, notebook, note, dict, clips }) {
  return (
    <>
      <SettingsModal {...settings} />
      <DownloadModal {...download} />
      <NotebookModal {...notebook} />
      <NoteSheet {...note} />
      <DictCardModal {...dict} />
      {clips && <ContextClipsModal {...clips} />}
    </>
  )
}
