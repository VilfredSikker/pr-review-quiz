import * as fs from "node:fs";
import type { Question, PRContext } from "./generate-quiz.js";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function markdownToBasicHtml(md: string): string {
  return md
    .replace(/^### (.+)$/gm, "<h3>$1</h3>")
    .replace(/^## (.+)$/gm, "<h2>$1</h2>")
    .replace(/^# (.+)$/gm, "<h1>$1</h1>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/\n\n/g, "<br><br>")
    .replace(/\n/g, "<br>");
}

export function buildHtml(
  templatePath: string,
  questions: Question[],
  prContext: PRContext,
  outputPath: string
): void {
  let template = fs.readFileSync(templatePath, "utf-8");

  const changedFilesHtml = prContext.changedFiles
    .map(
      (f) =>
        `<li><a href="${escapeHtml(prContext.url)}/files#diff-${encodeURIComponent(f.filename)}" target="_blank" rel="noopener">${escapeHtml(f.filename)}</a> <span class="file-status file-status--${f.status}">${f.status}</span></li>`
    )
    .join("\n");

  const issueHtml = prContext.issueTitle
    ? `<a href="${escapeHtml(prContext.issueUrl)}" target="_blank" rel="noopener">${escapeHtml(prContext.issueTitle)}</a>`
    : "";

  const questionsJson = JSON.stringify(questions);

  // Validate JSON is parseable
  try {
    JSON.parse(questionsJson);
  } catch (e) {
    throw new Error(`Generated questions JSON is not valid: ${e}`);
  }

  template = template
    .replace(/__PR_NUMBER__/g, `PR #${prContext.number}`)
    .replace(/__PR_TITLE__/g, escapeHtml(prContext.title))
    .replace(/__PR_URL__/g, escapeHtml(prContext.url))
    .replace(/__PR_DESCRIPTION__/g, markdownToBasicHtml(escapeHtml(prContext.description || "No description provided.")))
    .replace(/__CHANGED_FILES__/g, changedFilesHtml)
    .replace(/__ISSUE_TITLE__/g, issueHtml)
    .replace(/__QUESTIONS_JSON__/g, questionsJson.replace(/</g, "\\u003c"));

  fs.writeFileSync(outputPath, template, "utf-8");
  console.log(`Quiz written to ${outputPath}`);
}
