# Agent runs backend (Kata execution seam)

Dojo exposes Kata exclusively in **Hoshin SDLC mode** through the Changes module ([docs/changes.md](changes.md)) — there is no standalone ad-hoc `/agent-runs` UI route in the shell. Under the hood, every Hoshin skill run (`context`, `intent`, `spec`, `plan`, `build`, `review`, `Done`) and every workflow `kata-launch` / `kata-validate` step runs through Dojo's internal agent-runs execution backend (`/api/modules/agent-runs/*`), powered by `Kata.Workflows` 4.9.0's streaming runner (`IKataRunner`) and `kata` binary.

## How it fits together

```mermaid
flowchart LR
  changes["Changes screen (KataChangesScreen, @satish-krishna/kata-runner 4.9.0)"] -- "jig operations agentRuns.*" --> api["Dojo.Host /api/modules/agent-runs"]
  changes -- "SSE runs/{id}/events" --> api
  api --> table["AgentRunTable"]
  table --> runner["IKataRunner (Kata.Workflows 4.9.0)"]
  runner -- "kata run, stdin control lines" --> kata["kata binary"]
  table -- "agent-runs.run.updated (navigates to /changes)" --> relay["EventRelayHub /api/events"]
```

- **Host (`host/Dojo.Host/AgentRuns/`):** `AgentRunTable` starts each run through `IKataRunner`, keeps every event line in memory so a screen opened late replays the whole run, and publishes `agent-runs.run.updated` to the shell relay (with a waiting notification pointing to `/changes` when a run pauses on `ask_user` or `approve_tool`). `AgentRunEndpoints` maps `/api/modules/agent-runs/*`: list, get, validate, preview (`IKataPreviewer`), start, SSE event stream, answer, decide, say, cancel, and `kata catalog`.
- **Workflow steps:** `kata-launch` and `kata-validate` are registered with `.AddStep` inside `AddShokuninWeb` (`ShokuninHostSetup.cs`), so gated workflows can run Kata too.
- **Shared shell adapter (`shell/src/app/shared/kata/`):** `AgentRunsOperations` is the jig facade over the nine `agentRuns.*` operations; `DojoKataRunnerBackend` implements `@satish-krishna/kata-runner`'s `KataRunnerBackend` port and reads a run's live events over Server-Sent Events (skipping replayed lines on reconnect).
- **Styles:** `@satish-krishna/kata-runner` is themed through its `--kr-color-*` and `--kr-radius-*` properties in `shell/styles/kata-runner-theme.css`, loaded lazily in the `kata-runner.css` bundle whenever the Changes module mounts.
- **Desktop:** The Tauri wrapper forwards the `agent_runs_*` commands to the sidecar host and installs `kata` beside `dojo-host` as a second `externalBin`.

## Configuration

- `Kata.Workflows` 4.9.0 ships the `kata` binary for `linux-x64`, `linux-arm64`, `osx-x64`, `osx-arm64`, and `win-x64`, used automatically when `Kata:BinaryPath` is empty. Set `Kata:BinaryPath` to use another build, and `Kata:Workdir` for an optional base folder. A real run also needs an authenticated `claude` on the host's `PATH`.
- A run's temporary spec file (`<workdir>/.kata-run-spec.<id>.json`) is removed when the run ends.
- Who may steer: a signed-in person when sign-in is configured; without sign-in, only the desktop window carrying its per-launch secret (or local dev identity). An agent identity is refused because answers and tool approvals are a person's decisions.

## Tests

- `host/Dojo.Host.Tests/AgentRunsTests.cs` drives `fixtures/fake-kata.sh`: `ask_user` answer and late replay, `approve_tool` decision, say and cancel, validation, catalog and preview, preview with the bundled `kata`, spec cleanup, sign-in/agent refusals, and startup error handling.
- `shell/src/app/shared/kata/dojo-kata-runner-backend.spec.ts` covers the SSE stream, replay skip, stream end, refresh notifications, preview, and error conversion.

## Not here on purpose

Ad-hoc non-SDLC run screens and run history across host restarts: coding-agent runs in the UI go through Hoshin SDLC in `/changes`, and live run transcripts stay in memory for the lifetime of the host process.
