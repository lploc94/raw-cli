# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

- A tool call whose streamed arguments are empty now runs with no arguments instead of failing as invalid JSON, on Anthropic, Chat Completions and Responses. Some proxies, such as new-api gateways, send `partial_json: ""` or `arguments: ""` for a tool without parameters, which made `list_skills`, `list_vars` and every other zero-argument tool fail with `invalid_arguments` until the model gave up. A cut-off turn still reports cut arguments, and malformed or non-object arguments are still errors. See [docs/providers.md](docs/providers.md).
- Image limits follow the providers' current documentation on their own APIs: Anthropic 10 MB per image, 600 images per request when the model's `context_window_tokens` is over 200k (else 100), 128 MB per request, and 3000 px instead of 2000 px once a request has more than 20 images; OpenAI 1500 images and 512 MB; Google 3600 images. Raw keeps some headroom below each. Fewer images are left out or force a compaction. A model with a `base_url` on another host (a proxy, Bedrock, a local server) keeps the previous, stricter limits. See [docs/providers.md](docs/providers.md).
- The OpenAI methods send images with `detail: "high"` instead of `auto`. On GPT-5.5 and later, including gpt-6-astra, `auto` means `original`: a large image keeps its full size and costs many more tokens, and one over 30,000 patches is rejected instead of shrunk. A session sending images sees this once as a changed prompt prefix.
- The dashboard composer now takes any file, not only PNG and JPEG images. **Upload file…**, drop or paste send a PNG or JPEG as an image; any other file is saved under the state directory (`uploads/<session>/`, removed with the chat) and the model gets that copy's path to read with its tools (a `resource_link` "Uploaded by the user"). When the browser gives where a dropped or pasted file came from (a `file://` or `http(s)://` link), the model is told that origin too, for images as `[Image source: …]` (also on Claude Code and Codex). A `file://` link dropped without the file (from an editor) becomes a workspace file reference, or its path in the message for a folder or a path outside the workspace. `POST /api/sessions/:id/attachments` accepts any type (16 MiB for non-images) and an optional `X-Raw-Source` header. See [docs/dashboard.md](docs/dashboard.md) and [docs/dashboard-api.md](docs/dashboard-api.md).
- When the agent's model is not set to read images (`vision` is off), the composer now says so in amber once the message or the chat has an image, and how to turn it on (`"vision": true` in Settings → Models). The images were already sent to such a model as text placeholders, which made a vision model like GPT look blind to pasted images.
- Old tool results are no longer cleared when the context reaches 60% of the input budget. That clearing rewrote messages in the middle of the conversation, so the provider's prompt cache was lost from the first cleared result on, and the compaction that followed lost it again. Below the compaction trigger the conversation is now only appended to; old tool results are cleared only by the compaction fallback, where the context is rewritten anyway. `compact.clear_tokens` is removed; a config that still sets it loads and the key is ignored. See [docs/context.md](docs/context.md).
- Tool definitions are sent to the model sorted by name instead of in `tools.use` order, so reordering `tools.use` or loading plugins in another order no longer changes the cached prompt prefix. An existing session sees this once as a tool change on its next run: its earlier history is replayed as text and its prompt cache is written again.
- Raw's generated prompt cache key (OpenAI `prompt_cache_key`) now changes only when what the model receives changes: the system prompt, tool definitions or selection, or the model, provider, method, endpoint or request settings. Editing a tool's code with the same schema, or changing the model's `context_window_tokens` or `max_output_tokens` or cache settings, keeps the key (an agent's `request.max_output_tokens` is a request setting and still changes it), so OpenAI keeps routing the session to its cached prefix.
- Chat Completions and Responses now send tool-call arguments back exactly as the model wrote them instead of re-serializing the parsed object, so a prefix cache that compares tokens (llama.cpp, for example) keeps matching after a tool call. See [docs/providers.md](docs/providers.md).
- Anthropic requests in the default cache mode also mark the end of the system prompt with `cache_control` (same TTL as the automatic marker), so tools and the system prompt stay cached after a compaction rewrites the conversation. Native compaction requests carry the same marker. See [docs/context.md](docs/context.md).
- After a compaction or a fallback clearing, Anthropic thinking kept from before it is no longer sent as if its prefix were unchanged. With `request.thinking` set to `adaptive` or `enabled`, the first request afterwards asks the API to drop the thinking that no longer matches (`drop_block`, beta `thinking-binding-controls-2026-08-01`) and Raw stops sending the blocks it dropped; otherwise Raw removes that thinking itself, keeping only an open tool call's. Either way the conversation is append-only again from the next request. See [docs/context.md](docs/context.md).
- Images past the provider's per-request allowance (image count or request size) no longer slide out of each request one by one, which rewrote the conversation and lost the prompt cache on every new image. With automatic compaction on, crossing the allowance compacts once and keeps only the last step's images; the others become `[Image removed at compaction: …]` notes. The per-request notes remain when compaction is off, fails, or the last step alone is over the allowance. See [docs/providers.md](docs/providers.md).
- A usage record now carries `prefixBreak: { message: N }` when its request did not extend the previous one without a compaction, clearing or other deliberate rewrite in between, naming the first message that changed. It is stored with the session for debugging cache misses and is not shown in the chat. See [docs/context.md](docs/context.md#diagnosing-cache-misses).
- The docs now say when to set `cache.retention` for chat with a person: `"1h"` on Anthropic and `"24h"` on older OpenAI models for pauses of 5 to 60 minutes, nothing on GPT-5.6 and later. The default is unchanged. See [docs/context.md](docs/context.md#cache-controls).

## [0.1.7] - 2026-11-10

- Agents can run Claude Code, Codex or Antigravity (`agy`) instead of Raw's own loop: declare the CLI as a model with method `claude-code-cli`, `codex-cli` or `antigravity-cli` (optional `model_id`, the CLI's own model name, empty for its default; optional `provider` and `executable`; no endpoint or credentials) and point the agent's `model` at it. The agent's `request.reasoning_effort` and `request.mode` go to the CLI, and `system_prompt_mode` chooses whether its prompt replaces (default) or extends the CLI's. Raw drives the CLIs through their public interfaces only (ACP adapters for Claude Code and Codex, installed from npm on first use; agy's stream-json print mode) and keeps the session, history, cancel, `--continue` and the dashboard. Raw tools such as `builtin/todo` and `ask_user` reach Claude Code and Codex through a loopback MCP server with a per-session token; agy gets no Raw tools. Tools the CLI already has, hooks, Raw's compaction, other request keys and loop-only settings are skipped with a warning; nothing blocks the agent. In the dashboard, Settings → Models adds a CLI connection, the agent page picks it like any model and edits its effort and mode, and the composer offers the CLI's own model, effort and mode for the next turn. See [docs/backends.md](docs/backends.md).
- A CLI model may set `context_window_tokens`, the window Claude Code (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`) and Codex (`model_context_window`) compact against, and an agent on Codex `compact.trigger_tokens` (`model_auto_compact_token_limit`). The chat shows that window instead of the model's largest one Claude Code reports, with Codex's trigger or Claude Code's estimated one (`≈`, 33000 below the window). The dashboard's context size now follows each report the CLI sends during a turn; it used to stay at the last turn's value until the turn ended. **Compact now** on an agent on Claude Code or Codex sends the CLI's own `/compact` instead of failing with "compaction is not supported by this backend"; pressed while the CLI works, it stops the turn, compacts keeping the task in the summary, and a CLI turn then tells the CLI to go on (`SessionOperations.compactNow`; the operations route answers `{ interrupting }` until the stopped turn ends). agy and a Claude Code trigger are skipped with a warning. See [docs/configuration.md](docs/configuration.md#cli-context-and-compaction).
- In the dashboard, the `/` menu of a chat whose agent runs on Claude Code or Codex lists that CLI's own commands (ACP `available_commands_update`) after Raw's commands and the agent's skills, marked with the CLI's name. Choosing one inserts `/name ` (a Codex skill `$name `) for you to complete and send; the CLI runs it. The CLI's `compact` replaces Raw's `/compact`; Raw's `/rename`, `/new` and `/details` stay Raw's. `GET /api/agents/:name/backend-options` returns `commands`, and the session snapshot `backendCommands`. See [docs/dashboard.md](docs/dashboard.md).
- A command Claude Code or Codex runs in the background now outlives the turn. Raw declares the ACP AIR async-tasks extension, keeps the session's adapter while a task runs, and records the turn that follows its completion as a turn of the session (`origin: "cli"` in the dashboard): Claude Code's own turn, or for Codex a turn Raw sends with the note `Background command "<name>" completed (exit code N). Read its output before you answer.` The dashboard's Commands tab lists these tasks with Stop, a one-shot `raw "task"` waits for them (Ctrl-C, SIGTERM or SIGHUP stops them, exit 130), and the REPL prints a CLI turn while it waits for input and says which tasks `/exit`, `/clear` or an exited adapter ended. A cancelled turn keeps the adapter when the CLI answers and still has tasks. A Claude Code Monitor that exits or expires, and a task the CLI stops outside a turn, are reported to the model like a finished command (the dashboard used to close the adapter at once, so Claude Code never answered them). When the agent changes or the adapter exits, the next turn says which tasks were stopped or lost; tasks a dashboard stop ends show as Lost in Commands. agy is not covered. See [docs/backends.md](docs/backends.md#background-work).
- Direct API provider adapters (`openai-chat-completions`, `openai-responses`, `anthropic-messages`, `google-generate-content`) now share unified retry, backoff, silence-timeout, observability, and reactive context-overflow recovery: Stainless SDK internal timeouts are disabled so `withProviderAbort` is the sole silence-timeout authority; retry classification honors `x-should-retry`, fails fast on terminal `429` billing/daily/monthly quota errors while retrying per-minute `429`s, traverses nested `cause` and `AggregateError` chains for socket/Undici codes, and separates stream activity (`touch`) from output commitment (`commit`) so pre-output SSE errors and `incomplete_stream` closes retry without duplicate usage reporting; backoff honors unclamped `retry-after`, `retry-after-ms`, Gemini `retryDelay`, and exhausted `429` `x-ratelimit-reset-*` / `anthropic-ratelimit-*-reset` headers up to `request_timeout_ms` (failing fast when longer); each retry emits a credential-safe `provider_retry` event and session `status` item; and HTTP `400`/`413` context-window overflow errors trigger reactive token calibration and compaction recovery before retrying once when the context shrinks. See [docs/providers.md](docs/providers.md).
- `raw config check [FILE|-]` loads every agent of the config as a run would, without running anything, and prints each agent's errors and warnings (exit 1 on any error); with FILE it checks a candidate in the active config's place. `--try-config FILE` runs a task, the REPL, `config list|check` or `vars` with a candidate in the active config's place, leaving the active file untouched. The bundled setup skills edit a candidate, check and try it, and only then replace the active config. `raw config list` shows CLI models as `<method>  CLI  <model_id|CLI default>`. See [docs/configuration.md](docs/configuration.md#check-a-config).
- `raw sessions prune [--older-than DAYS] [--missing-cwd] [--dry-run]` deletes inactive sessions across all workspaces at once and rewrites the database (`VACUUM`) so the freed space returns to disk; busy sessions, sessions that gain activity during the run, and directories with permission or I/O errors are kept and counted, and compaction is skipped with a notice when another Raw process holds a session. In the dashboard, the launch token is persisted in `localStorage` with `sessionStorage` as fallback. See [docs/cli.md](docs/cli.md).

## [0.1.6] - 2026-10-28

- `raw dashboard --remote` opens the dashboard on a phone: it starts a Cloudflare quick tunnel (`cloudflared` on `PATH`, no account or domain) and prints the public link and a QR code. Opt-in; if `cloudflared` is missing or fails, Raw warns and keeps the local dashboard. The dashboard accepts one registered `*.trycloudflare.com` address as Host/Origin, throttles wrong tokens (10 per 60 s per client, then 429), reports `remote` in `/api/bootstrap`, answers `/events` on `POST` as well as `GET` (a quick tunnel buffers `GET` streams; the bundled client uses `POST` when remote) and stops the tunnel before the server. `cloudflared` runs with an allowlisted environment (no API keys; list in docs/dashboard.md). Cloudflare terminates TLS and can see the traffic; the address changes every run. See [docs/dashboard.md](docs/dashboard.md#open-it-on-your-phone---remote).
- `raw dashboard` now defaults to port 21517 instead of 8787, which other development tools commonly use. When `--port` is not given and the default is busy, Raw uses a free port and prints `port 21517 is in use; using N` instead of failing; an explicit busy `--port` is still an error. Scripts that assume `127.0.0.1:8787` must read the printed link or pass `--port 8787`.
- Tool handlers (including package tools) receive `context.sessionId`, the persisted session the call runs in; it is absent when the runtime has no session store. A tool that ignores it behaves as before, so a package can keep per-session state.
- New shipped example `examples/packages/goal-kit/`: a portable goal package
  with a `goal` tool and panel, a `Stop` hook using `raw.stop-continue/1` to
  keep a run going while the goal is active, a `SessionStart` hook that pauses
  an interrupted goal, a `UserPromptSubmit` hook that pauses on a new message,
  a `goal` skill and a `coder` agent. Goal state, criteria, budget and commands
  stay in the package; Raw has no goal code.
- A `UserPromptSubmit` or `PreToolUse` hook that denied with an empty `reason`
  (`{"decision":"deny","reason":""}`) was treated as allowing the call. It now
  blocks, with the default reason `hook ID denied`.
- A `Stop` hook can now keep a run going: when the run ended with a final
  answer it may print `{"decision":"deny","reason":"..."}`, and Raw adds the
  reason as a `[Raw hook continuation]` message and asks the model again. It is
  the one generic piece a package needs to build goal-style "work until done"
  behaviour itself; Raw has no goal feature. A hook that fails never traps the
  run, `maxSteps` still bounds it, and `Stop` requests now carry `stop`
  (`hook_active`, `continuations`, `usage`). Packages can require the
  `raw.stop-continue/1` capability. See [hooks](docs/hooks.md) and the
  `examples/hooks/keep-going/` example.
- The dashboard has a **Files** tab beside Chat, Agents and Library: a read-only
  tree of the selected workspace (the same git-aware view the agent's `@`
  references use) in the second column, with a filter and per-folder counts,
  and a viewer that fills the main area for code (with line numbers), Markdown
  (Source and Preview, with Mermaid diagrams) and raster images. HTML and SVG
  files are shown as text, never rendered. It never writes, a path that leaves
  the workspace stays unreachable, and the open file lives in the address so a
  reload keeps the place. On narrow windows the tree is in the menu drawer.
- Files reads and browser caches now follow the selected workspace. Reload
  immediately refreshes both the listing and open text or image, Retry
  rereads failed files, and direct reads refuse `.git` / `node_modules`
  paths and symlink targets. Phone-width navigation keeps visible labels,
  and management page identity no longer includes URL query parameters.
- Files deep links remain readable when the tree has no listed files.
  Raw image reads accept only declared raster extensions and enforce the
  16 MiB limit during the read, including when another process grows the file.
- The dashboard's side panel has a second host-owned tab, **Approvals**: while
  a tool call waits for permission it lists the call's intended files with the
  lines each one would write (`apply_patch` shows every file of the patch,
  `edit_file` the replaced text, `write_file` the content it will write and
  says its previous content is not read), and answers it with Deny or Allow
  once. The chat's approval card gains one **Review** control that opens the
  tab; a pending call never opens the panel or takes a tab you chose, and the
  preview is built from the request rather than by reading files before the
  gate.
- Approvals review keeps the context-use badge visible in narrow side panels,
  matches editing tools by exact name, and preserves diff content that looks
  like a file header. The README overview image uses the existing neutral
  capture rather than a contributor's local filesystem path.

## [0.1.5] - 2026-10-13

- Raw runs natively on Windows 10/11 without WSL. The `bash` tool finds Git
  for Windows' Bash (`RAW_BASH_PATH` still wins) and never picks WSL's
  launcher; commands, hooks, variable providers and MCP servers start with
  Windows command lookup, and a job object stops a command's whole process
  tree. Managed background processes work on Windows.
- New opt-in `powershell` tool (`builtin/powershell`) with `bash`'s
  arguments and Bash-like exit codes; `process` starts take
  `"shell": "powershell"`. On Windows without Git Bash, `raw config init`
  selects it in place of `bash`.
- Terminal output uses ASCII decorations in consoles that cannot draw
  Unicode, closing the terminal or Ctrl+Break shuts Raw down like SIGTERM,
  and the dashboard explains a port Windows reserves.

## [0.1.4] - 2026-10-12

- Built-in tools take the single-call shapes models are trained on:
  `read_file` and `write_file` work on one file, `edit_file` replaces exact
  text, `bash` runs one command, `process` takes flat arguments, `ask_user`
  asks one question, and `apply_patch` is available as an opt-in tool. Common
  argument variants are normalized, and every tool has a readable display.
- Tool output has a 64 KiB budget that keeps the end of long output and saves
  the full copy to a file. LLM requests retry transient failures, a request
  timeout bounds stream silence, and answers cut at the output limit
  continue.
- Compaction runs automatically by default, keeps the user's messages and
  the last steps verbatim, clears old tool results to saved copies first,
  compacts repeatedly with a thrash guard and degrades instead of failing the
  turn. Provider-native compaction is available as an opt-in.
- MCP servers take a per-server `timeout_ms`, and progress notifications keep
  long calls alive. Approvals wait for people, hooks keep their timeout, and
  sessions last 30 days.
- The dashboard chat is redesigned: a single header row, message bubbles,
  readable tables and code blocks, a work summary line with tool cards, an
  approval card, and a composer card with a context ring. A side panel shows
  Overview, Todo, Files changed and Commands, with bundled Inter and
  JetBrains Mono fonts.
- Long chats stay fast: off-screen messages skip layout, earlier history
  loads as you scroll up, and a sent message shows at once.
- You can send while the agent works: the message is queued and delivered at
  the next step, or interrupts the current turn.
- Agents, Library and Settings navigation rows highlight on hover like the
  chat list. Library entries show icons and counts, and agents show a model
  subtitle and a default marker. Agents and Library rows open from anywhere
  on the row, and Library rows fit on one line.
- Fixes: `@` file search follows `.gitignore` across the whole workspace,
  images an API would reject become text notes, and a user message after tool
  results joins their turn for Anthropic and Google.

## [0.1.3] - 2026-10-10

- The dashboard has a new violet-black and white theme: near-black violet
  surfaces with a white primary button in dark mode, and a white canvas with
  a violet-black primary button in light mode. Primary, secondary and danger
  buttons each have their own colours, and the favicon matches the new
  palette.

## [0.1.2] - 2026-10-09

- A selected MCP server that cannot start, a selected tool the server no
  longer lists, or a selected tool with an unusable schema is skipped with a
  stderr warning instead of blocking the whole session.
- Skill bodies, the skill catalog and `list_vars`/`read_var` results are no
  longer limited by `max_output_bytes`: they arrive whole, bounded only by a
  1 MiB safety limit. A selected skill over 1 MiB is skipped with a warning
  instead of failing startup, and the dashboard no longer refuses to attach a
  skill larger than the agent's output cap.

## [0.1.1] - 2026-10-09

- The dashboard favicon is now the Raw "r." mark.
- `raw --version`, the ACP `agentInfo` and the MCP client identity read the
  version from `package.json` instead of a hardcoded string.
- Releases are published to npm from GitHub Actions with provenance.

## [0.1.0] - 2026-10-09

First public release.

- Terminal agent with one-shot tasks, a saved REPL and resumable sessions.
- Eleven editable built-in tools, skills, hooks and selected MCP tools per agent.
- Local browser dashboard for chat, approvals, context usage and setup.
- Agent Client Protocol over stdio and WebSocket for IDEs and parent agents.
- Portable `.rawpkg` packages for sharing agents, tools and skills.
- Runtime variables from config, environment, files or executable providers.

[Unreleased]: https://github.com/lploc94/raw-cli/compare/v0.1.7...HEAD
[0.1.7]: https://github.com/lploc94/raw-cli/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/lploc94/raw-cli/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/lploc94/raw-cli/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/lploc94/raw-cli/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/lploc94/raw-cli/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/lploc94/raw-cli/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/lploc94/raw-cli/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/lploc94/raw-cli/releases/tag/v0.1.0
