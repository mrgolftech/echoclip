if ('serviceWorker' in navigator) {
  const isViteDev = ['5173', '5174'].includes(location.port)
  window.addEventListener('load', async () => {
    if (isViteDev) {
      const registrations = await navigator.serviceWorker.getRegistrations()
      await Promise.all(registrations.map((registration) => registration.unregister()))
      return
    }
    if (!window.isSecureContext) return
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .catch((error) => console.error('Service Worker registration failed', error))
  })
}
