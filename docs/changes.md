# Changes (Hoshin SDLC)

The changes module (`/changes` and `/changes/<repoId>`) is Dojo's sole Kata coding-agent UI surface: it runs in **Hoshin SDLC mode**, taking changes in a cloned Git repository from intent to pull request. It starts by letting the person clone a user-supplied Git repository URL into `<dataDir>/repos/<repoId>/` (or open an already-cloned repository from `repos/`), then mounts Kata's change screen (`KataChangesScreen` from `@satish-krishna/kata-runner` 4.8.0) directly on that cloned folder. Every Hoshin skill run (`context`, `intent`, `spec`, `plan`, `build`, `review`, and `Done`) executes through the host's internal `/api/modules/agent-runs/*` streaming runner ([docs/agent-runs.md](agent-runs.md)) so `ask_user` questions and `approve_tool` permission checks pause live for the person.

## Starting from a repository URL

Opening `/changes` shows the repository launcher:

- **Clone a repository:** Enter any `https://`, `ssh://`, or `git@host:owner/repo` URL (plus optional branch, optional subfolder slug, and optional host environment variable name for private HTTPS auth — never a literal token). Clicking **Clone & open** clones the repository into `<dataDir>/repos/<repoId>/` and immediately opens `/changes/<repoId>`.
- **Cloned repositories:** Lists every Git repository already present under `<dataDir>/repos/` with its branch, short commit SHA, and remote URL so a person can reopen it in one click. Clicking **Open folder** inside `KataChangesScreen` returns to `/changes` to switch or clone another repository.

![Changes landing screen for cloning a Git repository URL into repos/ and opening cloned repositories](assets/changes-clone-dojo-dark.png)

## What the Hoshin SDLC screen shows

Once a cloned repository is opened (`/changes/<repoId>`, optional `?change=<system>/<change>`), `KataChangesScreen` presents the full Hoshin SDLC workspace:

- **The sidebar:** the runs that wait on a person (**Needs you**), the **knowledge base** of each system (every file of each repository's context folder, with how far it is behind, and the system's `policies.md`, plus a **Build context** action when a repository has no `intent/` systems or context files yet), the changes at their stage (with Kata 4.8.0 delete support before build starts), and the **agent manager** listing every run.
- **One change:** one tab row over the middle is the only place a document opens: the change's conversation (its runs, with `ask_user` questions to answer and `approve_tool` tool calls to allow), then intent, spec, plan, build and review, marked done, current or ahead. The composer under it does what the change offers where it stands; accepting or rejecting an intent, spec or plan edits that document's `status` line, and every other action is a run of a hoshin skill that opens the run preview first. Repository-level runs (context builds/refreshes and new-change runs) open in a standalone run view so they can be observed, answered, steered, cancelled, and reopened from **Agent manager** or **Needs you**, refreshing the repository automatically on completion.
- **One pane** beside or below the middle holds one tool at a time: the changed files of the change's branch against the default branch (with each file's hunks, and the files each task's commit changed), the plugin's checks, or the change's runs. It expands to the whole window beside the sidebar.

Every decision on the screen (a change's stage, the actions it offers, the run-spec of each run and its deny rules) is Kata's: the host passes `kata changes` answers to the screen unchanged.

## How it fits together

```mermaid
flowchart LR
  user["Clone / open repo (/changes)"] -- "repoChanges.cloneRepo / listRepos" --> api["Dojo.Host /api/modules/changes/repos"]
  api -- "git clone" --> repos["<dataDir>/repos/<repoId>/"]
  screen["KataChangesScreen (@satish-krishna/kata-runner 4.8.0)"] -- "jig operations repoChanges.*" --> api
  api -- "kata changes (IKataChanges)" --> kata["kata binary (4.8.0)"]
  screen -- "agentRuns.* (the run-spec kata composed)" --> runs["Dojo.Host /api/modules/agent-runs"]
  runs -- "kata run in <dataDir>/repos/<repoId>/" --> kata
```

- **Host (`host/Dojo.Host/Changes/`):** `ChangesRepositoryService` validates repository URLs (refusing embedded credentials and restricting `file://` URLs to `Host:Repos:AllowLocalUrls=true`), clones into `<dataDir>/repos/<repoId>/` (resolved from `Host:DataPath` or `Host:Repos:Path`), and lists cloned repositories. `ChangesEndpoints` maps `/api/modules/changes/repos` (`GET /repos`, `POST /repos/clone`) and `/api/modules/changes/repos/{repoId}/*` (`ready`, `repo`, `context`, `{system}/{change}`, `diff`, `set`, `DELETE` for Kata 4.8.0 change deletion, `check`, and `runspec`) over `Kata.Workflows`' `IKataChanges`. A browser names a repository by its slug id, never an arbitrary path on the host.
- **Shell (`shell/src/app/modules/changes/`):** `ChangesPage` + `ChangesPageViewModel` present the clone/open repository launcher on `/changes` and mount `KataChangesScreen` on `/changes/<repoId>`. `RepoChangesOperations` is the jig facade over `repoChanges.*`; `DojoKataChangesBackend` implements `KataChangesBackend` (including `delete`); `changes-module.ts` wires `provideKataChanges` with the shared `DojoKataRunnerBackend` from `shell/src/app/shared/kata/`.
- **Desktop (`desktop/src-tauri/`):** The Tauri wrapper forwards all `repo_changes_*` and `agent_runs_*` commands to the sidecar host and enables `Host__Repos__AllowLocalUrls=true`.

## Who may do what

Listing cloned repositories and reading changes are open to authenticated readers. Cloning a repository, accepting or rejecting a document, deleting a pre-build change, running checks, composing a run-spec, and starting or steering runs require a named person (a signed-in human, or the desktop window); an agent identity is refused.

## What the host needs

- The `kata` binary from `Kata.Workflows` 4.8.0 or later (or `Kata:BinaryPath`), and an authenticated `claude` on `PATH`.
- The hoshin plugin 3.0.0 or later where Kata finds it (`Kata:HoshinPluginPath`), Node.js 22.18 or later or Bun for its checks, and `git` and `gh` on `PATH` for cloning, building, and Done runs. The screen shows what is missing (`kata changes ready`).
- For private repositories, set a host environment variable referenced by `tokenEnv` when cloning over HTTPS (or configure SSH / `gh auth login` + `gh auth setup-git` on the host for `git push` and `gh pr create`).

## Tests

- `host/Dojo.Host.Tests/RepositoryChangesTests.cs` drives a fake `kata` (`fixtures/fake-kata.sh`, including `delete`) over a real git repository cloned via `POST /api/modules/changes/repos/clone` into `<Host:DataPath>/repos/<id>/`, verifying unified `Host:DataPath` derivation, duplicate-folder conflict handling, person-only enforcement, credential-in-URL rejection, and `file://` refusal on shared hosts.
- `shell/src/app/modules/changes/dojo-kata-changes-backend.spec.ts` covers `DojoKataChangesBackend` (including `delete`), `changesLocation`, and `ChangesPage` repo listing, cloning, and navigation.
