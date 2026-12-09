export function startVisibleInterval(tick: () => void, delay: number) {
  let timer: number | undefined
  const schedule = () => {
    window.clearInterval(timer)
    if (!document.hidden) {
      timer = window.setInterval(() => { if (!document.hidden) tick() }, delay)
    }
  }
  document.addEventListener('visibilitychange', schedule)
  schedule()
  return () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', schedule)
  }
}
