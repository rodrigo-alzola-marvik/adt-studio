import { describe, expect, it } from "vitest"
import type { AccessibilityPageResult, ReviewFixFinding } from "@adt/types"
import {
  buildFixInstruction,
  checkSectionContent,
  runSectionChecks,
  sortFindings,
  summarizeReport,
} from "../review-fix/index.js"

const BEFORE = `<section data-section-id="pg001_sec001" data-section-type="text_and_images">
  <h1 class="adt-h1" data-id="t1">Lesson one</h1>
  <p data-id="t2">Read the text.</p>
  <img data-id="img1" src="images/img1.png" alt="A river" />
  <textarea data-id="f1" aria-label="Answer"></textarea>
</section>`

describe("checkSectionContent", () => {
  it("accepts a restyle that keeps text, ids, order and counts", () => {
    const after = `<section data-section-id="pg001_sec001" data-section-type="text_and_images" class="p-4">
  <div class="flex gap-4"><h1 class="adt-h1 text-cyan-800" data-id="t1">Lesson one</h1></div>
  <p class="max-w-prose" data-id="t2">Read the text.</p>
  <img data-id="img1" src="images/img1.png" alt="A river" class="w-full" />
  <textarea data-id="f1" aria-label="Answer" class="border"></textarea>
  <span class="sr-only">Screen reader hint</span>
</section>`
    expect(checkSectionContent(BEFORE, after)).toEqual([])
  })

  it("rejects changed visible text", () => {
    const after = BEFORE.replace("Read the text.", "Read the story.")
    expect(checkSectionContent(BEFORE, after).join("\n")).toContain("Visible text changed")
  })

  it("rejects a removed data-id and a removed picture", () => {
    const after = BEFORE.replace(`<img data-id="img1" src="images/img1.png" alt="A river" />`, "")
    const errors = checkSectionContent(BEFORE, after).join("\n")
    expect(errors).toContain("img1")
    expect(errors).toContain("Number of pictures changed")
  })

  it("rejects reordered content blocks", () => {
    const after = BEFORE.replace(
      `<h1 class="adt-h1" data-id="t1">Lesson one</h1>\n  <p data-id="t2">Read the text.</p>`,
      `<p data-id="t2">Read the text.</p>\n  <h1 class="adt-h1" data-id="t1">Lesson one</h1>`,
    )
    expect(checkSectionContent(BEFORE, after).join("\n")).toContain("order")
  })

  it("rejects a removed answer field unless control changes are allowed", () => {
    const after = BEFORE.replace(`<textarea data-id="f1" aria-label="Answer"></textarea>`, "")
    expect(checkSectionContent(BEFORE, after).join("\n")).toContain("answer fields")
    const allowed = checkSectionContent(BEFORE, after, { allowControlCountChange: true })
    expect(allowed.join("\n")).not.toContain("answer fields")
  })
})

describe("runSectionChecks", () => {
  it("turns the section's accessibility violations into findings", () => {
    const accessibility: AccessibilityPageResult[] = [{
      pageId: "pg001",
      sectionId: "pg001_sec001",
      href: "pg001_sec001.html",
      pageNumber: 1,
      title: null,
      violationCount: 1,
      incompleteCount: 0,
      passCount: 0,
      inapplicableCount: 0,
      violations: [{
        id: "image-alt",
        impact: "critical",
        description: "Ensure images have alternative text",
        help: "Images must have alternative text",
        helpUrl: "https://example.test",
        tags: [],
        nodes: [{ target: ["img"], html: "<img src=\"a.png\">" }],
      }],
      incomplete: [],
    }, {
      pageId: "pg002",
      sectionId: "pg002_sec001",
      href: "pg002_sec001.html",
      pageNumber: 2,
      title: null,
      violationCount: 1,
      incompleteCount: 0,
      passCount: 0,
      inapplicableCount: 0,
      violations: [{ id: "other", impact: "minor", description: "x", help: "x", helpUrl: "", tags: [], nodes: [] }],
      incomplete: [],
    }]
    const findings = runSectionChecks({ html: BEFORE, sectionId: "pg001_sec001", accessibility })
    const a11y = findings.filter((finding) => finding.source === "accessibility")
    expect(a11y).toHaveLength(1)
    expect(a11y[0].severity).toBe("major")
    expect(a11y[0].fixable).toBe(true)
  })

  it("reports unlabeled answer fields and multiple main headings", () => {
    const html = `<section data-section-id="s1" data-section-type="text_only">
  <h1 data-id="a">One</h1><h1 data-id="b">Two</h1>
  <p data-id="q">Question?</p><input type="text" data-id="f" />
</section>`
    const findings = runSectionChecks({ html, sectionId: "s1" })
    expect(findings.map((finding) => finding.id)).toEqual(
      expect.arrayContaining(["s1:structure:multiple-h1", "s1:structure:unlabeled-fields"]),
    )
    expect(findings.find((finding) => finding.id === "s1:structure:multiple-h1")?.fixable).toBe(false)
  })
})

describe("fix instruction and summary", () => {
  const finding = (id: string, severity: ReviewFixFinding["severity"], fixable = true): ReviewFixFinding => ({
    id,
    source: "visual",
    category: "layout",
    severity,
    description: id,
    fixInstruction: fixable ? `Fix ${id}` : "",
    fixable,
  })

  it("orders by severity and leaves out findings that cannot be fixed", () => {
    expect(sortFindings([finding("m", "minor"), finding("b", "blocker"), finding("j", "major")]).map((f) => f.id)).toEqual(["b", "j", "m"])
    const instruction = buildFixInstruction([finding("m", "minor"), finding("b", "blocker"), finding("x", "major", false)])
    expect(instruction).toContain("1. [blocker] Fix b")
    expect(instruction).toContain("2. [minor] Fix m")
    expect(instruction).not.toContain("Fix x")
    expect(buildFixInstruction([finding("x", "major", false)])).toBe("")
  })

  it("summarizes sections and findings", () => {
    const summary = summarizeReport([
      { pageId: "p", pageNumber: 1, sectionIndex: 0, sectionId: "a", sectionType: "t", status: "fixed", findings: [finding("1", "blocker")] },
      { pageId: "p", pageNumber: 1, sectionIndex: 1, sectionId: "b", sectionType: "t", status: "clean", findings: [] },
      { pageId: "p", pageNumber: 1, sectionIndex: 2, sectionId: "c", sectionType: "t", status: "skipped", findings: [] },
    ])
    expect(summary).toMatchObject({ sectionCount: 3, auditedCount: 2, findingCount: 1, blockerCount: 1, fixedCount: 1, skippedCount: 1 })
  })
})
