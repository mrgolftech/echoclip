export const API_BASE = ''
export const AUTH_TOKEN_KEY = 'token'
export const AUTH_USER_KEY = 'app_user'
export const APP_ROUTES = [
  '/', '/login', '/demo', '/activate/:token', '/search', '/episode/:episode', '/favorites',
  '/notebooks', '/notebooks/:notebookId/review', '/review-stats', '/settings',
  '/settings/profile', '/settings/devices', '/settings/feedback', '/settings/more', '/settings/about',
].map((path) => ({ path }))
