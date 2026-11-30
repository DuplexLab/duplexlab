import { test, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore: plain ES module, no type declarations
import { check } from "../scripts/hooks/no-upstream-links.mjs";

// scripts/hooks/no-upstream-links.mjs: the Claude Code hook that keeps our issues, PRs and
// commits from linking to upstream CircuitJS issues (which would leave a permanent
// "mentioned this" in the upstream timeline).

const ROOT = process.cwd();
const ref = "pfalstad/circuitjs1#453";
const url = "https://github.com/pfalstad/circuitjs1/pull/454";

test("finds linkable upstream references in gh writes to our repos", () => {
  const cases: [string, string[]][] = [
    [`gh issue comment 9 -R DuplexLab/circuitjs1 --body "Offered upstream: ${url}"`, ["github.com/pfalstad/circuitjs1/pull/454"]],
    [`gh issue create -R DuplexLab/circuitjs1 --title T --body "see ${ref} and ${ref}"`, [ref]],
    [`gh pr create --title T --body-file - <<'EOF'\nTracks [the PR](${url}).\nEOF`, ["github.com/pfalstad/circuitjs1/pull/454"]],
    [`gh pr edit 6 --body "PFALSTAD/CircuitJS1#12"`, ["PFALSTAD/CircuitJS1#12"]],
    [`gh api -X PATCH repos/DuplexLab/circuitjs1/issues/9 -f body="${ref}"`, [ref]],
    [`gh api repos/DuplexLab/circuitjs1/issues/9/comments -f body='${url}'`, ["github.com/pfalstad/circuitjs1/pull/454"]],
  ];
  for (const [command, refs] of cases) expect(check(command, { cwd: ROOT, projectDir: ROOT }), command).toEqual(refs);
});

test("lets through code, upstream's own repo, reads and other commands", () => {
  const allowed = [
    `gh issue comment 9 -R DuplexLab/circuitjs1 --body "Offered upstream as \`${ref}\`."`,
    `gh issue comment 9 --body-file - <<'EOF'\n\`\`\`\n${url}\n\`\`\`\nEOF`,
    `gh pr comment 456 -R pfalstad/circuitjs1 --body "Builds on ${ref}"`,
    `gh pr edit 455 --repo https://github.com/pfalstad/circuitjs1 --body "after ${url}"`,
    `gh api -X PATCH repos/pfalstad/circuitjs1/pulls/454 -f body="${ref}"`,
    `gh api repos/pfalstad/circuitjs1/issues/456/timeline`,            // a read
    `gh pr view 456 -R pfalstad/circuitjs1`,
    `echo ${ref}`,
    `git log --grep ${ref}`,
  ];
  for (const command of allowed) expect(check(command, { cwd: ROOT, projectDir: ROOT }), command).toEqual([]);
});

test("reads the text from body files", () => {
  const dir = mkdtempSync(join(tmpdir(), "hook-"));
  writeFileSync(join(dir, "bad.md"), `Offered upstream: ${url}\n`);
  writeFileSync(join(dir, "good.md"), `Offered upstream: \`${url}\`\n`);
  const opts = { cwd: dir, projectDir: ROOT };
  expect(check("gh issue edit 9 --body-file bad.md", opts)).toEqual(["github.com/pfalstad/circuitjs1/pull/454"]);
  expect(check("gh issue create -t T -F bad.md", opts)).toEqual(["github.com/pfalstad/circuitjs1/pull/454"]);
  expect(check(`gh api repos/DuplexLab/circuitjs1/issues -F body=@${join(dir, "bad.md")}`, opts)).toHaveLength(1);
  expect(check("gh issue edit 9 --body-file good.md", opts)).toEqual([]);
});

test("commit messages here can't name upstream issues, not even as code; the submodule's can", () => {
  expect(check(`git commit -m "Offered as ${ref}"`, { cwd: ROOT, projectDir: ROOT })).toEqual([ref]);
  // GitHub links references in commit messages even inside backticks
  expect(check(`git commit -F - <<'EOF'\nOffered as \`${ref}\`\nEOF`, { cwd: ROOT, projectDir: ROOT })).toEqual([ref]);
  expect(check(`git commit -m "Offered as ${ref}"`, { cwd: join(ROOT, "circuitjs"), projectDir: ROOT })).toEqual([]);
  expect(check(`git -C circuitjs commit -m "Fixes ${url}"`, { cwd: ROOT, projectDir: ROOT })).toEqual([]);
});

test("as a hook: exit 2 with the reason on stderr blocks, exit 0 lets through", () => {
  const run = (command: string) => spawnSync("node", ["scripts/hooks/no-upstream-links.mjs"], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: ROOT }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT }, encoding: "utf8",
  });
  const blocked = run(`gh issue comment 9 --body "Offered: ${ref}"`);
  expect(blocked.status).toBe(2);
  expect(blocked.stderr).toContain(ref);
  expect(blocked.stderr).toContain("inline code");
  expect(run(`gh issue comment 9 --body "Offered: \`${ref}\`"`).status).toBe(0);
  expect(run("ls").status).toBe(0);
  expect(spawnSync("node", ["scripts/hooks/no-upstream-links.mjs"], { input: "not json" }).status).toBe(0);
});
