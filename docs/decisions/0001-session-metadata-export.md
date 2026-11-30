# 0001. 会话元数据导出（JSON）

- 状态：Accepted
- 日期：2026-11-30
- 相关：AGENTS 4.10.2 会话导出

## 背景

现有会话导出为 Markdown / HTML / PDF，面向人读、默认脱敏、长工具输出截断，无法用于**交给 AI 分析会话内容**或作为机器可读的会话数据沉淀。需要一个单会话、结构化、机器可读、可携带完整会话数据的导出形式。

## 决策

新增第四种导出格式 `json`（“元数据导出”）：

- **文件**：单个 `.json`，结构为 `{ kind: 'nexus.session-export', formatVersion, exportedAt, session, usage, events }`。
  - `session`：标题、模式、审批策略、提供商、模型、时间。
  - `usage`：输入/输出 token 与费用合计。
  - `events`：完整事件流，每项 `{ seq, type, version, ts, runId?, parentToolCallId?, payload }`。
- **剔除流式增量**：不导出 `message.delta` / `message.reasoning.delta`（最终内容已由 `message.completed` 承载），保证体量可控、便于 AI 阅读。
- **不脱敏**：保持原始内容；导出前由 UI 明确风险确认（与 Markdown/HTML/PDF 的默认脱敏区分）。
- **入口**：会话导出菜单新增“元数据 (JSON)”；沿用系统保存对话框与文件服务。

## 备选方案

- **SQLite `.db`**：保真度更高、格式紧凑，但 AI 无法直接读取（无 SQLite 工具，需 `run_command`），与“AI 可分析”目标冲突，未采用。
- **在 Markdown/HTML 内嵌机器可读块**：破坏纯文本导出的可读语义，未采用。

## 影响

- 正向：AI 可直接 `read_file` 分析导出的 JSON；结构化、可 diff、可版本升级；可携带完整会话数据用于分析或外部处理。
- 负向：不脱敏文件可能含密钥或敏感路径（UI 已提示）。
- 影响范围：`packages/shared`（契约与事件 schema）、main（export-service、session 导出分支）、renderer（导出菜单）。

## 迁移与回滚

- `session.exported.format` 枚举扩展 `json`，无破坏性变更。
- `formatVersion` 单调递增，未来 schema 变更需提供 upcaster；当前 `SESSION_METADATA_EXPORT_VERSION = 1`。
- 回滚：移除 `json` 导出入口即可，不影响既有导出格式。
