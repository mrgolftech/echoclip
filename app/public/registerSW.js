if ('serviceWorker' in navigator) {
  const isViteDev = ['5173', '5174', '5175'].includes(location.port)
  const hasNativeWebCache = (() => {
    try {
      const raw = window.EchoClipNative?.getOfflineCapabilities?.()
      return Boolean(raw && JSON.parse(raw)?.webAssetCache)
    } catch {
      return false
    }
  })()
  window.addEventListener('load', async () => {
    if (isViteDev || hasNativeWebCache) {
      const registrations = await navigator.serviceWorker.getRegistrations()
      await Promise.all(registrations.map((registration) => registration.unregister()))
      if (hasNativeWebCache && 'caches' in window) {
        const keys = await caches.keys()
        await Promise.all(keys.filter((k) => k.startsWith('echoclip-app-') || k.startsWith('biubiu-app-')).map((k) => caches.delete(k)))
      }
      return
    }
    if (!window.isSecureContext) return
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .catch((error) => console.error('Service Worker registration failed', error))
  })
}
