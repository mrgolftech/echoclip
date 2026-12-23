export const AVATARS = Array.from({ length: 16 }, (_, index) => {
  const id = `avatar${index + 1}`
  return { id, url: `/avatars/${id}.svg?v=2` }
})

export function getAvatarUrl(value) {
  if (!value || typeof value !== 'string') return ''
  const matched = AVATARS.find((item) => item.id === value)
  if (matched) return matched.url
  // Legacy DiceBear URLs fall back cleanly to local offline avatars
  if (value.includes('dicebear.com')) return AVATARS[0].url
  if (/^(https?:\/\/|\/)/.test(value)) return value
  return ''
}
