import { useSyncExternalStore } from 'react'

// Lightweight external playback clock to keep 4-6Hz timeupdate events
// isolated from Episode's main React tree.
export function createPlaybackClock(initial = 0) {
  let value = initial
  const listeners = new Set()
  const subscribe = (fn) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
  const get = () => value
  const set = (next) => {
    const t = Number.isFinite(next) ? next : 0
    if (Math.abs(t - value) < 0.001) return
    value = t
    for (const fn of listeners) fn()
  }
  const reset = (next = 0) => {
    value = Number.isFinite(next) ? next : 0
    for (const fn of listeners) fn()
  }
  return { get, set, reset, subscribe }
}

export function useClockValue(clock, selector) {
  return useSyncExternalStore(
    clock.subscribe,
    () => (selector ? selector(clock.get()) : clock.get()),
    () => (selector ? selector(0) : 0),
  )
}
