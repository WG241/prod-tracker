import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../../components/ui/Button.tsx'
import type { ExecutivePrintReport as PrintData } from './reports-contracts.ts'
import { ExecutiveReportContent } from './ExecutiveReportContent.tsx'

export function ExecutivePrintableReport({ report, onClose }: { report: PrintData; onClose: (failed?: boolean) => void }) {
  const heading = useRef<HTMLHeadingElement>(null), close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    let frame = 0, active = true
    const finish = () => { if (active) close.current() }
    window.addEventListener('afterprint', finish)
    frame = requestAnimationFrame(() => {
      heading.current?.focus()
      frame = requestAnimationFrame(() => { if (active) try { window.print() } catch { close.current(true) } })
    })
    return () => { active = false; cancelAnimationFrame(frame); window.removeEventListener('afterprint', finish) }
  }, [report])
  return createPortal(<main className="business-report-print" aria-labelledby="print-report-heading"><h1 ref={heading} tabIndex={-1} id="print-report-heading" className="sr-only">Monthly report for printing</h1>
    <div className="report-print-controls"><p>Use your browser’s print dialog to save this report as PDF.</p><Button onClick={() => onClose()}>Return to preview</Button></div>
    <ExecutiveReportContent report={report} businesses={report.businesses} printing />
  </main>, document.body)
}
