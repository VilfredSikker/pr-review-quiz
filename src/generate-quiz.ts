import Anthropic from "@anthropic-ai/sdk";
import { Octokit } from "@octokit/rest";
import * as fs from "node:fs";
import * as path from "node:path";

export interface Question {
  level: 1 | 2 | 3;
  category: string;
  q: string;
  options: [string, string, string, string];
  correct: 0 | 1 | 2 | 3;
  explanation: string;
}

export interface PRContext {
  number: number;
  title: string;
  description: string;
  url: string;
  issueTitle: string;
  issueUrl: string;
  changedFiles: { filename: string; status: string; changes: number }[];
  diff: string;
}

const MAX_DIFF_CHARS = 100_000;

function readFileIfExists(filePath: string): string {
  try {
    return fs.readFileSync(filePath, "utf-8");
  } catch {
    return "";
  }
}

function findLinkedIssueNumber(body: string): number | null {
  const patterns = [
    /(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi,
    /https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/(\d+)/gi,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(body);
    if (match) return parseInt(match[1], 10);
  }
  return null;
}

export async function fetchPRContext(
  octokit: Octokit,
  owner: string,
  repo: string,
  prNumber: number
): Promise<PRContext> {
  const [prResponse, filesResponse] = await Promise.all([
    octokit.pulls.get({ owner, repo, pull_number: prNumber }),
    octokit.paginate(octokit.pulls.listFiles, {
      owner,
      repo,
      pull_number: prNumber,
      per_page: 100,
    }),
  ]);

  const pr = prResponse.data;
  const files = filesResponse;

  // Fetch diff
  const diffResponse = await octokit.pulls.get({
    owner,
    repo,
    pull_number: prNumber,
    mediaType: { format: "diff" },
  });
  let diff = diffResponse.data as unknown as string;

  // Truncate if too large
  if (diff.length > MAX_DIFF_CHARS) {
    // Sort files by changes descending, take top files that fit
    const sortedFiles = [...files].sort((a, b) => b.changes - a.changes);
    const sections = diff.split(/^diff --git /m).filter(Boolean);
    const sectionMap = new Map<string, string>();
    for (const section of sections) {
      const fileMatch = section.match(/^a\/(.+?) b\//);
      if (fileMatch) {
        sectionMap.set(fileMatch[1], "diff --git " + section);
      }
    }

    let truncatedDiff = "";
    const includedFiles: string[] = [];
    for (const file of sortedFiles) {
      const section = sectionMap.get(file.filename);
      if (section && truncatedDiff.length + section.length < MAX_DIFF_CHARS) {
        truncatedDiff += section;
        includedFiles.push(file.filename);
      }
    }
    diff = truncatedDiff;
    if (includedFiles.length < files.length) {
      diff += `\n\n# NOTE: Diff truncated. Showing ${includedFiles.length} of ${files.length} changed files (most-changed files prioritized).\n`;
    }
  }

  // Try to find linked issue
  let issueTitle = "";
  let issueUrl = "";
  const issueNumber = findLinkedIssueNumber(pr.body || "");
  if (issueNumber) {
    try {
      const issueResponse = await octokit.issues.get({
        owner,
        repo,
        issue_number: issueNumber,
      });
      issueTitle = issueResponse.data.title;
      issueUrl = issueResponse.data.html_url;
    } catch {
      // Issue might be in a different repo or inaccessible
    }
  }

  return {
    number: prNumber,
    title: pr.title,
    description: pr.body || "",
    url: pr.html_url,
    issueTitle,
    issueUrl,
    changedFiles: files.map((f) => ({
      filename: f.filename,
      status: f.status ?? "modified",
      changes: f.changes,
    })),
    diff,
  };
}

export async function generateQuestions(
  anthropic: Anthropic,
  prContext: PRContext,
  model: string,
  questionCount: number,
  reviewRulesPath: string,
  claudeMdPath: string,
  promptTemplatePath: string
): Promise<Question[]> {
  const promptTemplate = fs.readFileSync(promptTemplatePath, "utf-8");
  const claudeMdContent = readFileIfExists(claudeMdPath);
  const reviewMdContent = readFileIfExists(reviewRulesPath);

  const fileList = prContext.changedFiles
    .map((f) => `- ${f.filename} (${f.status}, ${f.changes} changes)`)
    .join("\n");

  const prompt = promptTemplate
    .replace(/\{\{pr_title\}\}/g, `<pr_title>\n${prContext.title}\n</pr_title>`)
    .replace(/\{\{pr_description\}\}/g, `<pr_description>\n${prContext.description || "No description provided."}\n</pr_description>`)
    .replace(/\{\{issue_body\}\}/g, prContext.issueTitle ? `<issue_body>\n${prContext.issueTitle}\n${prContext.issueUrl}\n</issue_body>` : "No linked issue.")
    .replace(/\{\{file_list\}\}/g, fileList)
    .replace(/\{\{claude_md_content\}\}/g, claudeMdContent || "No project standards file found.")
    .replace(/\{\{review_md_content\}\}/g, reviewMdContent || "No review rules file found.")
    .replace(/\{\{diff\}\}/g, `<diff>\n${prContext.diff}\n</diff>`)
    .replace(/\{\{question_count\}\}/g, String(questionCount));

  const response = await anthropic.messages.create({
    model,
    max_tokens: 8192,
    messages: [{ role: "user", content: prompt }],
  });

  const text = response.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");

  return parseQuestions(text, questionCount);
}

function parseQuestions(text: string, expectedCount: number): Question[] {
  // Extract JSON array from response (might be wrapped in markdown code blocks)
  const jsonMatch = text.match(/\[[\s\S]*?\]/);
  if (!jsonMatch) {
    throw new Error("Claude response did not contain a JSON array");
  }

  const parsed = JSON.parse(jsonMatch[0]);
  if (!Array.isArray(parsed)) {
    throw new Error("Parsed response is not an array");
  }

  // Validate each question
  const questions: Question[] = [];
  for (const item of parsed) {
    if (
      typeof item.level !== "number" ||
      typeof item.category !== "string" ||
      typeof item.q !== "string" ||
      !Array.isArray(item.options) ||
      item.options.length !== 4 ||
      typeof item.correct !== "number" ||
      item.correct < 0 ||
      item.correct > 3 ||
      typeof item.explanation !== "string"
    ) {
      console.warn("Skipping malformed question:", JSON.stringify(item).slice(0, 200));
      continue;
    }
    questions.push({
      level: item.level,
      category: item.category,
      q: item.q,
      options: item.options,
      correct: item.correct,
      explanation: item.explanation,
    });
  }

  if (questions.length === 0) {
    throw new Error("No valid questions parsed from Claude response");
  }

  if (questions.length < expectedCount) {
    console.warn(
      `Expected ${expectedCount} questions but got ${questions.length}`
    );
  }

  return questions;
}
