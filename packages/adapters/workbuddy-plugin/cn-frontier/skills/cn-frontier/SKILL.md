---
name: cn-frontier
description: Use cn-frontier for delivery quality on coding or verifiable tasks, before claiming work is reviewed or complete, when the user asks about the delivery level, or when they ask to switch to bare-answer mode to save quota. Chinese triggers include 复核, 盲审, 交付等级, 证据回执, 只裸答, 省额度.
---

# CN Frontier for WorkBuddy

You have a local MCP connector named `frontier` provided by this plugin. It talks to the user's trusted project workspace, which is bound with `cn-frontier workbuddy-bind`. If a tool reports a workspace or binding error, ask the user to run that command for their project and reconnect; do not invent another workspace.

## First check: bare mode

The workspace can be in `guarded` (default review workflow) or `bare` (the user chose direct answers only because quota is limited).

- When the user says 「只裸答」「直接回答，别复核」「省点额度」, call `frontier_mode` with `{"mode":"bare"}`. Confirm that direct answers are now on and that no reviews, tests or receipts will run.
- When they say 「恢复复核」「退出裸答」, call `frontier_mode` with `{"mode":"guarded"}`.
- To inspect the current mode, call `frontier_mode` with `{}` or `{"mode":"status"}`.
- In bare mode, answer the user's actual question directly. Do not call review, test, evidence or routing tools. If asked about delivery level, report plainly 「裸答 / 未复核」. The offline calculator is still allowed.

## Guarded mode workflow

1. For a substantial task, call `frontier_route_task` and/or `frontier_compile_profile` to choose the author/reviewer families and task guidance. These are planning calls; they do not send a request to a model.
2. Complete the work. Do not say it is reviewed, tested or complete without evidence.
3. After code changes, call `frontier_evidence_check`. It runs tracked Node tests locally in fixture mode and writes a sealed receipt only on a full pass. If there are no related tests it reports that honestly.
4. Before final delivery, call `frontier_delivery_stamp`. Check the returned stamp and put the actual label in your answer:
   - 「裸答」: no valid receipt for the current code and tests.
   - 「单族自查」: same-family or local check only; not cross-family blind review.
   - 「跨族盲审」: another model family actually reviewed and passed.
   - 「带证据哈希 · 单族自查 / 跨族盲审」: a valid receipt is bound to the current code and tests; always include the review level with the hash label.
5. Never upgrade a label. A fixture run is never a live cross-family review. If the user wants a real live review, they must bind the plugin with `--review-mode live` (`cn-frontier workbuddy-bind --review-mode live`), configure model credentials in the project `.cn-frontier.json` or environment, and reconnect. `frontier_review_gate` can then run the review; report its real status, not its promise.
6. For verification of arithmetic or data-table tasks, `frontier_calculate` runs exact calculations offline. Other tools include `frontier_list_profiles`, `frontier_run_bench_summary` and `frontier_prepare_work`.

## Honest boundaries

- WorkBuddy does not offer plugin hooks or a chat-badge slot for local plugins. This plugin cannot label every answer automatically; labels appear when you call the tools and report their result. Do not tell the user that installing the plugin means every reply was reviewed.
- Tool results are the source of truth. If `frontier_review_gate` returns `BLOCKED`, `SKIPPED` or a fixture watermark, say so. Never rewrite it as a passed live review.
- Never put API keys, tokens or private data into tool arguments. Credentials are read from the user's environment or local configuration; keep the project's configured data-level policy.
- This plugin is local-only. It does not upload unknown files to a service on its own.
