import { Link } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import type { ReviewFixSectionResult } from "@adt/types"
import { cn } from "@/lib/utils"
import {
  CATEGORY_LABELS,
  SEVERITY_CLASSES,
  SEVERITY_LABELS,
  SOURCE_LABELS,
  STATUS_CLASSES,
  STATUS_LABELS,
} from "./labels"

export function ReviewFixSectionCard({
  bookLabel,
  section,
}: {
  bookLabel: string
  section: ReviewFixSectionResult
}) {
  const { i18n } = useLingui()
  const pageNumber = section.pageNumber ?? section.pageId
  const sectionNumber = section.sectionIndex + 1

  return (
    <article className="rounded-lg border border-border bg-background p-3">
      <header className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">
          <Trans>Page {pageNumber}, section {sectionNumber}</Trans>
        </h4>
        <span className="text-xs text-muted-foreground">{section.sectionType}</span>
        <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", STATUS_CLASSES[section.status])}>
          {i18n._(STATUS_LABELS[section.status])}
        </span>
        <Link
          to="/books/$label/$step/$pageId"
          params={{ label: bookLabel, step: "storyboard", pageId: section.pageId }}
          className="ml-auto text-xs font-medium text-cyan-700 hover:underline"
        >
          <Trans>Open in Storyboard</Trans>
        </Link>
      </header>

      {section.findings.length > 0 ? (
        <ul className="mt-2 space-y-1.5">
          {section.findings.map((finding) => (
            <li key={finding.id} className="flex flex-wrap items-start gap-2 text-sm">
              <span className={cn("shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium", SEVERITY_CLASSES[finding.severity])}>
                {i18n._(SEVERITY_LABELS[finding.severity])}
              </span>
              <span className="min-w-0 flex-1">
                {finding.description}
                <span className="ml-1 text-xs text-muted-foreground">
                  ({i18n._(CATEGORY_LABELS[finding.category])} · {i18n._(SOURCE_LABELS[finding.source])})
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {section.fixSummary ? (
        <p className="mt-2 rounded-md bg-cyan-50 px-2 py-1.5 text-xs text-cyan-900">
          <span className="font-semibold"><Trans>Fix applied:</Trans></span> {section.fixSummary}
          {section.renderingVersionBefore !== undefined && section.renderingVersionAfter !== undefined ? (
            <span className="ml-1 text-cyan-700">
              <Trans>(version {section.renderingVersionBefore} → {section.renderingVersionAfter})</Trans>
            </span>
          ) : null}
        </p>
      ) : null}

      {section.note ? (
        <p className="mt-2 text-xs text-muted-foreground">{section.note}</p>
      ) : null}

      {section.contentCheckErrors && section.contentCheckErrors.length > 0 ? (
        <ul className="mt-1 list-disc pl-5 text-xs text-red-700">
          {section.contentCheckErrors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      ) : null}
    </article>
  )
}
