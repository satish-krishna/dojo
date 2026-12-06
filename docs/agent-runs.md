# Agent runs

The agent runs module (`/agent-runs`) starts one headless coding-agent run, shows it live, and lets a named person answer the agent's questions and approve its tool calls while it works. The screen is Kata's own run screen, shipped by Kata as the npm package `@satish-krishna/kata-runner` and hosted here as a built-in module (not a federated remote). The host drives the `kata` binary through `Kata.Workflows`' streaming runner (`IKataRunner`), so every Kata MCP tool works here: `ask_user` pauses the run on a question, and `approve_tool` pauses it on a permission check.

## What the screen shows

- **The run list**: every run since the host started, newest first, with its state (Running, Awaiting, Completed, Failed, Cancelled). `/agent-runs/<run id>` opens one run.
- **Compose**: New run opens the run-spec form (task, context, workdir, identity, kit, permissions, leash). Run asks the engine to validate the spec first (`kata validate`) and shows its objections instead of starting.
- **Run preview**: a valid spec opens the preview before anything starts (`kata preview`, the Workbench's own preview): the settings the run gets and where each comes from, the environment variables it sees, and every item it is given (standing instructions, skills, plugins, hooks, tool servers). The person can switch items off; Start run starts it with those choices, Cancel starts nothing.
- **Observe**: the run's events as they arrive (assistant text, tool calls and results, turns, logs), the answer card for an `ask_user` question, the Allow and Deny card for an `approve_tool` check, a message box to steer the agent between turns, Cancel, and the outcome (exit code, turns, cost, duration) once it ends.

![Composing a run-spec in the agent runs module](assets/agent-runs-compose-dojo-dark.png)

![The run preview before a start](assets/agent-runs-preview-dojo-dark.png)

![A run paused on an ask_user question](assets/agent-runs-ask-dojo-dark.png)

![A run paused on an approve_tool permission check](assets/agent-runs-permission-dojo-dark.png)

![A finished run with its outcome](assets/agent-runs-done-dojo-dark.png)

![The same screen under the light support sample brand](assets/agent-runs-ask-support-light.png)

## How it fits together

```mermaid
flowchart LR
  screen["Run screen (@satish-krishna/kata-runner)"] -- "jig operations agentRuns.*" --> api["Dojo.Host /api/modules/agent-runs"]
  screen -- "SSE runs/{id}/events" --> api
  api --> table["AgentRunTable"]
  table --> runner["IKataRunner (Kata.Workflows)"]
  runner -- "kata run, stdin control lines" --> kata["kata binary"]
  table -- "agent-runs.run.updated" --> relay["EventRelayHub /api/events"]
```

- **Host** (`host/Dojo.Host/AgentRuns/`): `AgentRunTable` starts each run through `IKataRunner`, keeps every event line so a screen opened late replays the whole run, and publishes `agent-runs.run.updated` to the shell relay, with a waiting notification when a run pauses on a person. `AgentRunEndpoints` maps the API: list, get, validate, preview (`IKataPreviewer`), start, the event stream, answer, decide, say, cancel and the catalog (`kata catalog` in a workdir).
- **Workflow steps**: `kata-launch` and `kata-validate` are registered with `.AddStep` inside `AddShokuninWeb` (`ShokuninHostSetup.cs`), so gated workflows can run Kata too.
- **Shell** (`shell/src/app/modules/agent-runs/`): `AgentRunsOperations` is the jig facade over the nine `agentRuns.*` operations; `DojoKataRunnerBackend` implements the package's `KataRunnerBackend` port (turning the transport's error objects into `Error`s the screen can show) and reads a run's events over Server-Sent Events (it skips events the host replays after a reconnect); `agent-runs-module.ts` provides the package with that backend and a host that routes the selected run through `DOJO_NAV` and sends notices to `DOJO_EVENT_BUS`.
- **Styles**: the package is themed through its `--kr-color-*` and `--kr-radius-*` properties. `shell/styles/kata-runner-theme.css` sets every one of them from the shell's brand tokens (so each deployment's brand, light and dark, reaches the screen) and gives the screen its frame height. It loads lazily in the `kata-runner.css` bundle after the package's own `styles.css`.
- **Desktop**: the Tauri wrapper forwards the `agent_runs_*` commands to the sidecar host; the screen reads the event stream from the sidecar directly. The `kata` binary ships with the sidecar: `Dojo.Host.csproj` keeps it out of the single-file publish, `prepare-sidecar.mjs` stages it as `binaries/kata-<triple>`, and Tauri installs it beside `dojo-host` as a second `externalBin` (the portable folder carries it the same way).

## Configuration

- `Kata.Workflows` (4.4.0 and later) ships the `kata` binary for linux-x64, linux-arm64, osx-x64, osx-arm64 and win-x64, and the host uses it when `Kata:BinaryPath` is empty. Set `Kata:BinaryPath` to use another build, and `Kata:Workdir` for an optional base folder for runs. A real run also needs an authenticated `claude` on the host's `PATH`.
- A run's spec file (`<workdir>/.kata-run-spec.<id>.json`) is removed when the run ends.
- Who may steer: a signed-in person when sign-in is configured; without sign-in, only a caller on the host's own machine. An agent identity is refused, because the answers and approvals are a person's.

## Tests

- `host/Dojo.Host.Tests/AgentRunsTests.cs` drives a fake `kata` (`fixtures/fake-kata.sh`): an `ask_user` answer and a late replay, an `approve_tool` decision, say and cancel, validation, the catalog and the preview, the preview with the bundled `kata` (no `Kata:BinaryPath`), no spec file left after a run, the sign-in and agent refusals, and a binary that cannot start.
- `shell/src/app/modules/agent-runs/dojo-kata-runner-backend.spec.ts` covers the event stream, the replay skip, the end of a stream, the list refreshes, the preview call and the error shape.

## Not here on purpose

Saved katas and run history across host restarts: runs live as long as the host process.
