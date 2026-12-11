import { z } from "zod"

/**
 * Review and Fix — a stage that runs after Validation. It audits every
 * rendered section against its PDF page and the Validation results, fixes
 * what it can with targeted AI edits (each saved as a new rendering version),
 * and stores one report node for the whole book.
 */

export const REVIEW_FIX_REPORT_NODE = "review-fix-report"
export const REVIEW_FIX_REPORT_ITEM = "book"

export const ReviewFixSeverity = z.enum(["blocker", "major", "minor"])
export type ReviewFixSeverity = z.infer<typeof ReviewFixSeverity>

/** Where a finding came from. */
export const ReviewFixFindingSource = z.enum([
  /** The axe-core accessibility assessment stored by Validation. */
  "accessibility",
  /** A deterministic structural check run by this stage. */
  "structure",
  /** The vision review of the screen against its PDF page. */
  "visual",
])
export type ReviewFixFindingSource = z.infer<typeof ReviewFixFindingSource>

export const ReviewFixCategory = z.enum([
  "content",
  "activity",
  "layout",
  "legibility",
  "accessibility",
  "structure",
  "pictures",
  "design",
])
export type ReviewFixCategory = z.infer<typeof ReviewFixCategory>

export const ReviewFixFinding = z.object({
  id: z.string(),
  source: ReviewFixFindingSource,
  category: ReviewFixCategory,
  severity: ReviewFixSeverity,
  description: z.string(),
  /** What the fix step will ask the editor to do; empty when nothing can be done in HTML. */
  fixInstruction: z.string(),
  fixable: z.boolean(),
})
export type ReviewFixFinding = z.infer<typeof ReviewFixFinding>

export const ReviewFixSectionStatus = z.enum([
  /** Audited, nothing to fix. */
  "clean",
  /** A fix was applied and saved as a new rendering version. */
  "fixed",
  /** Findings exist but none can be fixed in the section HTML. */
  "not-fixable",
  /** A fix was attempted and rejected (content check, editor refusal or error). */
  "failed",
  /** Not audited (no rendering, fixed layout, unparseable). */
  "skipped",
])
export type ReviewFixSectionStatus = z.infer<typeof ReviewFixSectionStatus>

export const ReviewFixSectionResult = z.object({
  pageId: z.string(),
  pageNumber: z.number().int().nullable(),
  sectionIndex: z.number().int(),
  sectionId: z.string(),
  sectionType: z.string(),
  status: ReviewFixSectionStatus,
  findings: z.array(ReviewFixFinding),
  /** Why the section was skipped, or why a fix failed. */
  note: z.string().optional(),
  /** The fix the editor reports having made. */
  fixSummary: z.string().optional(),
  /** web-rendering versions before and after the fix, for rollback. */
  renderingVersionBefore: z.number().int().optional(),
  renderingVersionAfter: z.number().int().optional(),
  /** Content-check messages that rejected a fix attempt. */
  contentCheckErrors: z.array(z.string()).optional(),
})
export type ReviewFixSectionResult = z.infer<typeof ReviewFixSectionResult>

export const ReviewFixSummary = z.object({
  sectionCount: z.number().int(),
  auditedCount: z.number().int(),
  findingCount: z.number().int(),
  blockerCount: z.number().int(),
  majorCount: z.number().int(),
  minorCount: z.number().int(),
  fixedCount: z.number().int(),
  failedCount: z.number().int(),
  notFixableCount: z.number().int(),
  skippedCount: z.number().int(),
})
export type ReviewFixSummary = z.infer<typeof ReviewFixSummary>

export const ReviewFixReport = z.object({
  startedAt: z.string(),
  completedAt: z.string(),
  /** The model used for the audit. */
  auditModel: z.string(),
  /** Whether fixes were applied, or the run only audited. */
  applyFixes: z.boolean(),
  /** Whether a Validation accessibility assessment was available as input. */
  usedAccessibilityAssessment: z.boolean(),
  sections: z.array(ReviewFixSectionResult),
  summary: ReviewFixSummary,
})
export type ReviewFixReport = z.infer<typeof ReviewFixReport>

/** POST /books/:label/review-fix body. */
export const ReviewFixRunRequest = z.object({
  /** Only audit; do not save any fix. */
  auditOnly: z.boolean().optional(),
  /** Limit the run to these pages (all pages when omitted). */
  pageIds: z.array(z.string()).optional(),
})
export type ReviewFixRunRequest = z.infer<typeof ReviewFixRunRequest>

/** Structured output of the `review_fix_audit` prompt. */
export const reviewFixAuditLLMSchema = z.object({
  reasoning: z.string(),
  findings: z.array(
    z.object({
      category: ReviewFixCategory,
      severity: ReviewFixSeverity,
      description: z
        .string()
        .describe("What is wrong on the screen, specific enough to locate it (one or two sentences)"),
      fixable: z
        .boolean()
        .describe("true when it can be fixed by editing this section's HTML and styling alone, without new images or new learning content"),
      fix_instruction: z
        .string()
        .describe("An imperative instruction for an HTML editor that fixes it; empty when fixable is false"),
    }),
  ),
})
export type ReviewFixAuditLLMResponse = z.infer<typeof reviewFixAuditLLMSchema>
