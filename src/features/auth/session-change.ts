export const sessionChannel = 'workforce:session'
export const sessionChanged = 'changed'

export function notifySessionChanged() {
  if (typeof BroadcastChannel !== 'function') return
  const channel = new BroadcastChannel(sessionChannel)
  channel.postMessage(sessionChanged)
  channel.close()
}
