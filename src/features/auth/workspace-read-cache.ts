import { createContext } from 'react'

type ReadEntry<T> = {
  data: T
  boundaryAt: number | null
  expiresAt: number
}

const reuseWindow = 60_000
const entryLimit = 40

export class WorkspaceReadCache {
  private entries = new Map<string, ReadEntry<unknown>>()
  private epoch = 0

  get generation() { return this.epoch }

  get<T>(url: string) {
    const entry = this.entries.get(url)
    return entry && entry.expiresAt > performance.now() ? entry as ReadEntry<T> : undefined
  }

  save(url: string, data: unknown, boundaryAt: number | null, generation: number) {
    if (generation !== this.epoch) return
    const expiresAt = Math.min(performance.now() + reuseWindow, boundaryAt ?? Infinity)
    this.entries.delete(url)
    this.entries.set(url, { data, boundaryAt, expiresAt })
    if (this.entries.size > entryLimit) this.entries.delete(this.entries.keys().next().value!)
  }

  forget(url: string) { this.entries.delete(url) }

  clear = () => {
    this.epoch++
    this.entries.clear()
  }
}

export const WorkspaceReadContext = createContext<WorkspaceReadCache | null>(null)
