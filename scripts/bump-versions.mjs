#!/usr/bin/env node
/**
 * Bumps the version of every runner (source) in src/sources/<name>/info.ts.
 *
 * Versions are `major.minor` with a single-digit minor (2.0, 1.9, ...): the
 * catalog format does not accept two-digit minors like 1.10. A bump therefore
 * increments the minor, and X.9 rolls over to (X+1).0.
 *
 * Usage:
 *   node scripts/bump-versions.mjs            # bump every runner by one
 *   node scripts/bump-versions.mjs --dry-run  # show what would change
 *   node scripts/bump-versions.mjs --set 2.0  # set every runner to one version
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const sourcesDir = path.join(root, "src", "sources");

// Case-sensitive and anchored: ignores minSupportedAppVersion and comments.
const VERSION_RE = /^(\s*)version:\s*(\d+)\.(\d+)(\s*,?)/m;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const changedOnly = args.includes("--changed");
const setIndex = args.findIndex((arg) => arg === "--set" || arg === "--to");
const target = setIndex >= 0 ? args[setIndex + 1] : undefined;

if (setIndex >= 0 && !target) {
  console.error("--set requires a version, e.g. --set 2.0");
  process.exit(1);
}

const parsedTarget = target ? /^(\d+)\.(\d)$/.exec(target) : null;
if (target && !parsedTarget) {
  console.error(
    `Invalid version "${target}": use major.minor with a single-digit minor (e.g. 2.0, 1.9).`
  );
  process.exit(1);
}

function nextVersion(major, minor) {
  if (minor >= 9) return { major: major + 1, minor: 0 };
  return { major, minor: minor + 1 };
}

/** Source directories with uncommitted changes, when --changed is passed. */
function changedSources() {
  const output = execSync("git status --porcelain -- src/sources", {
    cwd: root,
    encoding: "utf8",
  });
  const names = new Set();
  for (const line of output.split(/\r?\n/)) {
    const match = /\ssrc\/sources\/([^/]+)\//.exec(line);
    if (match) names.add(match[1]);
  }
  return names;
}

const only = changedOnly ? changedSources() : null;
const entries = (await readdir(sourcesDir, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((name) => !only || only.has(name))
  .sort();

const changes = [];
for (const name of entries) {
  const file = path.join(sourcesDir, name, "info.ts");
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch {
    continue; // No info.ts: nothing to bump.
  }

  const match = VERSION_RE.exec(text);
  if (!match) {
    console.warn(`  skip ${name}: no version field in info.ts`);
    continue;
  }

  const [, indent, majorText, minorText, tail] = match;
  const major = Number(majorText);
  const minor = Number(minorText);
  if (minor > 9) {
    console.error(`  ${name}: version ${major}.${minor} has a two-digit minor; fix it by hand first.`);
    process.exitCode = 1;
    continue;
  }

  const next = parsedTarget
    ? { major: Number(parsedTarget[1]), minor: Number(parsedTarget[2]) }
    : nextVersion(major, minor);
  const before = `${major}.${minor}`;
  const after = `${next.major}.${next.minor}`;
  if (before === after) continue;

  const updated = text.replace(
    VERSION_RE,
    `${indent}version: ${after}${tail}`
  );
  if (!dryRun) await writeFile(file, updated);
  changes.push(`${name}: ${before} -> ${after}`);
}

console.log(`${dryRun ? "[dry run] " : ""}${changes.length} runner(s) bumped:`);
for (const change of changes) console.log(`  ${change}`);
