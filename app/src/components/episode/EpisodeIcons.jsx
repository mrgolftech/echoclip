const PATHS = {
  speed: { d: <path d="M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44zm-9.79 6.84a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z" />, fill: 'currentColor', stroke: 'none' },
  fullscreen: { d: <path d="M7 14H5v5h5v-2H7v-3Zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" /> },
  ab: { d: <path d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /> },
  loop: { d: <path fillRule="evenodd" d="M4 2a1 1 0 0 1 1 1v2.101a7.002 7.002 0 0 1 11.601 2.566 1 1 0 1 1-1.885.666A5.002 5.002 0 0 0 5.999 7H9a1 1 0 0 1 0 2H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zm.008 9.057a1 1 0 0 1 1.276.61A5.002 5.002 0 0 0 14.001 13H11a1 1 0 1 1 0-2h5a1 1 0 0 1 1 1v5a1 1 0 1 1-2 0v-2.101a7.002 7.002 0 0 1-11.601-2.566 1 1 0 0 1 .61-1.276z" clipRule="evenodd" />, viewBox: '0 0 20 20', fill: 'currentColor', stroke: 'none' },
  play: { d: <path d="M8 5v14l11-7z" />, fill: 'currentColor', stroke: 'none' },
  pause: { d: <><rect x="6" y="5" width="4" height="14" /><rect x="14" y="5" width="4" height="14" /></>, fill: 'currentColor', stroke: 'none' },
  skipBack: { d: <path d="M11 19l-7-7 7-7m8 14l-7-7 7-7" /> },
  skipForward: { d: <path d="M13 5l7 7-7 7M5 5l7 7-7 7" /> },
  download: { d: <path d="M4 16v1a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-1m-4-4-4 4m0 0-4-4m4 4V4" /> },
  refresh: { d: <><path d="M20 11a8.1 8.1 0 0 0-15.5-2M4 4v5h5" /><path d="M4 13a8.1 8.1 0 0 0 15.5 2M20 20v-5h-5" /></> },
  pauseEnd: { d: <><rect x="5" y="4" width="4" height="16" rx="1" /><rect x="13" y="4" width="4" height="16" rx="1" /><circle cx="20" cy="6" r="3" /></>, fill: 'currentColor', stroke: 'none' },
  checkCircle: { d: <><circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" /></> },
  chevLeft: { d: <path d="M15 19l-7-7 7-7" /> },
  chevRight: { d: <path d="M9 5l7 7-7 7" /> },
}

export function PlayerIcon({ name, size = 20, strokeWidth = 2, filled = false }) {
  const item = PATHS[name]
  if (!item) return null
  const fill = filled ? 'currentColor' : (item.fill || 'none')
  const stroke = filled ? 'none' : (item.stroke || 'currentColor')
  return <svg width={size} height={size} viewBox={item.viewBox || '0 0 24 24'} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{item.d}</svg>
}
