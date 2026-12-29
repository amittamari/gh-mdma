// The data the reader needs from GitHub, read with the browser session through the same
// undocumented routes the "Files changed" page uses.

export type Side = "base" | "head";

export interface PullRequest {
  owner: string;
  repo: string;
  /** Path of the page being shown: the whole pull request or some of its commits. */
  pathname: string;
}

export interface MarkdownFile {
  path: string;
  basePath: string;
  change: "ADDED" | "MODIFIED" | "REMOVED";
}

export interface LineRange {
  start: number;
  end: number;
}

export interface Comparison {
  baseOid: string;
  headOid: string;
  files: MarkdownFile[];
}

const HEADERS = {
  Accept: "application/json",
  "X-Requested-With": "XMLHttpRequest",
  "GitHub-Verified-Fetch": "true",
};

export const isMarkdown = (path: string) => /\.(md|markdown|mdown|mkdn)$/i.test(path);

/** The pull request, when the URL is its "Files changed" tab. */
export function parseFilesTab(href: string): PullRequest | null {
  const { hostname, pathname } = new URL(href);
  const match = /^\/([^/]+)\/([^/]+)\/pull\/\d+\/(?:files|changes)(?:\/|$)/.exec(pathname);
  if (hostname !== "github.com" || !match) return null;
  return { owner: match[1]!, repo: match[2]!, pathname };
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export const fileUrl = (
  pr: PullRequest,
  route: "blob" | "raw" | "_styled",
  oid: string,
  path: string,
) => `https://github.com/${pr.owner}/${pr.repo}/${route}/${oid}/${encodePath(path)}`;

async function getJson(url: string): Promise<any> {
  const response = await fetch(url, {
    credentials: "include",
    headers: HEADERS,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return response.json().catch(() => {
    // Signed-out sessions get an HTML page instead.
    throw new Error("GitHub did not answer with data. Check that you are signed in.");
  });
}

export function parseComparison(json: any): Comparison {
  const route = json?.payload?.pullRequestsChangesRoute;
  // `effectiveRange` differs from the full diff when only some commits are shown.
  const { baseOid, headOid } = route?.comparison?.effectiveRange ?? route?.comparison?.fullDiff ?? {};
  if (!baseOid || !headOid || !Array.isArray(route.diffSummaries)) {
    throw new Error("GitHub's pull request data has an unexpected shape.");
  }
  // Only the diff entries know a renamed file's previous path.
  const previousPaths = new Map<string, string>(
    (route.diffContents ?? []).map((entry: any) => [entry.path, entry.oldTreeEntry?.path]),
  );
  return {
    baseOid,
    headOid,
    files: route.diffSummaries
      .filter((summary: any) => isMarkdown(summary.path ?? ""))
      .map(({ path, changeType }: any): MarkdownFile => {
        const previous = previousPaths.get(path);
        // A rename whose old path is unknown has no base to compare with.
        const isNew = changeType === "ADDED" || (changeType === "RENAMED" && !previous);
        const isRemoved = changeType === "REMOVED" || changeType === "DELETED";
        return {
          path,
          basePath: (changeType === "RENAMED" && previous) || path,
          change: isNew ? "ADDED" : isRemoved ? "REMOVED" : "MODIFIED",
        };
      }),
  };
}

export const loadComparison = async (pr: PullRequest) =>
  parseComparison(await getJson(`https://github.com${pr.pathname}`));

function findRawLines(node: any, depth = 0): string[] | null {
  if (!node || typeof node !== "object" || depth > 8) return null;
  if (Array.isArray(node.rawLines)) return node.rawLines;
  for (const child of Object.values(node)) {
    const found = findRawLines(child, depth + 1);
    if (found) return found;
  }
  return null;
}

export async function loadSource(pr: PullRequest, oid: string, path: string): Promise<string> {
  const lines = findRawLines(await getJson(fileUrl(pr, "_styled", oid, path)));
  if (!lines) throw new Error(`GitHub returned no text for ${path}.`);
  return lines.join("\n");
}
