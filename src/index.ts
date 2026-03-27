import Anthropic from "@anthropic-ai/sdk";
import { Octokit } from "@octokit/rest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fetchPRContext, generateQuestions } from "./generate-quiz.js";
import { buildHtml } from "./build-html.js";

async function main() {
  const anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  const githubToken = process.env.GITHUB_TOKEN;
  const prNumber = parseInt(process.env.INPUT_PR_NUMBER || "", 10);
  const repo = process.env.INPUT_REPO || "";
  const model = process.env.INPUT_MODEL || "claude-sonnet-4-20250514";
  const reviewRulesPath = process.env.INPUT_REVIEW_RULES_PATH || "REVIEW.md";
  const claudeMdPath = process.env.INPUT_CLAUDE_MD_PATH || "CLAUDE.md";
  const questionCount = parseInt(process.env.INPUT_QUESTION_COUNT || "12", 10);

  if (!questionCount || isNaN(questionCount) || questionCount < 1 || questionCount > 50) {
    throw new Error("INPUT_QUESTION_COUNT must be a number between 1 and 50");
  }

  if (!anthropicApiKey) throw new Error("ANTHROPIC_API_KEY is required");
  if (!githubToken) throw new Error("GITHUB_TOKEN is required");
  if (!prNumber || isNaN(prNumber)) throw new Error("INPUT_PR_NUMBER is required");
  if (!repo) throw new Error("INPUT_REPO is required");

  const [owner, repoName] = repo.split("/");
  if (!owner || !repoName) throw new Error(`Invalid repo format: ${repo}`);

  const anthropic = new Anthropic({ apiKey: anthropicApiKey });
  const octokit = new Octokit({ auth: githubToken });

  console.log(`Fetching PR #${prNumber} from ${repo}...`);
  const prContext = await fetchPRContext(octokit, owner, repoName, prNumber);

  if (prContext.diff.trim().length === 0) {
    console.log("PR has no diff — writing placeholder quiz.");
    fs.writeFileSync(
      "review-quiz.html",
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>PR Review Quiz</title></head><body><h1>No Changes</h1><p>PR #${prContext.number} has no diff — nothing to generate a quiz for.</p></body></html>`,
      "utf-8"
    );
    process.exit(0);
  }

  console.log(
    `PR has ${prContext.changedFiles.length} changed files. Generating ${questionCount} questions...`
  );

  // Resolve paths relative to workspace (action runs from the consuming repo checkout)
  const actionPath = path.dirname(new URL(import.meta.url).pathname);
  const promptTemplatePath = path.resolve(actionPath, "..", "prompt.md");
  const templateHtmlPath = path.resolve(actionPath, "..", "template.html");

  let questions;
  try {
    questions = await generateQuestions(
      anthropic,
      prContext,
      model,
      questionCount,
      reviewRulesPath,
      claudeMdPath,
      promptTemplatePath
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    const safeMessage = message.slice(0, 200).replace(/sk-ant-[^\s]*/g, '[REDACTED]');
    console.warn(`First attempt failed: ${safeMessage}. Retrying...`);
    questions = await generateQuestions(
      anthropic,
      prContext,
      model,
      questionCount,
      reviewRulesPath,
      claudeMdPath,
      promptTemplatePath
    );
  }

  console.log(`Generated ${questions.length} questions.`);

  buildHtml(templateHtmlPath, questions, prContext, "review-quiz.html");
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : "Unknown error";
  const safeMessage = message.slice(0, 200).replace(/sk-ant-[^\s]*/g, '[REDACTED]');
  console.error("Fatal error:", safeMessage);
  process.exit(1);
});
