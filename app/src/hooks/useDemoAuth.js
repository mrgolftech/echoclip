import { useState } from 'react'
import { authenticateDemo, isDemoAuthenticated } from '../lib/demo-storage.js'

export function useDemoAuth() {
  const [isAuthenticated, setIsAuthenticated] = useState(isDemoAuthenticated)
  const login = (pwd) => authenticateDemo(pwd) ? (setIsAuthenticated(true), { success: true }) : { success: false, error: '密码错误，请检查后重试' }
  return { isAuthenticated, isLoading: false, login }
}
