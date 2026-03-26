import Anthropic from "@anthropic-ai/sdk";
import { Octokit } from "@octokit/rest";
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
    console.log("PR has no diff — nothing to generate a quiz for.");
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
    console.warn(`First attempt failed: ${e}. Retrying with stricter prompt...`);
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
  console.error("Fatal error:", err);
  process.exit(1);
});
