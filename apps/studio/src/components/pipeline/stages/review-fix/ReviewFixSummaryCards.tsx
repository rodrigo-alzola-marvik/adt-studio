import type { ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import type { ReviewFixSummary } from "@adt/types"

function Card({ label, value, tone }: { label: ReactNode; value: number; tone: string }) {
  return (
    <div className="rounded-lg border border-border bg-background px-3 py-2">
      <div className={`text-xl font-semibold tabular-nums ${tone}`}>{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  )
}

export function ReviewFixSummaryCards({ summary }: { summary: ReviewFixSummary }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      <Card label={<Trans>Sections reviewed</Trans>} value={summary.auditedCount} tone="text-foreground" />
      <Card label={<Trans>Blockers</Trans>} value={summary.blockerCount} tone="text-red-700" />
      <Card label={<Trans>Major problems</Trans>} value={summary.majorCount} tone="text-amber-700" />
      <Card label={<Trans>Minor problems</Trans>} value={summary.minorCount} tone="text-slate-700" />
      <Card label={<Trans>Sections fixed</Trans>} value={summary.fixedCount} tone="text-cyan-700" />
      <Card label={<Trans>Fixes rejected</Trans>} value={summary.failedCount} tone="text-red-700" />
      <Card label={<Trans>Need a person</Trans>} value={summary.notFixableCount} tone="text-amber-700" />
    </div>
  )
}
