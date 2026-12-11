/**
 * Review and Fix — deterministic checks on one rendered section.
 *
 * Turns the Validation accessibility results for the section, and the
 * structural rules Studio already has for activities, into findings the fix
 * step can act on. Pure: no I/O, no model calls.
 */
import { DomUtils, parseDocument } from "htmlparser2"
import type {
  AccessibilityFinding,
  AccessibilityPageResult,
  ReviewFixFinding,
  ReviewFixSeverity,
} from "@adt/types"
import { inspectImportedActivity } from "../adt-round-trip/activity.js"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any

export interface SectionCheckInput {
  html: string
  sectionId: string
  /** Results of the Validation accessibility assessment for this section's page. */
  accessibility?: AccessibilityPageResult[]
}

function accessibilitySeverity(impact: string | null): ReviewFixSeverity {
  return impact === "critical" || impact === "serious" ? "major" : "minor"
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value
}

function accessibilityFinding(sectionId: string, finding: AccessibilityFinding, index: number): ReviewFixFinding {
  const targets = finding.nodes
    .slice(0, 5)
    .map((node) => truncate(node.html ?? node.target.join(" "), 160))
  const where = targets.length > 0 ? ` Affected elements: ${targets.join(" | ")}` : ""
  return {
    id: `${sectionId}:a11y:${finding.id}:${index}`,
    source: "accessibility",
    category: "accessibility",
    severity: accessibilitySeverity(finding.impact),
    description: `${finding.help} (${finding.id}, ${finding.nodes.length} element${finding.nodes.length === 1 ? "" : "s"})`,
    fixInstruction: `Fix this accessibility problem without changing the visible text, the pictures or the data-id values: ${finding.help}. ${finding.description}.${where}`,
    fixable: true,
  }
}

/** Accessibility violations stored by Validation for this section. */
export function accessibilityFindingsForSection(
  sectionId: string,
  pages: readonly AccessibilityPageResult[] | undefined,
): ReviewFixFinding[] {
  if (!pages) return []
  return pages
    .filter((page) => page.sectionId === sectionId)
    .flatMap((page) => page.violations)
    .map((finding, index) => accessibilityFinding(sectionId, finding, index))
}

/** Structural findings Studio can detect without a model. */
export function structuralFindingsForSection(html: string, sectionId: string): ReviewFixFinding[] {
  const findings: ReviewFixFinding[] = []

  const activity = inspectImportedActivity(html, sectionId, { allowSectionDataId: true })
  if (activity.isActivity && activity.validationErrors.length > 0) {
    activity.validationErrors.forEach((message, index) => {
      findings.push({
        id: `${sectionId}:activity:${activity.failedChecks[index] ?? index}`,
        source: "structure",
        category: "activity",
        severity: "major",
        description: `Activity markup does not meet the reader's contract: ${message}`,
        fixInstruction: `Repair the activity markup so the reader can run it, keeping every question, option, text and data-id: ${message}`,
        fixable: true,
      })
    })
  }

  const doc = parseDocument(html)
  const headings = DomUtils.findAll((el: Node) => el.name === "h1", doc.children) as Node[]
  if (headings.length > 1) {
    findings.push({
      id: `${sectionId}:structure:multiple-h1`,
      source: "structure",
      category: "structure",
      severity: "minor",
      description: `The screen has ${headings.length} main headings (h1); a screen should have one.`,
      // Heading rank changes are refused by the HTML editor; report only.
      fixInstruction: "",
      fixable: false,
    })
  }

  const fields = DomUtils.findAll((el: Node) => {
    if (el.name === "textarea") return true
    if (el.name !== "input") return false
    const type = (el.attribs?.type ?? "text").toLowerCase()
    return !["hidden", "button", "submit", "reset", "image", "radio", "checkbox"].includes(type)
  }, doc.children) as Node[]
  const unlabeled = fields.filter((field) => {
    const attrs = field.attribs ?? {}
    if (attrs["aria-label"]?.trim() || attrs["aria-labelledby"]?.trim() || attrs.title?.trim()) return false
    if (DomUtils.findOne((el: Node) => el.name === "label", [field.parent].filter(Boolean), true)) return false
    const id = attrs.id
    if (id && DomUtils.findOne((el: Node) => el.name === "label" && el.attribs?.for === id, doc.children, true)) return false
    return true
  })
  if (unlabeled.length > 0) {
    findings.push({
      id: `${sectionId}:structure:unlabeled-fields`,
      source: "structure",
      category: "accessibility",
      severity: "major",
      description: `${unlabeled.length} answer field${unlabeled.length === 1 ? " has" : "s have"} no label naming the question it answers.`,
      fixInstruction: "Give every answer field an accessible name that names the question it answers (aria-labelledby pointing to the question's element, or a visible label). Do not change any visible text.",
      fixable: true,
    })
  }

  return findings
}

/** All deterministic findings for one section. */
export function runSectionChecks(input: SectionCheckInput): ReviewFixFinding[] {
  return [
    ...accessibilityFindingsForSection(input.sectionId, input.accessibility),
    ...structuralFindingsForSection(input.html, input.sectionId),
  ]
}
