import AxeBuilder from "@axe-core/playwright"
import type { Page } from "@playwright/test"

export interface Finding {
  view: string
  rule: string
  impact: string
  help: string
  nodes: string[]
}

/** WCAG 2.2 A and AA (PROJECT.md §6.2.8), plus axe's best-practice rules. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]

export async function audit(page: Page, view: string): Promise<Finding[]> {
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  return result.violations.map((v) => ({
    view,
    rule: v.id,
    impact: v.impact ?? "unknown",
    help: v.help,
    nodes: v.nodes.slice(0, 4).map((n) => `${n.target.join(" ")} :: ${(n.failureSummary ?? "").split("\n").slice(1, 3).join(" | ")}`.slice(0, 260)),
  }))
}

export function format(findings: Finding[]): string {
  return findings.map((f) => `[${f.impact}] ${f.rule} on "${f.view}": ${f.help}\n    ${f.nodes.join("\n    ")}`).join("\n")
}
