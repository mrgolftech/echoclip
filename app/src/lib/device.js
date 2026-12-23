export function getOrCreateDeviceId(storage = globalThis.localStorage) {
  let id = storage.getItem('deviceId')
  if (!id) { id = 'device-' + Date.now() + '-' + Math.random().toString(36).slice(2, 11); storage.setItem('deviceId', id) }
  return id
}
export function detectDeviceName(ua = globalThis.navigator?.userAgent || '') {
  if (/iPhone/i.test(ua)) return 'iPhone'
  if (/iPad/i.test(ua)) return 'iPad'
  if (/Android/i.test(ua)) return 'Android'
  if (/Mac/i.test(ua)) return 'Mac'
  return /Windows/i.test(ua) ? 'Windows PC' : 'Browser'
}
