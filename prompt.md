You are generating a technical review quiz for a pull request. The quiz tests whether
a human reviewer understands the design decisions, architecture choices, and logic
behind the code changes — not whether they can spot bugs (that's what automated review does).

## PR Context

**Title:** {{pr_title}}
**Description:** {{pr_description}}
**Linked Issue:** {{issue_body}}
**Changed Files:** {{file_list}}

## Project Standards

{{claude_md_content}}

## Review Rules

{{review_md_content}}

## Diff

```diff
{{diff}}
```

## Task

Generate exactly {{question_count}} multiple-choice questions (4 options each) about this PR.
Return ONLY a JSON array, no other text.

### Question Categories

Distribute questions across these categories. Not every category needs questions —
only generate questions where the PR changes are substantive enough to warrant them:

1. **Design Decisions** — Why was this approach chosen over alternatives?
   "Why did this PR use X instead of Y?"
   "What tradeoff does this design choice make?"

2. **Architecture & Patterns** — How do the changes fit into the existing system?
   "Which existing pattern does this follow?"
   "How does this change interact with [existing system]?"

3. **Logic & Correctness** — Does the reviewer understand what the code actually does?
   "What happens when [edge case]?"
   "What does [this function] return when [condition]?"

4. **Convention Compliance** — Does this follow project standards?
   "According to the project's coding standards, which approach is correct for [scenario]?"
   "What rule from REVIEW.md is most relevant to [this change]?"

5. **Impact & Risk** — What are the implications of merging this?
   "What would break if [part of this change] were reverted?"
   "Which downstream system is affected by this change?"

### Difficulty Levels

Assign each question a level (distribute roughly evenly):

- **Level 1** — Comprehension: Can the reviewer describe what changed and why?
- **Level 2** — Analysis: Can the reviewer reason about tradeoffs and interactions?
- **Level 3** — Evaluation: Can the reviewer identify risks, edge cases, or improvements?

### Question Quality Rules

- Every question must be **specific to this PR's diff** — no generic software questions
- Wrong options must be **plausible** — they should reflect real alternatives or common mistakes
- The correct answer's explanation should reference **specific files, lines, or patterns** from the diff
- If the PR touches database changes, include at least one question about migration safety
- If the PR touches API changes, include at least one question about backwards compatibility
- Questions should never be answerable without reading the PR

### Output Format

```json
[
  {
    "level": 1,
    "category": "design-decisions",
    "q": "Question text",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correct": 0,
    "explanation": "Why this is correct, referencing specific parts of the diff."
  }
]
```
