import type { ReviewFixFinding, ReviewFixSectionResult, ReviewFixSummary } from "@adt/types"

const SEVERITY_ORDER = { blocker: 0, major: 1, minor: 2 } as const

/** Blockers first, then majors, then minors; stable within a level. */
export function sortFindings(findings: readonly ReviewFixFinding[]): ReviewFixFinding[] {
  return [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
}

/** One editing instruction covering every fixable finding of a section. */
export function buildFixInstruction(findings: readonly ReviewFixFinding[]): string {
  const fixable = sortFindings(findings).filter((finding) => finding.fixable && finding.fixInstruction.trim())
  if (fixable.length === 0) return ""
  const lines = fixable.map((finding, index) => `${index + 1}. [${finding.severity}] ${finding.fixInstruction.trim()}`)
  return [
    "Fix the following problems found when reviewing this screen against the printed book page.",
    "Rules: keep every visible text exactly as it is, keep every picture and every data-id, keep the order of the content, and do not add or remove questions or answer options.",
    "Fix them all in one edit:",
    ...lines,
  ].join("\n")
}

export function summarizeReport(sections: readonly ReviewFixSectionResult[]): ReviewFixSummary {
  const findings = sections.flatMap((section) => section.findings)
  const count = (status: ReviewFixSectionResult["status"]) => sections.filter((section) => section.status === status).length
  return {
    sectionCount: sections.length,
    auditedCount: sections.filter((section) => section.status !== "skipped").length,
    findingCount: findings.length,
    blockerCount: findings.filter((finding) => finding.severity === "blocker").length,
    majorCount: findings.filter((finding) => finding.severity === "major").length,
    minorCount: findings.filter((finding) => finding.severity === "minor").length,
    fixedCount: count("fixed"),
    failedCount: count("failed"),
    notFixableCount: count("not-fixable"),
    skippedCount: count("skipped"),
  }
}
