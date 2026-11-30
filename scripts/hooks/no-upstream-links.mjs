#!/usr/bin/env node
// Claude Code PreToolUse hook (Bash): refuses GitHub writes from our repos that would link to an
// upstream CircuitJS issue or pull request.
//
// When an issue, PR, comment or pushed commit in any other repository links to
// pfalstad/circuitjs1#N, GitHub adds "<user> mentioned this" to N's timeline, and the entry stays
// even after the link is edited out; only deleting the referencing issue removes it. Our
// preparatory issues are not meant to show up upstream, so upstream references are written as
// inline code (`pfalstad/circuitjs1#453`), which GitHub doesn't link.
//
// Checked: gh issue/pr create, edit, comment, review and merge, and gh api writes (the command
// line, heredocs included, and any --body-file / -F / --input file), plus `git commit` messages
// in this repository (not in the circuitjs submodule, whose commits go upstream anyway), where
// GitHub links references even inside backticks: commits must not name upstream issues at all. Writes
// to pfalstad/circuitjs1 itself (-R pfalstad/circuitjs1, or a gh api path under it) are allowed.
// Text inside code spans and fenced code blocks is ignored.
//
// Exit 2 with a message on stderr blocks the command and tells Claude why.

import { readFileSync, realpathSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

export const UPSTREAM = "pfalstad/circuitjs1";

const LINKABLE = [
    /\bpfalstad\/circuitjs1#\d+/gi,
    /github\.com\/pfalstad\/circuitjs1\/(?:issues|pull|discussions)\/\d+/gi,
];

// Removes fenced code blocks and inline code spans, which GitHub doesn't link.
export function stripCode(text) {
    return text
        .replace(/^ *(```+|~~~+)[^\n]*\n[\s\S]*?^ *\1[^\S\n]*$/gm, "")
        .replace(/(`+)[\s\S]*?\1/g, "");
}

export function linkableRefs(text, { markdown = true } = {}) {
    const plain = markdown ? stripCode(text) : text;
    return LINKABLE.flatMap(re => plain.match(re) ?? []);
}

const GH_WRITE = /\bgh\s+(?:issue\s+(?:create|edit|comment)|pr\s+(?:create|edit|comment|review|merge))\b/;
const GH_API = /\bgh\s+api\b/;
const GH_API_WRITE = /(?:-X|--method)[=\s]*["']?(?:POST|PATCH|PUT)\b|\s(?:-f|-F|--field|--raw-field|--input)[=\s]/i;
const GIT_COMMIT = /\bgit\s+commit\b/;

// Files whose content becomes the written text: --body-file F, -F F (gh issue/pr), --input F
// and -F name=@F (gh api). "-" is stdin, i.e. a heredoc that is part of the command line.
function bodyFiles(command) {
    const files = [];
    const re = /(?:^|\s)(?:--body-file|--input|-F)[=\s]+("[^"]*"|'[^']*'|\S+)/g;
    for (const m of command.matchAll(re)) {
        let f = m[1].replace(/^["']|["']$/g, "");
        const at = f.indexOf("=@");
        if (at >= 0) f = f.slice(at + 2);
        else if (f.includes("=")) continue;          // -F name=value: the value is on the command line
        if (f !== "-" && f !== "") files.push(f);
    }
    return files;
}

function targetsUpstream(command) {
    return /(?:-R|--repo)[=\s]+["']?(?:https:\/\/github\.com\/)?pfalstad\/circuitjs1(?:\.git)?["']?(?:\s|$)/i.test(command)
        || /\brepos\/pfalstad\/circuitjs1\//i.test(command);
}

function inside(dir, root) {
    const rel = relative(root, dir);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

// Returns the linkable upstream references the command would publish (empty: let it run).
export function check(command, { cwd = process.cwd(), projectDir = cwd, read = f => readFileSync(f, "utf8") } = {}) {
    let commit = false;
    let applies = GH_WRITE.test(command) || (GH_API.test(command) && GH_API_WRITE.test(command));
    if (applies && targetsUpstream(command)) return [];
    if (!applies && GIT_COMMIT.test(command) && !/\bgit\s+-C\b/.test(command)) {
        let dir = cwd;
        try { dir = realpathSync(cwd); projectDir = realpathSync(projectDir); } catch {}
        applies = commit = inside(dir, projectDir) && !inside(dir, resolve(projectDir, "circuitjs"));
    }
    if (!applies) return [];

    let text = command;
    for (const f of bodyFiles(command)) {
        try { text += "\n" + read(resolve(cwd, f)); } catch {}
    }
    // commit messages aren't Markdown: GitHub links references in them even inside backticks
    return [...new Set(linkableRefs(text, { markdown: !commit }))];
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
    let input;
    try { input = JSON.parse(readFileSync(0, "utf8")); } catch { process.exit(0); }
    const command = input?.tool_input?.command;
    if (typeof command !== "string") process.exit(0);
    const refs = check(command, { cwd: input.cwd ?? process.cwd(), projectDir: process.env.CLAUDE_PROJECT_DIR ?? input.cwd });
    if (refs.length) {
        process.stderr.write(
            `Blocked: this would link to upstream ${refs.join(", ")}. GitHub would add a permanent ` +
            `"mentioned this" entry to the upstream timeline, which can't be edited away. Write upstream ` +
            "references as inline code instead, e.g. `pfalstad/circuitjs1#453`. Writing to the upstream " +
            "repository itself is fine: name it with -R pfalstad/circuitjs1.\n");
        process.exit(2);
    }
}
