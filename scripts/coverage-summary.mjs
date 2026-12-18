#!/usr/bin/env node
// Renders coverage/coverage-summary.json (c8 --reporter=json-summary) as a
// Markdown table. CI redirects the output to $GITHUB_STEP_SUMMARY so the
// table shows on the workflow run page; locally it prints to stdout.
import { readFileSync } from "node:fs";
import { relative } from "node:path";

const summaryPath = "coverage/coverage-summary.json";
let summary;
try {
  summary = JSON.parse(readFileSync(summaryPath, "utf8"));
} catch {
  console.error(`coverage-summary: cannot read ${summaryPath} — run npm run test:coverage first`);
  process.exit(1);
}

const metrics = ["statements", "branches", "functions", "lines"];
const cell = (entry, metric) => `${entry[metric].pct.toFixed(1)}%`;
const row = (label, entry) =>
  `| ${label} | ${metrics.map((m) => cell(entry, m)).join(" | ")} |`;

const files = Object.entries(summary)
  .filter(([path]) => path !== "total")
  .sort(([a], [b]) => a.localeCompare(b));

console.log(
  [
    "## Coverage",
    "",
    "| File | Statements | Branches | Functions | Lines |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...files.map(([path, entry]) => row(`\`${relative(process.cwd(), path)}\``, entry)),
    row("**Total**", summary.total),
  ].join("\n"),
);
