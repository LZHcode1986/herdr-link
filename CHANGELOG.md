# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
## [Unreleased]

## [0.9.0] - 2026-11-29

### Added

- **Start receipts carry the started Agent's actual directory.** A successful `herdr_link_start` now returns Herdr's `cwd` (the pane/workspace directory the placement landed in) and, when Herdr can resolve it, `foreground_cwd` (the directory of the process controlling the pane PTY) next to the unchanged `status` / `agent` / `kind` fields. The facts come from the `agent start` response Link already receives, so there is no extra Herdr call, no new tool, no new gateway action, no new capability and no new error code. They are omitted when Herdr reports nothing: the requested `cwd` is never echoed back, and the receipt is a start-time snapshot rather than a durable placement attestation. Callers that verify placement compare these facts with their own trusted expectation before sending their first business message.
- Version manifests (`package.json`, `package-lock.json`, `herdr-plugin.toml`, `src/mcp.ts`), the MCP bundle and both OpenCode bundles are unified at `0.9.0`.

### Changed

- `PROTOCOL.md` §4.2 documents the receipt's required fields plus the optional directory facts and their placement/process semantics; `README.md` and `README.zh-CN.md` gain a start-receipt section describing which fact proves what.

## [0.8.0] - 2026-11-10

### Fixed

- **OpenCode V2 sessions can use Herdr Link again.** The V2 adapter gated every registration on the injected `HERDR_ENV` / `HERDR_BIN_PATH` / `HERDR_PANE_ID`, but an OpenCode server plugin runs in the shared background service (`opencode serve --service`) that serves every pane and carries none of those variables — so the gateway was never registered, inbound `herdr-link/1` deliveries arrived, and outbound replies had to fall back to `herdr agent prompt`. Registration no longer depends on the injected environment.
- **The gateway now appears in the model's tool list.** Plugin tools default to the Code Mode catalog only (`codemode !== false`), which the model can only reach once it already knows the tool name. The V2 gateway is registered with `options: { codemode: false }`, so it is listed directly.
- **Session attribution replaces process identity.** Each V2 call resolves its session to exactly one live pane: first through the agent session id that Herdr's OpenCode integration reports for the pane (child sessions walk `parentID` back to the reported root session), then through the unique session project directory. Zero or several matches fail closed (`SELF_UNNAMED`); an unusable Herdr CLI stays `NOT_IN_HERDR`. Nothing is cached, and one shared server can attribute different sessions to different panes.

### Fixed

- **`pi-package` keyword restored.** 0.7.0 removed it together with the old Pi communication extension, which also dropped herdr-link out of the Pi package gallery (`docs/packages.md` makes the keyword the gallery contract, and npm search reads only the latest version). The package still installs as a Pi package, so the keyword belongs back.

### Added

- `HerdrScope` (`{ pane?, binary? }`) on the shared Herdr core: `getSelfContext` / `ensureSelfName` / `getAgentContext` / `listPeers` / `listWorkspacePanes` / `sendMessage` / `closeAgentPane` / `startAgent` accept an explicit caller scope. Omitted scope keeps the injected-environment behavior for in-pane hosts (Pi / Claude Code / Codex / AGY / OpenCode V1), including its `NOT_IN_HERDR` classification.
- `listLiveAgentRecords()`: server-wide `agent list` read that exposes each live agent's `agent_session` reference without requiring caller identity.
- The self-name bootstrap guard is keyed per pane, so one shared host can bootstrap several panes concurrently without one flight blocking another.
- `HerdrScope.binary` falls back to `HERDR_BIN_PATH`, then `herdr` on `PATH` (measured: the CLI resolves its own socket without the injected environment).

### Changed

- `PROTOCOL.md` §6.1 now defines two environment-gate grades — in-pane (unchanged `HERDR_*` gate) and session-attributed (no environment gate; per-call pane attribution, fail closed when ambiguous); §6.3 records the per-pane bootstrap.
- Version manifests (`package.json`, `package-lock.json`, `herdr-plugin.toml`, `src/mcp.ts`), the MCP bundle and both OpenCode bundles are unified at `0.8.0`.

## [0.7.0] - 2026-11-04

### Changed

- **Pi moves to the shared MCP server.** Pi no longer loads the native communication extension; it connects to the same stdio MCP server as Claude Code, Codex, and AGY through Pi's built-in MCP support with `exposure: "codemode"`. `pi install npm:herdr-link` (or the existing package registration) still manages the package, and `pi update npm:herdr-link` upgrades it.
- Minimum supported Pi version is `0.99.2` (MCP `description` support); the verified baseline is Pi `1.5.0`.
- Pi no longer injects the old extension-only Communication Contract, and it injects no prompt text at all. Pi's presentation is deliberately lighter than the other hosts: while dormant the trigger condition comes from the `description` field in `mcp.json` plus the gateway description, and after activation the shared MCP tool descriptions are the only contract source. Claude Code, Codex, and AGY append a short Tier-0 hint at startup and OpenCode injects the per-session contract; Pi does neither. PROTOCOL §3 classifies this as the description-based grade.
- `PROTOCOL.md` §3 now defines two contract-presentation grades — **injected** (the full canonical text, e.g. OpenCode) and **description-based** (active tool descriptions + gateway presentation, the shared MCP hosts) — instead of requiring every adapter to surface the full canonical text; §6 item 3 follows the same split. No runtime behavior, tool text, or token cost changed.
- The remaining Pi extension is a minimal Bash wait guard (`src/pi-wait-guard.ts`). It blocks `herdr agent wait` and `herdr agent prompt ... --wait` in any Herdr-managed pane when the Link channel is dormant or active; it matches only executable command text (quoted strings, heredoc/here-string bodies, and comments are ignored so a commit message or doc line that merely mentions the command cannot end the turn), registers no tools, changes no active tool set, and injects no prompt text.
- `pi-package` keyword and the TypeBox dependency were removed; Pi SDK remains a peer/dev dependency.
- Version manifests (`package.json`, `package-lock.json`, `herdr-plugin.toml`, `src/mcp.ts`, MCP bundle, OpenCode bundles and manifest) unified at `0.7.0`.


## [0.6.0] - 2026-10-19

### Added

- **Isolated OpenCode V1/V2 runtime adapters**: `src/opencode.ts` builds to `dist/herdr-link.opencode.js` (V1; static `@opencode-ai/plugin` import) and `src/opencode-v2.ts` builds to `dist/herdr-link.opencode-v2.js` (V2; no runtime SDK import). Neither bundle references the other runtime's SDK; the shared Herdr core (`src/herdr.ts`, `src/protocol.ts`) is inlined into both.
- **`herdr-link-opencode-install`** (cross-platform Node CLI, `scripts/install-opencode.mjs`): explicit `--runtime v1|v2` selection, `--dry-run`, non-interactive `--yes`, configuration-directory detection via `opencode debug paths` / HOME / XDG / AppData, runtime marker + SHA-256 verification against the shipped build manifest, global and project-level duplicate and cross-runtime entry detection, backup and atomic replacement behind explicit confirmation, and runtime-specific export-shape verification of the deployed file. A failed post-deploy verification rolls back automatically — restoring the timestamped backup, or removing the file it just wrote when no previous file existed — and reports the outcome. Direct `opencode plugin add herdr-link` is not a supported installation path.
- Mandatory V1 SDK precheck from the final plugin directory: Node ESM `import.meta.resolve` plus a filesystem `package.json` version read (supported range `^1.18.13`). `createRequire(...).resolve()` is never used: the pure-ESM SDK package fails it under the `require` condition.
- Fixed build manifest `dist/herdr-link.opencode.manifest.json` (runtime, version, byte size and SHA-256 per bundle) and `npm run check:opencode-bundles`: manifest, runtime marker and hash verification, import-graph isolation, build reproducibility, and `--root` verification of an extracted npm tarball.
- V2 session-project resolution: `herdr_link` resolves the calling session's project directory through `ctx.session.get({ sessionID })`; configured starts fail closed unless that directory uniquely identifies exactly one live pane in the caller's workspace.

### Changed

- OpenCode installation is installer-driven; README and README.zh-CN document runtime selection, switching, rollback and the per-platform commands.
- CI and Release build and verify both OpenCode bundles and the MCP bundle; Release inspects the actual npm tarball (`--root`) before `npm publish`.
- CI and Release run the full verification matrix on Linux, Windows and macOS (Node 22/24); Release publishes only after that matrix passes.
- Builds and tests no longer depend on a POSIX shell: `build:mcp` goes through the esbuild API (the MCP bundle's `#!` banner is asserted by `check:mcp-bundle`), and the test fake for the spawned Herdr CLI is a Node preload hook instead of a `#!/bin/sh` script.
- Version manifests (`package.json`, `package-lock.json`, `herdr-plugin.toml`, `src/mcp.ts`, MCP bundle) unified at `0.6.0`.

## [0.5.1] - 2026-10-03

### Changed

- Agent-facing close guidance no longer instructs a message before closing: `herdr_link_close` performs only the close, the caller owns the lifecycle decision, and closing sends no message. `PROTOCOL.md` §4.5, the Pi/OpenCode/MCP close descriptions, and the README sequence diagram were updated; the canonical Communication Contract is unchanged.

## [0.5.0] - 2026-09-11

### Added

- **Link-managed placement** for `herdr_link_start`: the start tool no longer accepts a raw pane id. `new_tab` placement creates a focus-free tab and resolves its exactly-one root pane; `with=<live Agent Name>` placement splits the anchor pane and inherits its live cwd.
- `with` and `cwd` input fields on the start tool: `with` co-locates with a live agent (same-tab), `cwd` sets the launch working directory of a new tab only.
- Failed-start allocation rollback: a tab/sibling pane created by a start that later fails is closed best-effort (exact created tab/pane), preserving the primary error and never retrying.
- Pi active-session blocking-wait guard: raw `herdr agent wait` and `herdr agent prompt ... --wait` are blocked before execution while the Link channel is active (`herdr agent wait` also terminates the turn; prompt-with-wait is blocked without terminating so the model can switch to `herdr_link_send`).

### Changed

- `herdr_link_start` model schema: removed the raw `pane` field; added optional `with` / `cwd`. Receipts stay `{ status, agent, kind }` with no topology ids.
- `.agents/agent_config.json`: root schema-generation fields removed (`agents` only); every configured entry now requires an explicit `placement` (`new_tab` with optional presentation-only label, or `with` without label).
- Config finder semantics split: the adapter context directory locates the config file; a model-supplied `cwd` only affects new-tab launch and never changes where `.agents/agent_config.json` is looked up.
- Communication Contract, tool descriptions, and docs pruned to current behavior; historical release notes stay in the changelog.

### Fixed

- Adapter start semantics are now consistent across Pi / OpenCode / MCP with the same canonical input, placement, receipt, and rollback behavior.


## [0.4.1] - 2026-09-07

### Fixed

- Fixed MCP `serverInfo.version` to report the package version.
- Added a package/MCP version consistency regression guard.

## [0.4.0] - 2026-09-06

### Added

- **`herdr_link_start`**: a shared configured/explicit Agent start primitive for Pi, OpenCode, and MCP. Configured mode selects a complete entry from `.agents/agent_config.json`; explicit mode forwards complete `kind` and `args` without partial overrides or merge semantics.
- Configured entries support one or more launch variants with opt-in `round-robin` selection, a process-local cursor isolated by project and config key, and no retry/fallback after a failed start.
- Official `examples/agent_config.example.json` template and README guidance for project configuration and AI Agent decisions between configured and explicit start.

### Changed

- Project start configuration uses the standard JSON format and built-in `JSON.parse()`, providing a simple native configuration path for target projects.
- Published the official configuration template through the npm package allowlist and added template/schema, package, and MCP working-directory coverage.

## [0.3.1] - 2026-09-01

### Changed

- Clarify passive-wait guidance in the Communication Contract: use `herdr_link_peers` only for agent-address discovery or explicit recovery; do not use activity state to wait for or infer task completion, and continue after a peer reply arrives as a new inbound `herdr-link/1` message.

## [0.3.0] - 2026-08-26

### Changed

- Reply completion now uses ordinary `herdr_link_send(to, message)`; `reply_to` is no longer part of the active Envelope, wrapper, tool schemas, or adapters. Replies target the inbound envelope's `from`.
- The Communication Contract now defines requested-result, exact `done`, failure/blocker, and explicit no-reply completion behavior. `done` is an ordinary message, not an acknowledgement or task state.
- README scope and non-goal documentation now describe the lazy gateway, three core operations, and the absence of ACK/wait/poll/retry/pending semantics.
- Docs: Pi installation now recommends the published npm package (`pi install npm:herdr-link`); git source is kept as the from-source alternative.
- Docs: Claude Code wiring status in `docs/mcp-wiring.md` is updated to fully validated (lazy activation presentation and model-facing error path included).

## [0.2.1] - 2026-08-25

### Changed

- Releases are now published from GitHub Actions with signed npm provenance (Sigstore attestation binding each tarball to this repo, commit, and workflow); local publish path retired in favour of the `NPM_TOKEN` automation credential.

## [0.2.0] - 2026-08-25

### Added

- **Self identity bootstrap** (PROTOCOL.md §6.3): when the current pane occupant is recognized by Herdr but has no valid Agent Name, adapters run `ensureSelfName()` — once at adapter startup and as a fallback inside every communication path — to assign a generated `hl-<hex>` name via `agent rename`, confirmed by re-reading the authoritative live record. Existing valid names are never rewritten; collisions (`agent_name_taken`) regenerate within a bounded 3-attempt budget; the initial probe carries an equally small detection-readiness retry for freshly launched occupants; concurrent bootstraps coalesce into one rename sequence; nothing is persisted (Herdr remains the lifecycle authority).

### Changed

- PROTOCOL.md §6.2/§7/§8/§9: identity readiness now permits the scoped internal bootstrap; `SELF_UNNAMED` narrowed to "Link attempted but failed to establish a stable Agent Name"; `agent rename` moved from the blanket command forbidden list to a §6.3-only scoped exception (never model-facing); Non-goals exclude general Agent Name management while allowing the one-shot self bootstrap.

## [0.1.0] - 2026-08-25

First public release of Herdr Link: an on-demand cross-agent interoperability layer running inside Herdr sessions.

### Added

- **`herdr-link/1` protocol** (`PROTOCOL.md`, canonical spec): self-describing envelope format with reply correlation, two-tier capability surface (dormant `herdr_link` gateway + Tier 1 tools), compact Communication Contract injection, and a local error model (`NOT_IN_HERDR` / `SELF_UNNAMED` / `PEER_NOT_FOUND` / `SEND_FAILED` / `CLOSE_FAILED`).
- **Lazy capability activation**: runtimes present only a minimal gateway until an explicit Herdr intent or an inbound self-describing Link message activates peers/send/close for the current runtime session; activation state is in-memory only.
- **Pi adapter** (`src/pi.ts`): native extension using deferred Tier-1 tools via `setActiveTools`; contract injected on activation only.
- **OpenCode adapter** (`src/opencode.ts`): single-file plugin bundle presenting one `herdr_link` dispatcher tool (`peers`/`send`/`close` actions); per-session contract injection via system-prompt transform.
- **Shared stdio MCP server** (`src/mcp.ts`, zero-dependency JSON-RPC) for Claude Code, Codex, and AGY: empty `tools/list` outside Herdr, dormant/active gating with `notifications/tools/list_changed`, gateway action fallback for non-refreshing hosts.
- **Same-workspace guard**: live identity/workspace resolution via `agent get` on every call; cross-workspace discovery/send/close are out of scope by design.
- Wiring guides for all MCP hosts in `docs/mcp-wiring.md`; stdio probe script `scripts/mcp-probe.mjs`.
