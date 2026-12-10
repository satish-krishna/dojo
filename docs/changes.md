# Changes (Hoshin SDLC)

The changes module (`/changes` and `/changes/<repoId>`) is Dojo's sole Kata coding-agent UI surface: it runs in **Hoshin SDLC mode**, taking changes in a cloned Git repository from intent to pull request. It starts by letting the person clone a user-supplied Git repository URL into `<dataDir>/repos/<repoId>/` (or open an already-cloned repository from `repos/`), then mounts Kata's change screen (`KataChangesScreen` from `@satish-krishna/kata-runner` 4.9.0) directly on that cloned folder. Every Hoshin skill run (`context`, `intent`, `spec`, `plan`, `build`, `review`, and `Done`) executes through the host's internal `/api/modules/agent-runs/*` streaming runner ([docs/agent-runs.md](agent-runs.md)) so `ask_user` questions and `approve_tool` permission checks pause live for the person.

## Starting from a repository URL

Opening `/changes` shows the repository launcher:

- **Clone a repository:** Enter any `https://`, `ssh://`, or `git@host:owner/repo` URL (plus optional branch, optional subfolder slug, and optional host environment variable name for private HTTPS auth — never a literal token). Clicking **Clone & open** clones the repository into `<dataDir>/repos/<repoId>/` and immediately opens `/changes/<repoId>`.
- **Cloned repositories:** Lists every Git repository already present under `<dataDir>/repos/` with its branch, short commit SHA, and remote URL so a person can reopen it in one click. Clicking **Open folder** inside `KataChangesScreen` returns to `/changes` to switch or clone another repository.

![Changes landing screen for cloning a Git repository URL into repos/ and opening cloned repositories](assets/changes-clone-dojo-dark.png)

## What the Hoshin SDLC screen shows

Once a cloned repository is opened (`/changes/<repoId>`, optional `?change=<system>/<change>`), `KataChangesScreen` presents the full Hoshin SDLC workspace:

- **The sidebar:** the runs that wait on a person (**Needs you**), the **knowledge base** of each system (every file of each repository's context folder, with how far it is behind, and the system's `policies.md`, plus a **Build context** action when a repository has no `intent/` systems or context files yet), the changes at their stage (with pre-build delete support), the **Jira settings** trigger, and the **agent manager** listing every run.
- **One change:** one tab row over the middle is the only place a document opens: the change's conversation (its runs, with `ask_user` questions to answer and `approve_tool` tool calls to allow), then intent, spec, plan, build and review, marked done, current or ahead. The composer under it does what the change offers where it stands; accepting or rejecting an intent, spec or plan edits that document's `status` line, and every other action is a run of a hoshin skill that opens the run preview first. Repository-level runs (context builds/refreshes and new-change runs) open in a standalone run view so they can be observed, answered, steered, cancelled, and reopened from **Agent manager** or **Needs you**, refreshing the repository automatically on completion.
- **One pane** beside or below the middle holds one tool at a time: the changed files of the change's branch against the default branch (with each file's hunks, and the files each task's commit changed), the plugin's checks, or the change's runs. It expands to the whole window beside the sidebar.

Every decision on the screen (a change's stage, the actions it offers, the run-spec of each run and its deny rules) is Kata's: the host passes `kata changes` answers to the screen unchanged.

## Optional Jira tickets (Kata 4.9.0)

Jira integration is off by default and shows nothing on changes or in the New change composer until a person switches it on in the **Jira settings** dialog inside `KataChangesScreen`:

- **Settings & credentials separation:** The Jira toggle and optional Atlassian Cloud email live locally in `<dataDir>/repos/jira-settings.json` (never committed to a cloned repository and never storing a token). Each site's Jira Cloud API token or Data Center personal access token is piped over standard input to `kata changes ticket login --host <host>`, which stores it in the OS credential store (`keyring`, service `kata`, account `jira:<host>`, overridable via `KATA_JIRA_TOKEN`). Each system's Jira site, optional project key, and custom field mappings live in `intent/<system>/jira.json` inside the repository so teams can share them.
- **Starting changes from tickets:** With Jira enabled and a system site configured, the **New change** composer lets the engineer enter a Jira ticket key, click **Look up** to preview the ticket as Markdown, and launch the intent run with the ticket fenced as quoted input (recording `ticket: <KEY>` in `intent.md` front matter).
- **Ticket chip & manual moves:** Any change linked to a ticket displays its ticket chip, live Jira status, link to Jira, and a **Move ticket** strip listing the transitions Jira currently offers. Moves happen only on an explicit click by a named person.

## How it fits together

```mermaid
flowchart LR
  user["Clone / open repo (/changes)"] -- "repoChanges.cloneRepo / listRepos" --> api["Dojo.Host /api/modules/changes/repos"]
  api -- "git clone" --> repos["<dataDir>/repos/<repoId>/"]
  screen["KataChangesScreen (@satish-krishna/kata-runner 4.9.0)"] -- "jig operations repoChanges.* + jira*" --> api
  api -- "kata changes + ticket (IKataChanges)" --> kata["kata binary (4.9.0)"]
  screen -- "agentRuns.* (the run-spec kata composed)" --> runs["Dojo.Host /api/modules/agent-runs"]
  runs -- "kata run in <dataDir>/repos/<repoId>/" --> kata
```

- **Host (`host/Dojo.Host/Changes/`):** `ChangesRepositoryService` validates repository URLs (refusing embedded credentials and restricting `file://` URLs to `Host:Repos:AllowLocalUrls=true`), clones into `<dataDir>/repos/<repoId>/` (resolved from `Host:DataPath` or `Host:Repos:Path`), and lists cloned repositories. `JiraSettingsService` persists the toggle and Cloud email in `<dataDir>/repos/jira-settings.json` and builds `KataJiraAccess` for `IKataChanges`. `ChangesEndpoints` maps `/api/modules/changes/repos` (`GET /repos`, `POST /repos/clone`), `/api/modules/changes/jira/*` (`GET/PUT /settings`, `POST /token`), and `/api/modules/changes/repos/{repoId}/*` (`ready`, `repo`, `context`, `{system}/{change}`, `diff`, `set`, `DELETE`, `check`, `runspec`, plus `jira/status`, `jira/{system}/site`, `jira/{system}/whoami`, and `jira/{system}/tickets/{key}[/transitions|/move]`) over `Kata.Workflows`' `IKataChanges`. A browser names a repository by its slug id, never an arbitrary path on the host.
- **Shell (`shell/src/app/modules/changes/`):** `ChangesPage` + `ChangesPageViewModel` present the clone/open repository launcher on `/changes` and mount `KataChangesScreen` on `/changes/<repoId>`. `RepoChangesOperations` is the jig facade over `repoChanges.*`; `DojoKataChangesBackend` implements `KataChangesBackend` (including `delete` and `jira: KataJiraBackend`); `changes-module.ts` wires `provideKataChanges` with the shared `DojoKataRunnerBackend` from `shell/src/app/shared/kata/`.
- **Desktop (`desktop/src-tauri/`):** The Tauri wrapper forwards all `repo_changes_*` (including `repo_changes_jira_*`) and `agent_runs_*` commands to the sidecar host and enables `Host__Repos__AllowLocalUrls=true`.

## Who may do what

Listing cloned repositories, reading changes, and reading Jira status/tickets/transitions/whoami are open to authenticated readers. Cloning a repository, accepting or rejecting a document, deleting a pre-build change, running checks, composing a run-spec, updating Jira settings/tokens/sites, moving a Jira ticket, and starting or steering runs require a named person (a signed-in human, or the desktop window); an agent identity is refused.

## What the host needs

- The `kata` binary from `Kata.Workflows` 4.9.0 or later (or `Kata:BinaryPath`), and an authenticated `claude` on `PATH`.
- The hoshin plugin 3.0.0 or later where Kata finds it (`Kata:HoshinPluginPath`), Node.js 22.18 or later or Bun for its checks, and `git` and `gh` on `PATH` for cloning, building, and Done runs. The screen shows what is missing (`kata changes ready`).
- For private repositories, set a host environment variable referenced by `tokenEnv` when cloning over HTTPS (or configure SSH / `gh auth login` + `gh auth setup-git` on the host for `git push` and `gh pr create`).
- For optional Jira integration, configure an OS credential store (or `KATA_JIRA_TOKEN` on headless hosts) and switch Jira on inside the **Jira settings** dialog.

## Tests

- `host/Dojo.Host.Tests/RepositoryChangesTests.cs` drives a fake `kata` (`fixtures/fake-kata.sh`, including `delete` and all `ticket` subcommands) over a real git repository cloned via `POST /api/modules/changes/repos/clone` into `<Host:DataPath>/repos/<id>/`, verifying unified `Host:DataPath` derivation, duplicate-folder conflict handling, Jira settings persistence without tokens, stdin token login, ticket lookup/transitions/move/whoami, person-only enforcement, credential-in-URL rejection, and `file://` refusal on shared hosts.
- `shell/src/app/modules/changes/dojo-kata-changes-backend.spec.ts` covers `DojoKataChangesBackend` (including `delete` and all `jira.*` methods), `changesLocation`, and `ChangesPage` repo listing, cloning, and navigation.
- `e2e/tests/05-changes-hoshin-sdlc.spec.ts` exercises both the full Hoshin SDLC clone -> intent -> spec `ask_user` -> delete journey and the Kata 4.9.0 optional Jira workflow (hidden by default, Jira settings dialog, `whoami` test, ticket chip + Move ticket, and New change ticket lookup).
