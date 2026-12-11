import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import type {
  ReviewFixCategory,
  ReviewFixFindingSource,
  ReviewFixSectionStatus,
  ReviewFixSeverity,
} from "@adt/types"

export const SEVERITY_LABELS: Record<ReviewFixSeverity, MessageDescriptor> = {
  blocker: msg`Blocker`,
  major: msg`Major`,
  minor: msg`Minor`,
}

export const SEVERITY_CLASSES: Record<ReviewFixSeverity, string> = {
  blocker: "bg-red-100 text-red-800 border-red-200",
  major: "bg-amber-100 text-amber-800 border-amber-200",
  minor: "bg-slate-100 text-slate-700 border-slate-200",
}

export const STATUS_LABELS: Record<ReviewFixSectionStatus, MessageDescriptor> = {
  clean: msg`No problems`,
  fixed: msg`Fixed`,
  "not-fixable": msg`Needs a person`,
  failed: msg`Fix rejected`,
  skipped: msg`Skipped`,
}

export const STATUS_CLASSES: Record<ReviewFixSectionStatus, string> = {
  clean: "bg-emerald-50 text-emerald-700 border-emerald-200",
  fixed: "bg-cyan-50 text-cyan-800 border-cyan-200",
  "not-fixable": "bg-amber-50 text-amber-800 border-amber-200",
  failed: "bg-red-50 text-red-700 border-red-200",
  skipped: "bg-slate-50 text-slate-600 border-slate-200",
}

export const SOURCE_LABELS: Record<ReviewFixFindingSource, MessageDescriptor> = {
  accessibility: msg`Accessibility check`,
  structure: msg`Structure check`,
  visual: msg`Review against the PDF`,
}

export const CATEGORY_LABELS: Record<ReviewFixCategory, MessageDescriptor> = {
  content: msg`Content`,
  activity: msg`Activity`,
  layout: msg`Layout`,
  legibility: msg`Legibility`,
  accessibility: msg`Accessibility`,
  structure: msg`Structure`,
  pictures: msg`Pictures`,
  design: msg`Design`,
}
