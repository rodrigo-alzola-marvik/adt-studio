/**
 * Review and Fix — content check.
 *
 * A fix may restyle and restructure a section, but it must not change what
 * the section says or asks. This compares the HTML before and after a fix and
 * returns one message per difference; an empty list means the fix keeps the
 * content. Pure: no I/O.
 */
import { DomUtils, parseDocument } from "htmlparser2"

// htmlparser2 does not export its node type ergonomically.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any

export interface ContentCheckOptions {
  /** Allow the number of answer controls (input, textarea, select) to change.
   * Set when a finding asks to remove or add answer fields. */
  allowControlCountChange?: boolean
}

interface ContentSnapshot {
  /** Visible text, whitespace-collapsed, in document order. */
  text: string
  /** data-id values in document order. */
  dataIds: string[]
  imageCount: number
  controlCount: number
  optionCount: number
}

const NON_VISIBLE_TAGS = new Set(["script", "style", "template", "noscript"])

function classList(node: Node): string[] {
  const raw = node?.attribs?.class
  return typeof raw === "string" ? raw.split(/\s+/).filter(Boolean) : []
}

/** Screen-reader-only text and hidden elements do not count as visible text:
 * a fix may add an accessible name without changing what the screen shows. */
function isHiddenFromView(node: Node): boolean {
  if (!node?.attribs) return false
  if (NON_VISIBLE_TAGS.has(node.name)) return true
  if ("hidden" in node.attribs) return true
  const classes = classList(node)
  return classes.includes("sr-only") || classes.includes("hidden")
}

function collectText(node: Node, out: string[]): void {
  if (node?.type === "text") {
    if (typeof node.data === "string") out.push(node.data)
    return
  }
  if (isHiddenFromView(node)) return
  for (const child of node?.children ?? []) collectText(child, out)
}

function normalizeText(raw: string): string {
  return raw
    .replace(/&nbsp;/g, " ")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function snapshotContent(html: string): ContentSnapshot {
  const doc = parseDocument(html)
  const parts: string[] = []
  collectText(doc, parts)
  const elements = DomUtils.findAll(() => true, doc.children) as Node[]
  const dataIds: string[] = []
  let imageCount = 0
  let controlCount = 0
  let optionCount = 0
  for (const el of elements) {
    const id = el.attribs?.["data-id"]
    if (typeof id === "string" && id.length > 0) dataIds.push(id)
    if (el.name === "img") imageCount += 1
    if (el.name === "textarea" || el.name === "select") controlCount += 1
    if (el.name === "input") {
      const type = (el.attribs?.type ?? "text").toLowerCase()
      if (type === "radio" || type === "checkbox") optionCount += 1
      else if (!["hidden", "button", "submit", "reset", "image"].includes(type)) controlCount += 1
    }
    if (classList(el).includes("activity-option")) optionCount += 1
  }
  return { text: normalizeText(parts.join(" ")), dataIds, imageCount, controlCount, optionCount }
}

function firstDifference(a: string, b: string): string {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1
  const from = Math.max(0, i - 30)
  return `before: "…${a.slice(from, i + 40)}…" after: "…${b.slice(from, i + 40)}…"`
}

/** Messages describing how `afterHtml` changes the content of `beforeHtml`. */
export function checkSectionContent(
  beforeHtml: string,
  afterHtml: string,
  options: ContentCheckOptions = {},
): string[] {
  const before = snapshotContent(beforeHtml)
  const after = snapshotContent(afterHtml)
  const errors: string[] = []

  if (before.text !== after.text) {
    errors.push(`Visible text changed (${firstDifference(before.text, after.text)})`)
  }

  const afterIds = new Set(after.dataIds)
  const missing = [...new Set(before.dataIds)].filter((id) => !afterIds.has(id))
  if (missing.length > 0) {
    errors.push(`Existing data-id values were removed: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? "…" : ""}`)
  }

  // Kept identifiers must keep their relative order.
  const beforeIds = new Set(before.dataIds)
  const keptBefore = before.dataIds.filter((id) => afterIds.has(id))
  const keptAfter = after.dataIds.filter((id) => beforeIds.has(id))
  const dedupe = (ids: string[]) => ids.filter((id, index) => ids.indexOf(id) === index)
  if (dedupe(keptBefore).join("\u0000") !== dedupe(keptAfter).join("\u0000")) {
    errors.push("The order of existing content blocks (data-id) changed")
  }

  if (before.imageCount !== after.imageCount) {
    errors.push(`Number of pictures changed from ${before.imageCount} to ${after.imageCount}`)
  }
  if (before.optionCount !== after.optionCount) {
    errors.push(`Number of answer options changed from ${before.optionCount} to ${after.optionCount}`)
  }
  if (!options.allowControlCountChange && before.controlCount !== after.controlCount) {
    errors.push(`Number of answer fields changed from ${before.controlCount} to ${after.controlCount}`)
  }

  return errors
}
