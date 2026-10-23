# 工程技能配置审阅记录（已确认并应用）

本文件保存本轮配置的审阅内容，不是代理执行指令。用户已确认采用草案并创建 AGENTS.md；以下内容已分别写入 AGENTS.md 和 docs/agents/，后续以这些实际配置文件为准。

- 问题记录：先用本地 Markdown，避免依赖当前返回 404 的 GitHub 仓库。
- 分类标签：用户已选择保留默认的五个标签。
- 领域文档：本项目为单一应用，使用根目录 GLOSSARY.md 和 docs/adr/；按需要再创建领域内容。
- 入口文件：用户选择 AGENTS.md，已创建；未创建 CLAUDE.md。

## 拟加入入口文件的内容

```markdown
## Agent skills

### Issue tracker

Issues and specs live as local Markdown under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the default five triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Use a single-context layout with root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
```

## docs/agents/issue-tracker.md

```markdown
# Issue tracker: Local Markdown

Issues and specs for this repo live as Markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`.
- The spec is `.scratch/<feature-slug>/spec.md`.
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file.
- Triage state is recorded as a `Status:` line near the top of each issue file; see `triage-labels.md` for the role strings.
- Comments and conversation history append to the bottom under `## Comments`.

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/`, creating the directory if needed.

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or issue number directly.

## Wayfinding operations

Used by `/wayfinder`. The map has one child file per ticket.

- Map: `.scratch/<effort>/map.md`, with Notes, Decisions-so-far and Fog sections.
- Child ticket: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records `research`, `prototype`, `grilling` or `task`; a `Status:` line records `claimed` or `resolved` during execution.
- Blocking: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every listed ticket is resolved.
- Frontier: scan for open, unblocked, unclaimed tickets; the first by number wins.
- Claim: set `Status: claimed` and save before work.
- Resolve: append an `## Answer`, set `Status: resolved`, then append a summary and ticket link to the map's Decisions-so-far section.
```

## docs/agents/triage-labels.md

```markdown
# Triage Labels

The five canonical triage roles use the same strings in this repo's local tracker.

| Canonical role | Label in our tracker | Meaning |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | Maintainer needs to evaluate this issue |
| `needs-info` | `needs-info` | Waiting for more information |
| `ready-for-agent` | `ready-for-agent` | Fully specified, ready for an agent |
| `ready-for-human` | `ready-for-human` | Requires human implementation |
| `wontfix` | `wontfix` | Will not be actioned |

When a skill mentions a role, use its corresponding string in the issue's `Status:` line. Edit the tracker column if the vocabulary changes later.
```

## docs/agents/domain.md

```markdown
# Domain Docs

## Before exploring, read these

- Root `GLOSSARY.md`.
- Relevant decisions in `docs/adr/`.
- If a root `GLOSSARY-MAP.md` is introduced later, follow its links to the relevant context glossaries and ADRs.

If these files do not exist, proceed silently. Do not flag their absence or suggest creating them upfront. The `/domain-modeling` skill creates them when terms or decisions are resolved.

## File structure

This is a single-context repo. Domain terms belong in root `GLOSSARY.md`; architecture decisions belong in `docs/adr/NNNN-<decision>.md`.

## Use the glossary's vocabulary

Use glossary terms in issue titles, refactor proposals, hypotheses and tests. Avoid synonyms the glossary explicitly excludes. Reconsider invented terms; note real vocabulary gaps for `/domain-modeling`.

## Flag ADR conflicts

Explicitly identify a conflicting ADR and explain why it may need reopening. Do not silently override an existing decision.
```

## 本轮面板修复与验证

1. 自检脚本只读打开数据库，不再把运行中的任务改成结果待确认；回归覆盖两个脚本及缺失数据库/密钥。
2. 批量提示词优化按“全部固定产品图 + 当前一张批量图”计数，支持超过 20 张固定参考图，并区分产品图与模特/场景图的用途。
3. 节点检测明确显示“目录正常”，单独展示最近真实任务及最近成功出图的模型、状态和时间；无历史时提示尚未验证。

完整自动化检查 60 项通过。重新生成页面后，24 项页面回归再次通过。测试使用模拟上游，不提交付费生图任务。

文字服务的 11128 / conversation id missing 属于另一项上游故障，目前未修复；需取得该服务的项目位置或服务器信息后继续定位。
