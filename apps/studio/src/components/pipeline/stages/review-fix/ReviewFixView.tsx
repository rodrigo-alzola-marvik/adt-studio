import { useMemo, useState } from "react"
import { Eye, Play, RotateCcw, Wrench } from "lucide-react"
import { Link } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import type { ReviewFixSectionStatus } from "@adt/types"
import { api } from "@/api/client"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/pipeline/components/LoadingState"
import { StageBlockedState } from "@/components/pipeline/components/StageBlockedState"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookTasks } from "@/hooks/use-book-tasks"
import { useAccessibilityAssessment } from "@/hooks/use-debug"
import { usePages } from "@/hooks/use-pages"
import { useReviewFixReport } from "@/hooks/use-review-fix"
import { cn } from "@/lib/utils"
import { STATUS_LABELS } from "./labels"
import { ReviewFixSectionCard } from "./ReviewFixSectionCard"
import { ReviewFixSummaryCards } from "./ReviewFixSummaryCards"

type Filter = "attention" | ReviewFixSectionStatus | "all"

const FILTERS: Filter[] = ["attention", "fixed", "failed", "not-fixable", "clean", "skipped", "all"]

export function ReviewFixView({ bookLabel }: { bookLabel: string }) {
  const { t, i18n } = useLingui()
  const { apiKey } = useApiKey()
  const hasProvider = useBookStructuredTextAvailability(bookLabel)
  const { data: pages, isLoading: pagesLoading } = usePages(bookLabel)
  const { data: accessibility, isLoading: accessibilityLoading } = useAccessibilityAssessment(bookLabel)
  const { data: reportData, isLoading: reportLoading } = useReviewFixReport(bookLabel)
  const { tasks } = useBookTasks(bookLabel)
  const [auditOnly, setAuditOnly] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>("attention")

  const runningTask = tasks.find((task) => task.kind === "review-fix" && (task.status === "running" || task.status === "queued"))
  const lastFailure = tasks.find((task) => task.kind === "review-fix" && task.status === "failed")
  const report = reportData?.report ?? null
  const hasRendering = (pages ?? []).some((page) => page.hasRendering)
  const validationDone = Boolean(accessibility?.assessment)
  const running = submitting || Boolean(runningTask)

  const sections = useMemo(() => {
    const all = report?.sections ?? []
    if (filter === "all") return all
    if (filter === "attention") return all.filter((section) => section.status !== "clean" && section.status !== "skipped")
    return all.filter((section) => section.status === filter)
  }, [report, filter])

  const run = async () => {
    setSubmitting(true)
    setError(null)
    try {
      await api.runReviewFix(bookLabel, apiKey, { auditOnly })
    } catch (e) {
      setError(e instanceof Error ? e.message : t`Review and Fix could not start`)
    } finally {
      setSubmitting(false)
    }
  }

  if (pagesLoading || accessibilityLoading || reportLoading) {
    return <LoadingState label={<Trans>Loading Review and Fix...</Trans>} />
  }

  if (!hasRendering) {
    return <StageBlockedState bookLabel={bookLabel} reason="storyboard-missing" stageLabel={<Trans>Review and Fix</Trans>} />
  }

  const disabledReason = !validationDone
    ? t`Run Validation first: Review and Fix uses its results.`
    : !hasProvider
      ? t`Connect an AI provider to run Review and Fix.`
      : null

  return (
    <div className="flex h-full min-h-0 flex-col bg-muted/20">
      <div className="border-b border-border bg-background/80 px-4 py-3 backdrop-blur-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-full bg-cyan-100 p-2 text-cyan-800">
              <Wrench className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold"><Trans>Review and Fix</Trans></h3>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                <Trans>
                  Reviews every screen against its PDF page and the Validation results, then fixes what it finds.
                  Each fix is saved as a new version of the section, so you can go back to the previous one in Storyboard.
                </Trans>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={auditOnly}
                onChange={(event) => setAuditOnly(event.target.checked)}
                disabled={running}
              />
              <Trans>Only review, do not fix</Trans>
            </label>
            {report && report.summary.fixedCount > 0 ? (
              <Button asChild variant="outline" size="sm" className="h-8 text-xs">
                <Link to="/books/$label/$step" params={{ label: bookLabel, step: "preview" }}>
                  <Eye className="h-3.5 w-3.5" />
                  <Trans>See the changes in Preview</Trans>
                </Link>
              </Button>
            ) : null}
            <Button
              size="sm"
              className="h-8 bg-cyan-700 text-xs text-white hover:bg-cyan-800"
              onClick={() => void run()}
              disabled={running || disabledReason !== null}
              title={disabledReason ?? undefined}
            >
              {report ? <RotateCcw className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {report ? <Trans>Run Review and Fix again</Trans> : <Trans>Run Review and Fix</Trans>}
            </Button>
          </div>
        </div>

        {disabledReason ? (
          <p className="mt-3 text-sm text-amber-800">
            {disabledReason}{" "}
            {!validationDone ? (
              <Link to="/books/$label/$step" params={{ label: bookLabel, step: "validation" }} className="font-medium underline">
                <Trans>Open Validation</Trans>
              </Link>
            ) : null}
          </p>
        ) : null}

        {runningTask ? (
          <div className="mt-3" role="status">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{runningTask.progressMessage ?? t`Starting...`}</span>
              {runningTask.progressPercent !== undefined ? <span>{runningTask.progressPercent}%</span> : null}
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-cyan-600 transition-all"
                style={{ width: `${runningTask.progressPercent ?? 2}%` }}
              />
            </div>
          </div>
        ) : null}

        {error || (!runningTask && lastFailure?.error) ? (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error ?? lastFailure?.error}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        {!report ? (
          <p className="text-sm text-muted-foreground">
            <Trans>Review and Fix has not run on this book yet.</Trans>
          </p>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              <Trans>
                Last run finished {new Date(report.completedAt).toLocaleString()} with {report.auditModel}.
              </Trans>
              {!report.applyFixes ? <> <Trans>Review only: no fix was saved.</Trans></> : null}
            </p>
            <ReviewFixSummaryCards summary={report.summary} />

            <div className="flex flex-wrap gap-1" role="group" aria-label={t`Filter sections`}>
              {FILTERS.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilter(value)}
                  aria-pressed={filter === value}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs",
                    filter === value ? "border-cyan-700 bg-cyan-700 text-white" : "border-border bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {value === "attention" ? t`Needs attention` : value === "all" ? t`All` : i18n._(STATUS_LABELS[value])}
                </button>
              ))}
            </div>

            {sections.length === 0 ? (
              <p className="text-sm text-muted-foreground"><Trans>No sections match this filter.</Trans></p>
            ) : (
              <div className="space-y-2">
                {sections.map((section) => (
                  <ReviewFixSectionCard
                    key={`${section.pageId}:${section.sectionId}:${section.sectionIndex}`}
                    bookLabel={bookLabel}
                    section={section}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
