# Changes

The changes module (`/changes/<systemId>`) takes a change to a repository from intent to pull request. It works on a **repository source** of the Knowledge Base ([docs/knowledge-base.md](knowledge-base.md)): the repository's hoshin documents under `intent/` (intent, spec, plan, build log and review of each change), the hoshin plugin's checks, and the runs of the hoshin skills (context, intent, spec, plan, build, review, and Done, which pushes the branch and opens the pull request). The screen is Kata's own change screen, `KataChangesScreen` from the npm package `@satish-krishna/kata-runner`, hosted here as a built-in module, the way the agent runs module hosts Kata's run screen ([docs/agent-runs.md](agent-runs.md)).

## How a person gets there

A repository source in the Knowledge Base shows a button named after this module (its brand label) next to **Pull latest**. It opens `/changes/<systemId>`; `?change=<system>/<change>` opens one change. With no source in the URL, the screen asks for one, and its open button leads back to the Knowledge Base.

## What the screen shows

The screen is laid out like a desktop agent app, and nothing shows twice:

- **The sidebar:** the runs that wait on a person, the **knowledge base** of each system (every file of each repository's context folder, with how far it is behind, and the system's `policies.md`, plus a **Build context** action when a repository has no `intent/` systems or context files yet), the changes at their stage, and the **agent manager** listing every run.
- **One change:** one tab row over the middle is the only place a document opens: the change's conversation (its runs, with the questions to answer and the tool calls to allow), then intent, spec, plan, build and review, marked done, current or ahead. The composer under it does what the change offers where it stands; accepting or rejecting an intent, spec or plan edits that document's `status` line, and every other action is a run of a hoshin skill that opens the run preview first. Repository-level runs (context builds/refreshes and new-change runs) open in a standalone run view so they can be observed, answered, steered, cancelled, and reopened from **Agent manager** or **Needs you**, refreshing the repository automatically on completion.
- **One pane** beside or below the middle holds one tool at a time: the changed files of the change's branch against the default branch (with each file's hunks, and the files each task's commit changed), the plugin's checks, or the change's runs. It expands to the whole window beside the sidebar.

Every decision on the screen (a change's stage, the actions it offers, the run-spec of each run and its deny rules) is Kata's: the host passes `kata changes` answers to the screen unchanged.

## How it fits together

```mermaid
flowchart LR
  kb["Knowledge Base: repository source"] -- "open" --> screen["Change screen (@satish-krishna/kata-runner)"]
  screen -- "jig operations repoChanges.*" --> api["Dojo.Host /api/modules/knowledge/systems/{id}/changes"]
  api --> work["Work clone of the source"]
  api -- "kata changes (IKataChanges)" --> kata["kata binary"]
  screen -- "agentRuns.start (the run-spec kata composed)" --> runs["Dojo.Host /api/modules/agent-runs"]
  runs -- "kata run in the work clone" --> kata
```

- **Host** (`host/Dojo.Host/Knowledge/RepositoryChangesEndpoints.cs`): `ready`, `repo`, `context` (every system's knowledge base), one change, its `diff`, `set`, `check` and `runspec`, each over `Kata.Workflows`' `IKataChanges` (`kata changes`) in the source's work tree. A browser names a source by its system id, never a folder on the host.
- **Work tree** (`RepositorySource.WorkTreeAsync`): for an `https://` source, a full clone beside the Knowledge Base's read clone, `<RepositoriesPath>/<systemId>/work`, fetched before use and never reset, because it holds a change's branch and its documents before they merge. The Knowledge Base keeps reading the default branch, so it shows only merged docs. A local folder source (desktop) is its own work tree.
- **Shell** (`shell/src/app/modules/changes/`): `RepoChangesOperations` is the jig facade over the eight `repoChanges.*` operations; `DojoKataChangesBackend` implements the package's `KataChangesBackend` port with the source's system id as the screen's folder; `changes-module.ts` provides the package with that backend, the agent runs backend from `shell/src/app/shared/kata/` and a host that keeps the source and change in the URL.
- **Desktop**: the Tauri wrapper forwards the `repo_changes_*` commands to the sidecar host.

## Who may do what

Reading the changes is open to whoever may read the Knowledge Base. Accepting or rejecting a document, running the checks and composing a run need a person (a signed-in human, or the desktop window), as starting a run does; an agent identity is refused.

## What the host needs

- The `kata` binary from `Kata.Workflows` 4.7.0 or later (or `Kata:BinaryPath`), and an authenticated `claude` on `PATH`, as for agent runs.
- The hoshin plugin 3.0.0 or later where Kata finds it (`Kata:HoshinPluginPath`), Node.js 22.18 or later or Bun for its checks, and `git` and `gh` on `PATH` for the build and Done runs. The screen shows what is missing (`kata changes ready`).
- For a cloned source, credentials that let `git push` and `gh pr create` reach the repository from the work clone (for example `gh auth login` and `gh auth setup-git` for the host's account). The source's `authProfileRef` token is used for the host's own clone and fetch only; it is never handed to an agent run.

## Tests

- `host/Dojo.Host.Tests/RepositoryChangesTests.cs` drives a fake `kata` (`fixtures/fake-kata.sh`, its `changes` verbs) over a real git source: the work clone the host picks, the knowledge base and diff reads, the edits Kata makes or refuses, the run-spec composed in the work clone, the person-only refusals and a system that is not a repository source.
- `shell/src/app/modules/changes/dojo-kata-changes-backend.spec.ts` covers the system-id folder, the error shape and the URL the module keeps.
