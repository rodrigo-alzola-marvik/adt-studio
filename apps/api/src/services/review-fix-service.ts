/**
 * Review and Fix — runs after Validation.
 *
 * For every rendered section of the book:
 *   1. audit: the Validation accessibility results for the section, Studio's
 *      structural checks, and a vision review of the screen (desktop and
 *      phone screenshots) against its printed PDF page;
 *   2. fix: one targeted AI edit (`aiEditSection`, the same edit the
 *      Storyboard offers) that addresses every fixable finding, gated by a
 *      content check so the fix cannot change what the section says;
 *   3. save: the fixed HTML becomes a new `web-rendering` version through the
 *      same save path as a Storyboard AI edit, so Preview shows it and the
 *      previous version stays restorable.
 * The run ends by storing one `review-fix-report` node for the whole book.
 */
import crypto from "node:crypto"
import path from "node:path"
import { HTTPException } from "hono/http-exception"
import { createBookStorage } from "@adt/storage"
import type { Storage } from "@adt/storage"
import { createLLMModel, createPromptEngine } from "@adt/llm"
import type { LLMModel, ResolvedCredentials } from "@adt/llm"
import {
  AccessibilityAssessmentOutput,
  PageSectioningOutput,
  REVIEW_FIX_REPORT_ITEM,
  REVIEW_FIX_REPORT_NODE,
  WebRenderingOutput,
  reviewFixAuditLLMSchema,
  type AccessibilityPageResult,
  type ReviewFixAuditLLMResponse,
  type ReviewFixFinding,
  type ReviewFixReport,
  type ReviewFixSectionResult,
} from "@adt/types"
import {
  activeSectioningPages,
  buildFixInstruction,
  buildScreenshotHtml,
  buildTypographyCss,
  checkSectionContent,
  createScreenshotRenderer,
  inputSignature,
  loadBookConfig,
  readTypography,
  renderedSectionId,
  resolveBookLanguage,
  resolvePageDirection,
  resolveVisualReviewModelId,
  runSectionChecks,
  SCREENSHOT_VIEWPORTS,
  stampRenderedOwner,
  summarizeReport,
  withLegacyRenderingOwnership,
  type ScreenshotRenderer,
} from "@adt/pipeline"
import { aiEditSection } from "./page-edit-service.js"
import { assertAuthoredIdle } from "./authored-output-service.js"
import { loadEditableRendering, saveStoryboardNode } from "../routes/pages.js"

export interface RunReviewFixOptions {
  label: string
  booksDir: string
  promptsDir: string
  webAssetsDir: string
  configPath?: string
  credentials: ResolvedCredentials
  /** Only audit; save no fix. */
  auditOnly?: boolean
  /** Limit the run to these pages. */
  pageIds?: string[]
  emitProgress?: (message: string, percent?: number) => void
}

/** Viewports the audit screenshots: desktop and phone, as the manual process does. */
const AUDIT_VIEWPORTS = SCREENSHOT_VIEWPORTS.filter((viewport) => viewport.label === "desktop" || viewport.label === "mobile")

/** One fix attempt plus one retry with the content-check errors as feedback. */
const MAX_FIX_ATTEMPTS = 2

const IMG_DATA_ID = /<img\s[^>]*data-id="([^"]+)"/g

function withStorage<T>(label: string, booksDir: string, fn: (storage: Storage) => T): T {
  const storage = createBookStorage(label, booksDir)
  try {
    return fn(storage)
  } finally {
    storage.close()
  }
}

interface SectionTarget {
  pageId: string
  pageNumber: number | null
  sectionIndex: number
  sectionId: string
  sectionType: string
  html: string
}

interface PageTargets {
  pageId: string
  pageNumber: number | null
  sections: SectionTarget[]
  skipped: ReviewFixSectionResult[]
}

function sectionTypeOf(html: string): string {
  return /data-section-type="([^"]+)"/.exec(html)?.[1] ?? "unknown"
}

/** The sections of one page that the stage can audit, read from the current versions. */
function readPageTargets(storage: Storage, pageId: string, pageNumber: number | null): PageTargets {
  const skipped: ReviewFixSectionResult[] = []
  const skip = (sectionIndex: number, sectionId: string, sectionType: string, note: string) =>
    skipped.push({ pageId, pageNumber, sectionIndex, sectionId, sectionType, status: "skipped", findings: [], note })

  const renderingRow = storage.getLatestNodeData("web-rendering", pageId)
  if (renderingRow?.data == null) return { pageId, pageNumber, sections: [], skipped }
  if (storage.getLatestNodeData("fixed-layout-sectioning", pageId)?.data != null) {
    skip(0, pageId, "fixed-layout", "Fixed-layout pages are not reviewed by this stage yet.")
    return { pageId, pageNumber, sections: [], skipped }
  }
  const parsed = WebRenderingOutput.safeParse(renderingRow.data)
  if (!parsed.success) {
    skip(0, pageId, "unknown", "The page rendering could not be read.")
    return { pageId, pageNumber, sections: [], skipped }
  }
  const sections: SectionTarget[] = []
  for (const section of withLegacyRenderingOwnership(storage, pageId, parsed.data, true).sections) {
    const sectionId = renderedSectionId(section)
    const sectionType = section.sectionType ?? sectionTypeOf(section.html)
    if (!sectionId) {
      skip(section.sectionIndex, `${pageId}#${section.sectionIndex}`, sectionType, "Section ownership is ambiguous; it was left as it is.")
      continue
    }
    sections.push({ pageId, pageNumber, sectionIndex: section.sectionIndex, sectionId, sectionType, html: section.html })
  }
  return { pageId, pageNumber, sections, skipped }
}

function imagesForHtml(storage: Storage, html: string): Map<string, { base64: string }> {
  const images = new Map<string, { base64: string }>()
  IMG_DATA_ID.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = IMG_DATA_ID.exec(html)) !== null) {
    try {
      images.set(match[1], { base64: storage.getImageBase64(match[1]) })
    } catch {
      // Not in storage: the screenshot shows a broken picture, which the audit may report.
    }
  }
  return images
}

function describeKnownFindings(findings: readonly ReviewFixFinding[]): string {
  return findings.map((finding) => `- [${finding.severity}] ${finding.description}`).join("\n")
}

interface AuditContext {
  label: string
  booksDir: string
  webAssetsDir: string
  model: LLMModel
  renderer: ScreenshotRenderer
  typographyCss: string
  language: string
  pageDirection: string
  correlationId: string
}

async function screenshotSection(ctx: AuditContext, html: string): Promise<{ label: string; width: number; base64: string }[]> {
  const images = withStorage(ctx.label, ctx.booksDir, (storage) => imagesForHtml(storage, html))
  const screenshotHtml = await buildScreenshotHtml({
    sectionHtml: html,
    label: ctx.label,
    images,
    webAssetsDir: ctx.webAssetsDir,
    typographyCss: ctx.typographyCss,
    language: ctx.language,
  })
  const shots: { label: string; width: number; base64: string }[] = []
  for (const viewport of AUDIT_VIEWPORTS) {
    const base64 = await ctx.renderer.screenshot(screenshotHtml, { width: viewport.width, height: viewport.height })
    shots.push({ label: viewport.label, width: viewport.width, base64 })
  }
  withStorage(ctx.label, ctx.booksDir, (storage) => {
    for (const shot of shots) {
      const hash = crypto.createHash("sha256").update(shot.base64).digest("hex").slice(0, 16)
      storage.putDebugImage(hash, Buffer.from(shot.base64, "base64"))
    }
  })
  return shots
}

async function visualFindings(
  ctx: AuditContext,
  target: SectionTarget,
  known: readonly ReviewFixFinding[],
): Promise<ReviewFixFinding[]> {
  const pageImageBase64 = withStorage(ctx.label, ctx.booksDir, (storage) => {
    try {
      return storage.getPageImageBase64(target.pageId)
    } catch {
      return null
    }
  })
  if (!pageImageBase64) return []
  const screenshots = await screenshotSection(ctx, target.html)
  const result = await ctx.model.generateObject<ReviewFixAuditLLMResponse>({
    schema: reviewFixAuditLLMSchema,
    prompt: "review_fix_audit",
    context: {
      section_type: target.sectionType,
      section_html: target.html,
      known_findings: describeKnownFindings(known),
      page_image_base64: pageImageBase64,
      screenshots,
      page_direction: ctx.pageDirection,
    },
    maxRetries: 2,
    log: {
      taskType: "review-fix",
      pageId: target.pageId,
      promptName: "review_fix_audit",
      sectionIndex: target.sectionIndex,
      correlationId: ctx.correlationId,
    },
  })
  return result.object.findings.map((finding, index) => ({
    id: `${target.sectionId}:visual:${index}`,
    source: "visual" as const,
    category: finding.category,
    severity: finding.severity,
    description: finding.description,
    fixInstruction: finding.fixable ? finding.fix_instruction : "",
    fixable: finding.fixable && finding.fix_instruction.trim().length > 0,
  }))
}

/** Save fixed section HTML as a new rendering version, exactly as a Storyboard AI edit does. */
function saveFixedSection(
  label: string,
  booksDir: string,
  target: SectionTarget,
  html: string,
  activityAnswers: Record<string, string> | undefined,
): { before: number | undefined; after: number | undefined } {
  return withStorage(label, booksDir, (storage) => {
    assertAuthoredIdle(storage)
    return storage.transaction(() => {
      const source = storage.getLatestNodeData("page-sectioning", target.pageId)
      const sectioning = PageSectioningOutput.safeParse(source?.data)
      if (!sectioning.success) throw new HTTPException(409, { message: "Sectioning is unavailable. Existing content has been preserved." })
      const rendering = loadEditableRendering(storage, target.pageId, sectioning.data)
      if (!rendering) throw new HTTPException(409, { message: "This page cannot be edited section by section." })
      const current = rendering.sections.find((entry) => renderedSectionId(entry) === target.sectionId)
      if (!current) throw new HTTPException(409, { message: "The section is no longer on this page." })
      if (current.html !== target.html) throw new HTTPException(409, { message: "The section changed during the review. Existing content has been preserved." })
      const before = storage.getLatestNodeData("web-rendering", target.pageId)?.version
      const updated = {
        sections: rendering.sections.map((entry) =>
          renderedSectionId(entry) === target.sectionId
            ? {
                ...entry,
                sectionId: target.sectionId,
                html: stampRenderedOwner(html, target.sectionId),
                ...(activityAnswers ? { activityAnswers } : {}),
              }
            : entry,
        ),
      }
      const renderingChanged =
        inputSignature(rendering.sections.map(({ html: h, activityAnswers: a }) => ({ html: h, activityAnswers: a }))) !==
        inputSignature(updated.sections.map(({ html: h, activityAnswers: a }) => ({ html: h, activityAnswers: a })))
      if (source) saveStoryboardNode(storage, "page-sectioning", target.pageId, source.data, { renderingInSync: true, renderingChanged })
      const after = saveStoryboardNode(storage, "web-rendering", target.pageId, updated)
      return { before, after }
    })
  })
}

async function fixSection(
  options: RunReviewFixOptions,
  target: SectionTarget,
  findings: ReviewFixFinding[],
): Promise<ReviewFixSectionResult> {
  const base: ReviewFixSectionResult = {
    pageId: target.pageId,
    pageNumber: target.pageNumber,
    sectionIndex: target.sectionIndex,
    sectionId: target.sectionId,
    sectionType: target.sectionType,
    status: "failed",
    findings,
  }
  const instruction = buildFixInstruction(findings)
  const allowControlCountChange = findings.some((finding) => finding.fixable && finding.category === "activity")
  let feedback = ""
  let lastErrors: string[] = []
  for (let attempt = 1; attempt <= MAX_FIX_ATTEMPTS; attempt += 1) {
    const result = await aiEditSection({
      label: options.label,
      pageId: target.pageId,
      sectionIndex: target.sectionIndex,
      instruction: feedback ? `${instruction}\n\nA previous attempt was rejected because it changed the content:\n${feedback}\nKeep the content exactly as it is this time.` : instruction,
      currentHtml: target.html,
      booksDir: options.booksDir,
      promptsDir: options.promptsDir,
      webAssetsDir: options.webAssetsDir,
      configPath: options.configPath,
      credentials: options.credentials,
    })
    if (result.status === "unsupported") {
      return { ...base, note: result.reason || result.reasoning }
    }
    lastErrors = checkSectionContent(target.html, result.html, { allowControlCountChange })
    if (lastErrors.length === 0) {
      const versions = saveFixedSection(options.label, options.booksDir, target, result.html, result.activityAnswers)
      return {
        ...base,
        status: "fixed",
        fixSummary: result.reasoning,
        renderingVersionBefore: versions.before,
        renderingVersionAfter: versions.after,
      }
    }
    feedback = lastErrors.map((error) => `- ${error}`).join("\n")
  }
  return { ...base, contentCheckErrors: lastErrors, note: "The fix was rejected by the content check; the section was left as it was." }
}

export async function runReviewFix(options: RunReviewFixOptions): Promise<ReviewFixReport> {
  const startedAt = new Date().toISOString()
  const { label, booksDir, promptsDir, configPath } = options
  const emit = options.emitProgress ?? (() => {})
  const bookDir = path.join(path.resolve(booksDir), label)

  const setup = withStorage(label, booksDir, (storage) => {
    const config = loadBookConfig(label, booksDir, configPath)
    const language = resolveBookLanguage(storage, config)
    const assessment = AccessibilityAssessmentOutput.safeParse(storage.getLatestNodeData("accessibility-assessment", "book")?.data)
    const wanted = options.pageIds ? new Set(options.pageIds) : null
    const pages = activeSectioningPages(storage, config, bookDir).filter((page) => !wanted || wanted.has(page.pageId))
    return {
      config,
      language,
      pageDirection: resolvePageDirection(language, config.output_languages) ?? "",
      typographyCss: buildTypographyCss(readTypography(storage)),
      accessibility: assessment.success ? assessment.data.pages : undefined,
      pages: pages.map((page) => readPageTargets(storage, page.pageId, page.pageNumber ?? null)),
    }
  })

  const auditModelId = resolveVisualReviewModelId(setup.config)
  const promptEngine = createPromptEngine([path.join(bookDir, "prompts"), promptsDir], { basePromptModelId: setup.config.base_prompt_model })
  const model = createLLMModel({
    modelId: auditModelId,
    cacheDir: path.join(bookDir, ".cache"),
    promptEngine,
    onLog: (entry) => withStorage(label, booksDir, (storage) => storage.appendLlmLog(entry)),
    providerCredentials: options.credentials,
    reasoningEffort: setup.config.visual_review?.reasoning_effort ?? setup.config.default_reasoning_effort,
  })

  const renderer = await createScreenshotRenderer()
  const results: ReviewFixSectionResult[] = []
  const totalSections = setup.pages.reduce((sum, page) => sum + page.sections.length, 0)
  let done = 0
  try {
    for (const page of setup.pages) {
      results.push(...page.skipped)
      for (const target of page.sections) {
        done += 1
        const where = page.pageNumber != null ? `page ${page.pageNumber}` : page.pageId
        emit(`Reviewing ${where}, section ${target.sectionIndex + 1} (${done}/${totalSections})`, totalSections ? Math.round((done / totalSections) * 100) : undefined)
        const ctx: AuditContext = {
          label,
          booksDir,
          webAssetsDir: options.webAssetsDir,
          model,
          renderer,
          typographyCss: setup.typographyCss,
          language: setup.language,
          pageDirection: setup.pageDirection,
          correlationId: crypto.randomUUID(),
        }
        try {
          const known = runSectionChecks({ html: target.html, sectionId: target.sectionId, accessibility: setup.accessibility as AccessibilityPageResult[] | undefined })
          const visual = await visualFindings(ctx, target, known)
          const findings = [...known, ...visual]
          const base = {
            pageId: target.pageId,
            pageNumber: target.pageNumber,
            sectionIndex: target.sectionIndex,
            sectionId: target.sectionId,
            sectionType: target.sectionType,
            findings,
          }
          if (findings.length === 0) {
            results.push({ ...base, status: "clean" })
          } else if (!findings.some((finding) => finding.fixable)) {
            results.push({ ...base, status: "not-fixable" })
          } else if (options.auditOnly) {
            results.push({ ...base, status: "not-fixable", note: "Audit only: no fix was applied." })
          } else {
            emit(`Fixing ${where}, section ${target.sectionIndex + 1} (${done}/${totalSections})`, totalSections ? Math.round((done / totalSections) * 100) : undefined)
            results.push(await fixSection(options, target, findings))
          }
        } catch (err) {
          results.push({
            pageId: target.pageId,
            pageNumber: target.pageNumber,
            sectionIndex: target.sectionIndex,
            sectionId: target.sectionId,
            sectionType: target.sectionType,
            status: "failed",
            findings: [],
            note: err instanceof Error ? err.message : String(err),
          })
        }
      }
    }
  } finally {
    await renderer.close()
  }

  const report: ReviewFixReport = {
    startedAt,
    completedAt: new Date().toISOString(),
    auditModel: auditModelId,
    applyFixes: !options.auditOnly,
    usedAccessibilityAssessment: setup.accessibility !== undefined,
    sections: results,
    summary: summarizeReport(results),
  }
  withStorage(label, booksDir, (storage) => storage.putNodeData(REVIEW_FIX_REPORT_NODE, REVIEW_FIX_REPORT_ITEM, report))
  return report
}

export function readReviewFixReport(label: string, booksDir: string): { report: ReviewFixReport | null; version: number | null } {
  return withStorage(label, booksDir, (storage) => {
    const row = storage.getLatestNodeData(REVIEW_FIX_REPORT_NODE, REVIEW_FIX_REPORT_ITEM)
    if (row?.data == null) return { report: null, version: null }
    return { report: row.data as ReviewFixReport, version: row.version }
  })
}
