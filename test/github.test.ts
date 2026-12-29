import { expect, it } from "vitest";
import { parseComparison, parseFilesTab } from "../src/github";

const route = (extra: object) => ({
  payload: {
    pullRequestsChangesRoute: {
      comparison: { fullDiff: { baseOid: "b", headOid: "h" } },
      diffSummaries: [],
      ...extra,
    },
  },
});

it("recognises only the files tab", () => {
  const pr = { owner: "o", repo: "r" };
  expect(parseFilesTab("https://github.com/o/r/pull/7/files#diff-x")).toMatchObject(pr);
  expect(parseFilesTab("https://github.com/o/r/pull/7/changes/abc")).toEqual({
    ...pr,
    pathname: "/o/r/pull/7/changes/abc",
  });
  expect(parseFilesTab("https://github.com/o/r/pull/7")).toBeNull();
});

it("reads the changed Markdown files and renames", () => {
  const { files } = parseComparison(
    route({
      diffSummaries: [
        { path: "a.md", changeType: "MODIFIED" },
        { path: "new/b.md", changeType: "RENAMED" },
        { path: "c.ts", changeType: "MODIFIED" },
        { path: "d.md", changeType: "DELETED" },
      ],
      diffContents: [{ path: "new/b.md", oldTreeEntry: { path: "old/b.md" } }],
    }),
  );
  expect(files.map((file) => [file.path, file.basePath, file.change])).toEqual([
    ["a.md", "a.md", "MODIFIED"],
    ["new/b.md", "old/b.md", "MODIFIED"],
    ["d.md", "d.md", "REMOVED"],
  ]);
});

it("uses the commits being shown rather than the whole pull request", () => {
  const comparison = {
    fullDiff: { baseOid: "b", headOid: "h" },
    effectiveRange: { baseOid: "x", headOid: "y" },
  };
  expect(parseComparison(route({ comparison }))).toMatchObject({ baseOid: "x", headOid: "y" });
});

it("rejects data it does not understand", () => {
  expect(() => parseComparison({ payload: {} })).toThrow(/unexpected shape/);
});
