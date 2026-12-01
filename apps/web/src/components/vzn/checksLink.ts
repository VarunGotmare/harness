/** GitHub's own limits: owners are 1-39 letters, digits and inner dashes; repos are 1-100 of [\w.-]. */
const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const GITHUB_REPO = /^[A-Za-z0-9._-]{1,100}$/;
const GITHUB_HOST = "github.com";

export interface ChecksPullRequest {
  /** The pull request's host, like "github.com". */
  readonly host: string;
  /** "owner/repo". */
  readonly repository: string;
  readonly number: number;
}

export interface ChecksRepository {
  /** The repository's key, host first: "github.com/owner/repo". */
  readonly canonicalKey: string;
  readonly owner?: string | undefined;
  readonly name?: string | undefined;
}

function githubRepositoryPath(owner: string, repo: string): string | null {
  if (!GITHUB_OWNER.test(owner) || !GITHUB_REPO.test(repo) || repo === "." || repo === "..") {
    return null;
  }
  return `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

/** A branch git would accept, short enough for a URL: no control characters, spaces or `..`. */
function isBranchName(branch: string): boolean {
  return (
    branch.length > 0 &&
    branch.length <= 255 &&
    !/[\u0000- \u007f~^:?*[\\]/.test(branch) &&
    !branch.includes("..") &&
    !branch.includes("@{") &&
    !branch.startsWith("-") &&
    !branch.startsWith("/") &&
    !branch.endsWith("/") &&
    !branch.endsWith(".") &&
    !branch.endsWith(".lock")
  );
}

/**
 * Where the thread's checks live on GitHub: the linked pull request's checks tab, else the Actions
 * runs of the current branch. Null when neither is a github.com repository this can trust: every
 * part is validated and encoded, so a stored value can never point the link anywhere else.
 */
export function githubChecksUrl(input: {
  /** The thread's pull requests, the preferred one first. */
  readonly pullRequests: ReadonlyArray<ChecksPullRequest>;
  readonly repository: ChecksRepository | null | undefined;
  readonly branch: string | null | undefined;
}): string | null {
  for (const pullRequest of input.pullRequests) {
    if (pullRequest.host.toLowerCase() !== GITHUB_HOST) continue;
    if (!Number.isSafeInteger(pullRequest.number) || pullRequest.number <= 0) continue;
    const [owner, repo, ...extra] = pullRequest.repository.split("/");
    if (owner === undefined || repo === undefined || extra.length > 0) continue;
    const path = githubRepositoryPath(owner, repo);
    if (path !== null) return `https://${GITHUB_HOST}/${path}/pull/${pullRequest.number}/checks`;
  }
  const { repository, branch } = input;
  if (!repository?.owner || !repository.name || !branch || !isBranchName(branch)) return null;
  if (repository.canonicalKey.split("/")[0]?.toLowerCase() !== GITHUB_HOST) return null;
  const path = githubRepositoryPath(repository.owner, repository.name);
  if (path === null) return null;
  return `https://${GITHUB_HOST}/${path}/actions?query=${encodeURIComponent(`branch:${branch}`)}`;
}

/** The host of a pull request URL, or null when it is not one. */
export function pullRequestUrlHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}
