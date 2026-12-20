# cn-frontier

**Can't use Claude or GPT? Ship reliably with Chinese models inside the hosts you already use.**

A TypeScript toolkit (`dsh` desktop/headless plugin, official `WorkBuddy` local plugin, stdio MCP server, and exporters for `OpenCode` / `Cline` / `Claude Code` / generic hosts) that pairs **isolated QuickJS WASM execution**, **evidence-bound test gates**, and **cross-family blind review** across Chinese model families (up to 3 families per task: author, reviewer, conditional tie-breaker).

[中文](README.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md) · [Releases](https://github.com/rogers-kain/cn-frontier/releases)

### Real DSH Desktop capture: one click between guarded review and bare mode

Same `DeepSeek Harness` desktop host, same `DeepSeek-V4.1-Flash High` model, same prompt:

| **`● 模式：复核`** (25s · ≈¥0.0613 · `跨族盲审`) | **`● 模式：只裸答`** (12s · ≈¥0.0504 · `裸答 · 未复核`) |
| :---: | :---: |
| ![DSH Desktop guarded mode cross-family review](https://github.com/rogers-kain/cn-frontier/releases/download/v0.4.0/dsh-mode-guarded.jpg) | ![DSH Desktop bare mode unreviewed](https://github.com/rogers-kain/cn-frontier/releases/download/v0.4.0/dsh-mode-bare.jpg) |

## Verified highlights (0.4.0)

- **648-run three-host study** (`WorkBuddy` / `OpenCode` / `dsh`, offline-verified via `verify.mjs`, attached to the `v0.4.0` Release as `CN-Frontier-0.4.0-per-model-eval.zip`, self-provided API keys, `maxOutput=4096`, no DeepSeek, conservative ceiling ¥85.45 incl. ¥4.80 unsettled reservation):
  - Raw control: **`111/162` (68.5%)** final (`94.4%` simple / `85.2%` moderate / `25.9%` complex; 30 wrong, 21 blocked, ¥0.129/correct).
  - Single enhanced: **`145/162` (89.5%)** first draft (`87.0%` complex) → `131/162` (80.9%) final (4 wrong, 17 escalated, ¥0.190/correct).
  - Dual-family: **`149/162` (92.0%)** first draft (`90.7%` complex) → `125/162` (77.2%) final (**0 wrong**, 32 escalated, ¥0.175/correct).
  - **Three-family team**: `142/162` (87.7%) first draft → **`153/162` (94.4%)** final (`98.1%` / `98.1%` / `87.0%`; 1 wrong, 3 escalated, **¥0.159/correct** — cheaper per correct answer than single or dual).
  - Per-model final (`54` runs each): `qwen4-max` `72.2% → 96.3%` (¥0.147), `glm-5.4` `64.8% → 90.7%` (¥0.160), `kimi-k3.1-pro` `68.5% → 96.3%` (¥0.170).
- **Hard real-world 4-task suite incl. `DeepSeek V4.1 Flash`** (`R1`–`R4`, `maxOutput=8192`, 0 truncations, 0 blocked):
  - `v1` baseline (`36` paired runs, ¥6.02): control `5/12` (7 wrong) → single `9/12` (0 wrong, 3 escalated) → team3 `10/12` (0 wrong, 2 escalated).
  - After three targeted fixes (`useProgram()` for tabular non-`textRules` `service` tasks, `execute` retry for `schedule`/`decision`/tabular `service`, and parenthesized parsing for anonymous `function(rows) { ... }` expressions in `hostProgram.ts`), merged `v1 + v2 (7 reruns, ¥0.66) + v3 (dsh/R3-single, ¥0.015)` — *not a full 36-run rerun* — reached **`12/12` single** and **`12/12` team3** with **0 wrong deliveries**.

## 0.4.0 · Run tasks in WorkBuddy and OpenCode

[Guide and costs](docs/HOST_FINAL.md) · [Seven family configurations](docs/HOST_CONFIRM.md) · [Interactive comparison](docs/host-final.html) · [Release checks](docs/FINAL_ACCEPTANCE.md)

**Full CLI runs.** The `host-run` command launched WorkBuddy and OpenCode on applications for subsidies, support tickets, refunds and scheduling. Across 56 combinations, all 39 automatically delivered answers passed independent grading. Ten disagreements went to a person and seven runs stopped. With three families the team passed 7/8, correcting two wrong initial answers. Follow-up runs are reported separately.

The bundled Windows engines ran Qwen, GLM and Kimi on four new synthetic tasks locked before testing. In 24 matched single-draft comparisons, the controlled baseline passed **8/24** and the enhanced strategy passed **22/24**. Loading plans improved from 0/6 to 6/6 and electricity scheduling from 0/6 to 5/6. Each combination ran once per arm. The test covered the headless engines only.

Estimated cost at conservative rates fell 37.6% across the 22 pairs with complete usage receipts, including five truncated controls. In the 17 pairs where both answers could be graded, passes rose from 8 to 16 and cost fell 14.2%. Independent review in quality mode can add calls.

After installing dependencies and running `pnpm build`, try these offline commands.

```sh
pnpm cn-frontier host-run --target workbuddy --brief docs/examples/public-brief.txt --config docs/examples/host-team.json
pnpm cn-frontier host-run --target opencode --input docs/host-holdout/decision.json --config docs/examples/host-team.json --goal efficiency
pnpm check:final
```

Use `--brief` for public text drafts with human sign-off. Use `--input` for a task with explicit answer fields. The plan shows available families, call counts and a worst-case ceiling. Live mode accepts `--runtime auto` for tested Windows installations.

## Earlier study · One, two and three families

[Paired results](docs/host-comparison.html) · [Windows usage, costs and limitations](docs/HOST_TEAMS.md) · [Public receipts](docs/host-results.jsonl)

The bundled Windows engines drove Qwen4 Max, GLM-5.4 and Kimi K3.1 Pro on public synthetic tasks. In 41 pairs where both providers received requests, the control passed 32, added rules passed 31 and isolated execution passed 35. Execution corrected seven cases and regressed on four. WorkBuddy was flat and OpenCode gained three. The GUI remains untested.

| Available families | Quality mode | Three challenges on both hosts | Requests |
| --- | --- | ---: | ---: |
| 1 | Fresh session, explicitly degraded same-family check | GLM 4/6 | 11 |
| 2 | Blind independent solution, unresolved disagreements need a person | GLM + Qwen 4/6 | 13 |
| 3+ | A third solver joins only on disagreement over closed answers | GLM + Qwen + Kimi 6/6 | 20 |

One aggregator credential can expose three distinct families. Five votes involved a third family and one corrected the initial answer. These are small samples. The earlier compact WorkBuddy strategy passed 6/9. Updated parsing and a fallback restored 9/9 in ten calls, costing 43.5% less than the earlier full instructions. WorkBuddy now shortens prompts automatically for program tasks with `--goal efficiency` and `--strategy auto`. Quality mode keeps full instructions by default.

```sh
pnpm cn-frontier host-run --target opencode --input docs/host-challenge/schedule.json --config docs/examples/host-team.json
pnpm check:hosts
```

These commands preview routing and replay evidence offline. Paid runs require public input, trusted CNY price cards, an explicit installed runtime, `--mode live`, `--max-budget` and `--max-calls`. Review the local plan first.

## Harder tasks and cost · 0.3.0

[Paired runs and failures](docs/limits/index.html) · [Method, prices and reproduction](docs/LIMITS.md)

The [desktop pilot](docs/DESKTOP_HOSTS.md) used the bundled engines of WorkBuddy 5.13.2 and OpenCode 2.6.5. On first attempts, exact amount and output format passed together in 0/10 control and 8/10 enhanced Flash sessions, and 0/5 control and 1/5 enhanced Qwen sessions. Extra calls increased costs. The pilot covered only synthetic accounting tasks and did not exercise the graphical interfaces.

The tuning results below measure direct provider calls through cn-frontier. With Beijing Qwen4 Max, `--strategy focus --draft 2048` passed 10/10 on the tuning set and 3/4 on a repeat of its hardest items. The 1,024-token setting passed 8/10. Changing the first draft leaves the review budget unchanged.

Keep the default `execute` for everyday work. Try `pnpm cn-frontier assist --strategy focus --input docs/examples/returns.json` after building to preview a program contract. On ten new synthetic tasks, Qwen4 Max improved from 5 to 8 passes and GLM-5.4 from 6 to 9. Both cost more in total. DeepSeek V4.1 Flash passed 8 with each workflow, at an estimated ¥0.485 and ¥0.245 respectively. On a separate set of 18 tasks, Flash fell from 17 to 13. The earlier workflow used one generation for code and execution-first assistance elsewhere. These are single runs and different verification budgets.

Use `reuse` for an approved program and fresh input rows. It verifies a pinned digest, reruns public examples and processes the new table in a local sandbox. The offline test covers 12 batches with 6,000 rows and zero model calls. Run `pnpm check:limits` to verify the evidence and fixtures.

With Qwen as author and Flash as reviewer, the first run passed 10/10. Repeating the four hardest items yielded only 2/4. Preview this setup with `pnpm cn-frontier assist --input docs/examples/returns.json --config docs/examples/qwen-flash.json --strategy focus --require-cross-family`. Live mode checks availability before sending requests.

## Everyday work in Chinese · 0.2.0

[48-task dashboard](docs/daily/main.html) · [12 fresh tasks](docs/daily/held.html) · [Methods and costs](docs/DAILY.md)

Use `pnpm cn-frontier assist --brief docs/examples/brief.txt` for a local preview after building. For an explicit contract, use `--input docs/examples/stock.json`. Live requests require a configured rate card, `--mode live`, `--max-budget` and `--max-calls`. The execution-first strategy runs short computations in an isolated QuickJS WASM process. A fresh model session independently solves the task. In quality mode, disagreement triggers a third call. Run `pnpm check:daily` to verify both reports offline.

| System | 48 tasks, direct → assisted | 12 fresh tasks, direct → assisted |
| --- | ---: | ---: |
| DeepSeek V4.1 Flash | 47 → 48 | 12 → 12 |
| GLM-5.4 | 41 → 48 | 10 → 10 |
| Qwen4 Max, native thinking disabled | 14 → 46 | 1 → 12 |
| Codex client, batched | 48 | 12 |
| Antigravity client, batched | 48 | 12 |

The Qwen main result retains 34 submissions and reruns 14 missing responses after account recovery. The only Flash difference concerns an ambiguous licensing condition. All enhanced runs used same-family sessions. Client controls used batches with different tool and call budgets. These exact-field exercises give limited evidence about open-ended writing, software projects and overall model ability.

## Earlier 15-task engineering study

**DeepSeek V4.1 Flash** uses the official ID `deepseek-flash` (1214 snapshot). On two additional 15-task runs, Flash passed 15/15 alone and 15/15 with a fresh same-family reviewer. Direct calls cost about CNY 0.041 per run. [Flash chart](docs/live/flash1/pareto.svg) · [Repeat](docs/live/flash2/report.html). The chart below covers the earlier four-provider run.

<!-- cn-frontier:start -->
LIVE · 2026-12-19T20:15:53.363Z · SHA-256 8eb7a2c963f6076551a6d8958ec2d56534e87be8cff3af969654486b7deb5269

![GapBench cost and pass rate](docs/live/round1/pareto.svg)
<!-- cn-frontier:end -->

| 15 tasks per series | [First run](docs/live/round1/report.html) | [Repeat](docs/live/round2/report.html) | [Tuning experiment](docs/live/round3/report.html) |
| --- | ---: | ---: | ---: |
| DeepSeek V4 Pro | 14 | 13 | 14 |
| Qwen4 Max | 15 | 15 | 14 |
| GLM-5.4 | 14 | 13 | 14 |
| Kimi K3.1 Pro | 15 | 15 | 14 |
| Cross-family review kit | 15 | 15 | **3** |
| V4.1 Flash, separate batch | [15](docs/live/flash1/report.html) | [15](docs/live/flash2/report.html) | — |
| Flash, same-family review | 15 | 15 | — |

Qwen, Kimi and the kit tied on both comparable runs. First-run estimates for all 15 tasks were CNY 0.099 for Qwen and CNY 0.510–0.546 for the kit. A separate experiment changed output limits, reviewer instructions and JSON options together. Twelve reviews failed schema validation after retry. We reverted the experiment and retained the results. Unknown cache discounts are bounded. Only fully priced series enter the frontier.

Run `pnpm check:live` after building to verify all five archives offline. [Study details](docs/LIVE_RUN.md) include estimates and limitations. [Fixture output](docs/demo/pareto.svg) carries the **DEMO / FIXTURE — NOT LIVE BENCHMARK** watermark.

## 30-second setup

Use Node 22+, Git and pnpm. From a source checkout run `pnpm install --frozen-lockfile` and `pnpm build`. Set process environment variables listed in [.env.example](.env.example). Pick one path.

| One model | One aggregator key | Multiple direct providers |
| --- | --- | --- |
| `pnpm cn-frontier init --single --model deepseek-flash` or use `pnpm cn-frontier init --single` with `--local --model qwen3:8b` | Set the aggregator URL and key, then `pnpm cn-frontier init --aggregator --probe` | `pnpm cn-frontier init --multi` uses available credentials |
| Tier 1 runs independent fresh review with `same_family_degraded` | Two families unlock `cross_family`. Three or more unlock Tier 3 | Missing credentials never require buying another key |

Family identity is independent of the endpoint, alias size and key. Discovery calls the model directory. Inspect deployment names when discovery is disabled. Run `pnpm cn-frontier doctor` and `pnpm cn-frontier bench run --mode fixture`. Open `.cn-frontier/fixture/report.html` locally. No model API is called in fixture mode.

## Use your existing host

| Host | Entry |
| --- | --- |
| dsh | [Official desktop bundle, per-session gates and four-level delivery badge](packages/adapters/dsh-desktop/docs/DETAIL.md); [isolated host smoke and checks](docs/DSH_E2E_CHECKLIST.md) |
| WorkBuddy | official local plugin: `node scripts/install-workbuddy-plugin.mjs --workspace <project>` ([guide](docs/WORKBUDDY.md)); legacy connector/Rules/models drafts remain |
| OpenCode, Cline, Claude Code | `pnpm cn-frontier compile --target opencode --out .cn-frontier/open` or choose `cline` or `claude-code` |
| Generic, Cursor, Trae, Qoder | `pnpm cn-frontier compile --target generic` |
| MCP stdio | `node dist/packages/adapters/src/cli.js mcp` exposes eleven tools and five prompts |
| Trusted Git / CI | `cn-frontier review --mode live --base HEAD --requirement "Preserve invoice totals"` |

Run `pnpm cn-frontier update --dry-run` to inspect the offline release. Drop the flag to activate a supported profile pack. Use `rollback` to restore the previous version. Unknown host majors produce drafts only.

For the DSH desktop bundle, run `pnpm build`, then `dsh plugin --profile desktop add ./packages/adapters/dsh-desktop --offline --ignore-scripts`. It binds **9 tools** per session workspace (including `frontier_review_answer`, `frontier_evidence_check`, `frontier_delivery_stamp` and `frontier_mode`; stdio MCP adds the offline calculator and work-item preparer for 11 total). `pnpm cn-frontier doctor --target dsh` separates installed bundle, configured keys and connectivity; only `--probe` makes one minimal live chat completion and may incur a small charge. Each completed turn is labelled 裸答 / 单族自查 / 跨族盲审 / 带证据哈希 from its bound evidence receipt; a fixture never counts as cross-family review. A one-click **模式：复核 / 模式：只裸答** toggle in the `conversation.input.left` slot (`POST /cn-frontier/mode?session=…&mode=bare|guarded`) switches the active session workspace between guarded and bare mode, disables itself when locked by `CN_FRONTIER_MODE`, reports failures without faking success, and refreshes the turn badge immediately (verified live on Windows DSH Desktop: guarded `25s / ≈¥0.0613 / 跨族盲审` vs bare `12s / ≈¥0.0504 / 裸答 · 未复核`).

For WorkBuddy, run `pnpm build`, then `node scripts/install-workbuddy-plugin.mjs --workspace <project>` in a project that already has `.cn-frontier.json`. Open WorkBuddy's plugin market, install/enable the local `cn-frontier` plugin and start a new conversation. The plugin bundles a skill, eleven MCP tools and a single-project binding; `cn-frontier workbuddy-bind --dir <project> [--review-mode fixture|live]` rebinds the connector and `cn-frontier doctor --target workbuddy [--probe]` reports registration, binding, configured keys and optional connectivity separately. WorkBuddy local plugins do not support hooks or chat-badge slots, so delivery labels are written by the skill from `frontier_delivery_stamp` rather than injected into every reply. The official validator, isolated-directory install and stdio round trip are tested; the desktop marketplace install and a real conversation remain pending.

Bare-answer mode saves quota via the DSH desktop toggle button, `cn-frontier mode bare` (restore with `mode guarded`, inspect with `mode status`), or the `frontier_mode` tool. The setting is stored in `.cn-frontier/mode.json` and is shared by DSH and WorkBuddy for that project. If the workspace root is not writable (for example a DSH desktop session opened in `C:\Users`, where creating `.cn-frontier` fails with `EPERM`), it automatically falls back to a per-user `~/.cn-frontier/workspaces/<key>/mode.json` keyed by the canonical workspace path; `CN_FRONTIER_STATE_DIR` can relocate that root, and reads prefer the project-local mode file. In bare mode the DSH badge shows 裸答 / 未复核 and the turn hook runs no checks; reviews, evidence checks and billable live actions are refused, with no model calls, tests or receipts. The offline calculator remains available. `CN_FRONTIER_MODE=bare` overrides one process tree. Bare mode removes verification overhead, not the need to check the answer yourself.

Paid calls require explicit live execution or budgeted probes. Review executes trusted repository tests and can transmit a redacted diff. Use a trusted loopback deployment without cloud forwarding for confidential work. The dsh smoke uses a real host with synthetic model responses. Run `pnpm check:desktop` to audit saved desktop results offline. See [compatibility](docs/COMPATIBILITY.md) for remaining host and UI checks.

After checking model aliases, CNY price cards and authorization, set your own limits with `pnpm cn-frontier bench run --mode live --max-budget 5 --max-calls 120 --max-output 4096 --budget-file .cn-frontier/spend.json`. The ledger covers retries and reviews across runs. Use `pnpm cn-frontier report --mode live --out docs/latest --readme README.en.md` to refresh the chart. Pin an independent Ed25519 public key for release verification.

[Contribute](CONTRIBUTING.md) · [Apache-2.0](LICENSE)
