import { Link } from 'react-router-dom'
import { supportsOfflineCache } from '../lib/native.js'

export default function OfflineBanner({ text }) {
  return (
    <div className="offline-page-banner" role="status">
      <span>{text}</span>
      {supportsOfflineCache() && <Link to="/settings/offline">查看已缓存课程</Link>}
    </div>
  )
}
