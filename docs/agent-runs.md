# Agent runs

The agent runs module (`/agent-runs`) starts one headless coding-agent run, shows it live, and lets a named person answer the agent's questions and approve its tool calls while it works. The screen is Kata's own run screen, shipped by Kata as the npm package `@satish-krishna/kata-runner` and hosted here as a built-in module (not a federated remote). The host drives the `kata` binary through `Kata.Workflows`' streaming runner (`IKataRunner`), so every Kata MCP tool works here: `ask_user` pauses the run on a question, and `approve_tool` pauses it on a permission check.

## What the screen shows

- **The run list**: every run since the host started, newest first, with its state (Running, Awaiting, Completed, Failed, Cancelled). `/agent-runs/<run id>` opens one run.
- **Compose**: New run opens the run-spec form (task, context, workdir, identity, kit, permissions, leash). Run asks the engine to validate the spec first (`kata validate`) and shows its objections instead of starting.
- **Observe**: the run's events as they arrive (assistant text, tool calls and results, turns, logs), the answer card for an `ask_user` question, the Allow and Deny card for an `approve_tool` check, a message box to steer the agent between turns, Cancel, and the outcome (exit code, turns, cost, duration) once it ends.

![Composing a run-spec in the agent runs module](assets/agent-runs-compose-dojo-dark.png)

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

- **Host** (`host/Dojo.Host/AgentRuns/`): `AgentRunTable` starts each run through `IKataRunner`, keeps every event line so a screen opened late replays the whole run, and publishes `agent-runs.run.updated` to the shell relay, with a waiting notification when a run pauses on a person. `AgentRunEndpoints` maps the API: list, get, validate, start, the event stream, answer, decide, say, cancel and the catalog (`kata catalog` in a workdir).
- **Workflow steps**: `kata-launch` and `kata-validate` are registered with `.AddStep` inside `AddShokuninWeb` (`ShokuninHostSetup.cs`), so gated workflows can run Kata too.
- **Shell** (`shell/src/app/modules/agent-runs/`): `AgentRunsOperations` is the jig facade over the eight `agentRuns.*` operations; `DojoKataRunnerBackend` implements the package's `KataRunnerBackend` port and reads a run's events over Server-Sent Events (it skips events the host replays after a reconnect); `agent-runs-module.ts` provides the package with that backend and a host that routes the selected run through `DOJO_NAV` and sends notices to `DOJO_EVENT_BUS`.
- **Styles**: the package is themed through its `--kr-color-*` and `--kr-radius-*` properties. `shell/styles/kata-runner-theme.css` sets every one of them from the shell's brand tokens (so each deployment's brand, light and dark, reaches the screen) and gives the screen its frame height. It loads lazily in the `kata-runner.css` bundle after the package's own `styles.css`.
- **Desktop**: the Tauri wrapper forwards the `agent_runs_*` commands to the sidecar host; the screen reads the event stream from the sidecar directly.

## Configuration

- `Kata:BinaryPath` names the `kata` binary (default: `kata` on `PATH`), and `Kata:Workdir` an optional base folder for runs. A real run also needs an authenticated `claude` on the host's `PATH`.
- Who may steer: a signed-in person when sign-in is configured; without sign-in, only a caller on the host's own machine. An agent identity is refused, because the answers and approvals are a person's.

## Tests

- `host/Dojo.Host.Tests/AgentRunsTests.cs` drives a fake `kata` (`fixtures/fake-kata.sh`): an `ask_user` answer and a late replay, an `approve_tool` decision, say and cancel, validation and the catalog, the sign-in and agent refusals, and a missing binary.
- `shell/src/app/modules/agent-runs/dojo-kata-runner-backend.spec.ts` covers the event stream, the replay skip, the end of a stream and the list refreshes.

## Not yet here

Kata's history, saved katas and run preview need new `kata` CLI subcommands before the module can show them. The desktop sidecar does not ship a `kata` binary yet, so `Kata:BinaryPath` must point at one.
