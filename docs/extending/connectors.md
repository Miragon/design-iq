# Extending designIQ: git connectors

A connector teaches the Live Host a new git vendor. GitLab is the worked example
throughout. The seam is three ports in `apps/live-host/src/ports/`; GitHub is one
implementation of each, a new vendor is a second implementation, not a rewrite
([ADR 0003](../adr/0003-module-architecture-and-shared-packages.md),
[ADR 0004](../adr/0004-open-source-split.md)).

## The three ports

The provider abstraction is deliberately split by **whose credential acts**:

- `GitProvider`: the USER-credentialed half (the person's OAuth grant).
- `RepoConnectionSource`: the PLATFORM-credentialed half (the instance's own credential).
- `IssueTracker`: model-anchored todos as first-class items in the customer's own tracker.

A complete connector implements the first two; `IssueTracker` enables the todo feature
(the `/todos` API answers 501 without it).

### `GitProvider`: `apps/live-host/src/ports/git-provider.ts`

The release half of the seam: what the host does on a git host with the PLATFORM's
credential once a release is due: the authenticated push URL and PR/MR creation. The
release flow never mentions a concrete provider. There is no user-credentialed half:
people sign in at the IdP, and authorization is the connection source's job
([ADR 0007](../adr/0007-idp-only-login-and-no-auth-mode.md)).

```ts
export interface GitProvider {
  readonly id: string;
  commitEmail?(token: string, login: string): Promise<string>;
  pushUrl(token: string, repo: string): string;
  createPullRequest(
    token: string,
    repo: string,
    args: { branch: string; base: string; title: string; body: string },
  ): Promise<PullRequestRef>;
}
```

| Member                                 | One line                                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                   | Provider id (`"gitlab"`).                                                                                                                |
| `commitEmail?(token, login)`           | The release commit's author address: one the host attributes to the person, never one they keep private. Absent: GitHub's noreply form.  |
| `pushUrl(token, repo)`                 | HTTPS remote URL carrying the platform credential, consumed by `git push`.                                                               |
| `createPullRequest(token, repo, args)` | Open a pull/merge request with the platform credential on the given repo. GitLab returns the MR's `web_url` + `iid` as `PullRequestRef`. |

Every repo-scoped capability takes the target repo's full path per call: the provider
represents the CONNECTION to a git host, not a repository.

### `RepoConnectionSource`: `apps/live-host/src/ports/connection-source.ts`

Where the set of connected repositories comes from and how the server clones them.
GitHub implements it with App mechanics (installations, installation tokens, install
picker, HMAC webhooks). GitLab has none of those concepts: its source will be an
OAuth application + explicit project selection (or group access tokens) and
`X-Gitlab-Token` webhooks. Still, the registry and the API only ever talk to this interface.

```ts
export interface RepoConnectionSource {
  readonly id: string;
  readonly canEnumerate: boolean;
  listConnectedRepos(): Promise<ConnectionSnapshot>;
  cloneToken(connectionRef: number | null): Promise<string | undefined>;
  connectUrl(): string | undefined;
  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): WebhookVerdict | undefined;
  checkUserPermission?(connectionRef: number, username: string, repo: string): Promise<RepoPermission>;
}
```

| Member                                            | One line                                                                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                              | Source id used in logs (`"github-app"` → `"gitlab-oauth"`).                                                                                                   |
| `canEnumerate`                                    | False = no platform credentials: connect URL/webhooks may still work, but `listConnectedRepos` throws.                                                        |
| `listConnectedRepos()`                            | Authoritative `ConnectionSnapshot` of the connected-repo set (`repos` + `knownRefs`/`enumeratedRefs`/`suspendedRefs` so pruning is safe on partial listings). |
| `cloneToken(connectionRef)`                       | Short-lived credential for server-side `git clone`/`fetch` of ONE repo.                                                                                       |
| `connectUrl()`                                    | Where a user connects more repos (GitHub: the app's install picker; GitLab: your project-selection page).                                                     |
| `verifyWebhook(headers, rawBody)`                 | Verify + classify an incoming webhook (`authentic`? `membershipChanged`?); undefined = webhooks not configured. The HTTP layer FAILS CLOSED on your verdict.  |
| `checkUserPermission?(connectionRef, user, repo)` | A user's effective `RepoPermission` resolved with the PLATFORM credential, no user token needed (ADR 0001); undefined = fall back to the user-token path.     |

`SourceRepo.fullName` is the provider-unique full path. Multi-segment GitLab paths
(`group/sub/project`) are supported end to end (rooms, API routes and the registry
match the repo as a greedy prefix; the route shape never assumes `owner/name`).

### `IssueTracker`: `apps/live-host/src/ports/issue-tracker.ts`

The third port carries model-anchored **todos**: work items that live in the customer's
OWN tracker, never in a platform database. GitHub implements it with repo issues +
labels; GitLab maps 1:1 onto project issues; Jira maps a repo to a project via adapter
config, which is why `Todo.id` is an opaque string and nothing in the contract assumes
numbers, labels, or markdown. The anchor codec (which model of which notation, which of
its elements) is platform domain (`@designiq/contracts/todo-anchor`); an adapter only
decides WHERE the encoded block is stored (GitHub: the issue body) and how a listing is
narrowed to one model (GitHub: a label per model, `<notation>:<id>`).

## The rule (ADR 0003)

A new vendor is **one new folder**: `apps/live-host/src/adapters/<vendor>/`
(mirror `adapters/github/`: `provider.ts` for `GitProvider`, a source module for
`RepoConnectionSource`). Zero changes to `domain/` and `application/`; they only
see the ports. `server.ts` is the ONLY place that reads env and wires adapters;
follow the existing pattern there: construct the adapter behind its env detection
(`GITLAB_*` set → construct), add the provider to the `providers` map (the
`/auth/:provider` routes derive from `provider.id`), pass the source where
`connectionSource` flows today (registry, access cache, HTTP webhook route).

These boundaries are CI-enforced: `pnpm arch` (dependency-cruiser) rejects adapter
imports from `application/`, cross-vendor imports, and I/O outside designated
adapters, so maintainers can review connector PRs **structurally**, not by reading
every line. A connector that ships standalone graduates to
`@designiq/connector-<vendor>` against the same ports (follow-up ADR, per ADR 0003).

## GitLab: the worked example

`apps/live-host/src/adapters/gitlab/` implements all three ports: `source.ts`
(`RepoConnectionSource`), `provider.ts` (`GitProvider`, merge requests) and `issues.ts`
(`IssueTracker`). A host that serves github.com and a GitLab at once composes its sources
(`repos/sources.ts` `composeSources`): every GitLab repository carries the GitLab's one,
negative connection reference, so it never meets a GitHub installation id, and the composed
source answers per reference which token, which git host (`gitBaseUrl`) and which release
half (`providerFor`) a repository has. Configuration: [GitLab](../on-prem/configuration.md#gitlab-self-managed-or-gitlabcom).
Its design follows these points:

- People sign in at the IdP, not at GitLab ([ADR 0007](../adr/0007-idp-only-login-and-no-auth-mode.md)):
  GitLab is a social connection behind it, and the login claim carries the GitLab
  username. The connection source holds the platform credential (a group access token)
  and answers `checkUserPermission` from a member's access level.
- `createPullRequest` opens a **merge request**, with the same `PullRequestRef` shape.
- `commitEmail` is the person's private commit email, `<user id>-<username>@users.noreply.<host>`
  (the user id from `/users?username=`, the host from their web URL, or
  `GITLAB_COMMIT_EMAIL_HOSTNAME`, as GitLab keeps the host name it was installed with):
  GitLab attributes a commit to a user by that id.
- GitLab runs a quick action on a line of a description or a note that starts with `/`,
  as the token's bot. So every line designIQ sends there whose first character after its
  blanks is `/` gets a word joiner (U+2060) right before the `/`, in a code block too
  (`adapters/gitlab/quick-actions.ts`): the merge request's description, a todo's text,
  the note a close leaves. It shows nothing, and it survives a save from GitLab's rich
  text editor, which writes a paragraph's line back without the blanks before it (a
  space before the line ran its `/label` there). Which lines GitLab reads as paragraphs
  is its Markdown parser's call, never guessed. Titles, labels and commit messages run
  none.
- A todo's anchor block is an HTML comment, and GitLab's rich text editor saves it
  trimmed (`<!--bpmiq:todo v1` … `-->` at the end of its last line): the anchor codec
  (`@designiq/contracts/todo-anchor`) reads it either way.
- The todo types are the project's issue templates (GitLab's project templates API). A
  template's own field actions open the text.
- A person's text in a release's description (test case names, model names, paths,
  findings) is a code span or a text block (`domain/inert-markdown.ts`), on both hosts:
  no mention notifies anyone, no reference links. The title and the commit subject stay
  on one line and become a code span only when they hold an `@`: a reference in a title
  (`#12`, `!3`, `~label`) links what it names. The releaser's name in the commit is one
  line without `<` or `>`. GitLab reads closing keywords from the raw text of the title,
  the description and the commits, in a code span too, so the spaces after one are
  no-break spaces, in the title, the subject and the releaser's name as well. A new
  connector gets this for free and adds its host's own commands to escape, as the
  GitLab one does.
- What designIQ writes to a git host names the person as that host knows them
  (`hostPerson`, `ports/git-provider.ts`): on a GitLab with its own login claim the
  release's request, a todo's attribution and the note a close leaves name their GitLab
  username, never the designIQ login. On a GitLab that knows them by their user id
  (`LIVE_OIDC_GITLAB_ID_CLAIM`) it is the username the repository's membership shows for
  that id when designIQ writes, which the provider's optional `memberAccount` reads with the
  platform's credential, never kept: a rename on the host is followed, and the release
  commit's address names the id itself (`commitEmail` with the account). When the host cannot
  tell it, nothing is written, never a placeholder. A connector whose host has stable user
  ids implements it the same way.
- Webhook verification is token-compare (`X-Gitlab-Token`), not HMAC. That is why
  `verifyWebhook` owns the whole verdict instead of the HTTP layer assuming a scheme.
- Known open item: repo RENAMES change the identity key (rooms, lineage PKs,
  workspace dirs); the migration path is sketched in
  [multi-repo-architecture.md](https://github.com/Miragon/design-iq/blob/main/docs/multi-repo-architecture.md).

## Offline development: the stub-provider harness

You never need real credentials (or internet) to develop a connector.
`apps/live-host/test/stub-provider.ts` is a GitHub-shaped fake of the whole vendor
surface (App installations + installation tokens, collaborator permissions, PR
creation) plus a `POST /_control` endpoint that flips the permission gate, edits the
installation directory, and records PR payloads for assertions.

`apps/live-host/test/release-e2e.sh` shows the full pattern (run:
`pnpm --filter @designiq/live-host test`):

1. Start the stub (`node test/stub-provider.ts`, port 8399) and seed it via `_control`.
2. Point the host at it: `GITHUB_BASE_URL`/`GITHUB_API_URL=http://localhost:8399`, a
   throwaway RSA key as the app key (the stub never verifies JWT signatures).
3. Replace the network git remotes with local bare repos:
   `LIVE_GIT_URL_OVERRIDE=file://…` (clone/fetch) + `LIVE_PUSH_URL_OVERRIDE=file://….git` (push).
4. Run the host with `LIVE_AUTH=none`, drive the API without a credential and assert the release gates end to end
   (no-change rejection, unknown-process 404, branch + PR with correct paths,
   upstream-drift guard, a `designiq.yml` repo and a monorepo-shaped one still on the legacy
   `bpmiq.yml`).

A GitLab connector gets a sibling `test/stub-gitlab.ts` shaped like GitLab's API and
its own e2e script on the same skeleton. The whole repo-gate → session →
release path runs fully offline.

## What a connector PR must include

- `apps/live-host/src/adapters/<vendor>/` implementing both ports; wiring only in
  `server.ts`.
- A vendor-shaped stub + stub-based tests (unit tests for the adapter, an e2e on the
  `release-e2e.sh` skeleton).
- Env var documentation: `deploy/.env.example` + the live-host README.
- **No new dependencies** in `domain/`/`application/`, and ideally none at all
  (the GitHub adapters are plain `fetch`).
- `pnpm arch`, `pnpm -r test`, lint and typecheck green.
