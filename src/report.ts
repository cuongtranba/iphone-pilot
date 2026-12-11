import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Mode } from "./model.ts";

/** Where iphone-pilot files its own reports unless IPHONE_PILOT_REPORT_REPO names another repository. */
export const REPORT_REPO = "cuongtranba/iphone-pilot";
/** Every self-filed issue carries this label; an open one is where the same trouble is added again. */
export const SELF_REPORT_LABEL = "self-report";

export interface IssueDraft {
  /** owner/name on GitHub. */
  repo: string;
  title: string;
  body: string;
  /**
   * Names the trouble, not the occurrence: an open issue whose body carries the same fingerprint gets
   * the body as a comment instead of a second issue.
   */
  fingerprint: string;
}

export type Filed = { ok: true; action: "created" | "commented"; url: string } | { ok: false; error: string };

const marker = (fingerprint: string) => `<!-- self-report: ${fingerprint} -->`;
const GH_TIMEOUT_MS = 30_000;

/**
 * Files a draft on GitHub with the gh CLI, under the account gh is logged in to: a comment on the open
 * self-report issue with the same fingerprint, or else a new issue. Never throws; a failure (gh missing,
 * not logged in, offline) comes back as {ok: false}.
 */
export async function fileIssue(draft: IssueDraft): Promise<Filed> {
  const gh = Bun.which("gh", { PATH: process.env.PATH ?? "" });
  if (!gh) return { ok: false, error: "the gh command is not installed (https://cli.github.com)" };
  const run = async (args: string[], input?: string) => {
    const proc = Bun.spawn([gh, ...args], { stdin: input === undefined ? "ignore" : new Blob([input]), stdout: "pipe", stderr: "pipe", env: process.env });
    const timer = setTimeout(() => proc.kill(), GH_TIMEOUT_MS);
    const [out, err, exit] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    clearTimeout(timer);
    return { out: out.trim(), err: err.trim(), exit };
  };
  try {
    // --force makes this idempotent: it creates the label or leaves the existing one as it is.
    await run(["label", "create", SELF_REPORT_LABEL, "-R", draft.repo, "--color", "B60205", "--description", "Filed by the tool itself when it failed or got stuck", "--force"]);
    const list = await run(["issue", "list", "-R", draft.repo, "--state", "open", "--label", SELF_REPORT_LABEL, "--limit", "200", "--json", "number,body"]);
    if (list.exit !== 0) return { ok: false, error: `gh issue list: ${list.err || list.out}` };
    const open = (JSON.parse(list.out) as { number: number; body: string }[]).find((i) => i.body.includes(marker(draft.fingerprint)));
    const body = `${draft.body}\n\n${marker(draft.fingerprint)}\n`;
    const done = open
      ? await run(["issue", "comment", String(open.number), "-R", draft.repo, "--body-file", "-"], body)
      : await run(["issue", "create", "-R", draft.repo, "--title", draft.title, "--label", SELF_REPORT_LABEL, "--body-file", "-"], body);
    if (done.exit !== 0) return { ok: false, error: `gh issue ${open ? "comment" : "create"}: ${done.err || done.out}` };
    return { ok: true, action: open ? "commented" : "created", url: done.out.split("\n").pop() ?? "" };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * One pilot action as the journal keeps it. Only the kind of target is kept, never a label, a ref's
 * text or typed text: the journal goes into reports on a public tracker.
 */
export interface JournalEntry {
  at: string;
  action: string;
  target?: "ref" | "text" | "point";
  mode?: Mode;
  outcome: "done" | "not_sent" | "unknown" | "crashed";
  code?: string;
  ms: number;
}

/** Codes that mean the caller asked for something not on screen, or the Mac or phone needs the user: not a fault of the tool. */
const NOT_A_FAULT = new Set([
  "stale_ref",
  "not_found",
  "ambiguous",
  "unknown_key",
  "read_only_image",
  "not_ready",
  "iph_missing",
  "helper_missing",
  "helper_outdated",
  "mirror_not_running",
  "mirror_hidden",
  "mirror_disconnected",
  "mirror_not_front",
  "mirror_covered",
  "capture_failed",
]);
/** The same fault this many times in a row means the pilot is stuck, not unlucky. */
const STUCK_AFTER = 3;
/** One report per trouble in this window, so a caller polling a stuck phone does not comment every few seconds. */
const COOLDOWN_MS = 6 * 3_600_000;
const KEEP = 200;
const SHOW = 30;

export interface JournalOptions {
  dir: string;
  /** File GitHub issues for crashes and stuck runs. */
  selfReport: boolean;
  repo?: string;
}

/** Appends every action to <dir>/history.jsonl and, when asked to, reports crashes and stuck runs from it. */
export function createJournal(opts: JournalOptions) {
  const path = join(opts.dir, "history.jsonl");
  const reportedPath = join(opts.dir, "reported.json");

  const read = (): JournalEntry[] => {
    try {
      return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as JournalEntry);
    } catch {
      return [];
    }
  };

  async function record(entry: JournalEntry, error?: unknown): Promise<void> {
    // The journal and the report serve the user; neither may break the command they describe.
    try {
      mkdirSync(opts.dir, { recursive: true });
      appendFileSync(path, JSON.stringify(entry) + "\n");
      let entries = read();
      if (entries.length > 2 * KEEP) {
        entries = entries.slice(-KEEP);
        writeFileSync(path, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
      }
      if (!opts.selfReport) return;
      const draft = troubleReport(entries, error, opts.repo ?? process.env.IPHONE_PILOT_REPORT_REPO ?? REPORT_REPO);
      if (!draft) return;
      let reported: Record<string, string> = {};
      try {
        reported = JSON.parse(readFileSync(reportedPath, "utf8"));
      } catch {}
      const last = reported[draft.fingerprint];
      if (last && Date.now() - new Date(last).getTime() < COOLDOWN_MS) return;
      const filed = await fileIssue(draft);
      if (!filed.ok) return void console.error(`iphone-pilot: could not file a self-report: ${filed.error}`);
      reported[draft.fingerprint] = entry.at;
      writeFileSync(reportedPath, JSON.stringify(reported));
      console.error(`iphone-pilot: self-report ${filed.action}: ${filed.url}`);
    } catch {}
  }

  return {
    /** Runs one pilot action, records how it ended and lets its result or error through unchanged. */
    async track<T>(action: string, target: JournalEntry["target"], mode: () => Mode | undefined, fn: () => Promise<T>): Promise<T> {
      const start = Date.now();
      const entry = (outcome: JournalEntry["outcome"], code?: string): JournalEntry => ({
        at: new Date().toISOString(),
        action,
        ...(target ? { target } : {}),
        ...(mode() ? { mode: mode() } : {}),
        outcome,
        ...(code ? { code } : {}),
        ms: Date.now() - start,
      });
      try {
        const result = await fn();
        const o = result as { outcome?: JournalEntry["outcome"]; ready?: boolean; error?: { code?: string } };
        if (action === "doctor") await record(entry(o.ready ? "done" : "not_sent", o.ready ? undefined : "not_ready"));
        else await record(entry(o.outcome ?? "done", o.error?.code));
        return result;
      } catch (e) {
        // A ReadError carries the not_sent outcome of a failed read; anything else is a crash.
        const outcome = (e as { outcome?: { outcome?: JournalEntry["outcome"]; error?: { code?: string } } }).outcome;
        if (outcome?.outcome) await record(entry(outcome.outcome, outcome.error?.code));
        else await record(entry("crashed", (e as Error)?.name ?? "Error"), e);
        throw e;
      }
    },
  };
}

const ROOT = join(import.meta.dir, "..");
/** Paths are shown from the package root, and quoted values (labels, typed text) are dropped. */
const scrub = (text: string) => text.replaceAll(ROOT, "iphone-pilot").replaceAll(homedir(), "~").replace(/"[^"\n]*"/g, '"…"');

/** The issue to file for the journal as it stands after its last entry, or undefined when nothing is wrong. */
function troubleReport(entries: JournalEntry[], error: unknown, repo: string): IssueDraft | undefined {
  const last = entries.at(-1);
  if (!last || last.outcome === "done" || !last.code || NOT_A_FAULT.has(last.code)) return undefined;
  let what: string;
  let fingerprint: string;
  let title: string;
  const details: string[] = [];
  if (last.outcome === "crashed") {
    const err = error instanceof Error ? error : new Error(String(error));
    const frames = (err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).map((l) => scrub(l.trim()));
    const message = scrub(err.message).slice(0, 300);
    // The first frame names where it broke; its folder differs per install and its line moves with every edit,
    // so the fingerprint keeps only the function and file name.
    const where = /^at (?:async )?(?:(\S+) \()?(?:.*\/)?([^/:()]+):\d+/.exec(frames[0] ?? "");
    fingerprint = `crashed:${last.action}:${err.name}${where ? `:${where[1] ?? "?"}@${where[2]}` : ""}`;
    title = `[self-report] ${last.action} crashed: ${err.name}: ${message.slice(0, 120)}`;
    what = `\`${last.action}\` threw \`${err.name}\` instead of returning an outcome.`;
    details.push("**Error**", "", "```text", `${err.name}: ${message}`, ...frames.slice(0, 12), "```");
  } else {
    let streak = 0;
    for (let i = entries.length - 1; i >= 0 && entries[i]!.code === last.code && entries[i]!.outcome !== "done"; i--) streak++;
    // Exactly at the threshold: a trouble that goes on is one report, not one per call.
    if (streak !== STUCK_AFTER) return undefined;
    fingerprint = `stuck:${last.code}`;
    title = `[self-report] stuck: ${last.code} ${STUCK_AFTER} times in a row (last: ${last.action})`;
    what = `The last ${STUCK_AFTER} actions all failed with \`${last.code}\` (outcome \`${last.outcome}\`).`;
  }
  const cell = (v: unknown) => (v === undefined ? "" : String(v));
  const rows = entries
    .slice(-SHOW)
    .map((e) => `| ${e.at.slice(11, 19)} | ${cell(e.mode)} | ${e.action} | ${cell(e.target)} | ${e.outcome} | ${cell(e.code)} | ${e.ms} |`);
  const body = [
    `iphone-pilot filed this itself. ${what}`,
    "",
    ...(details.length ? [...details, ""] : []),
    `**Recent actions** (UTC, newest last; the journal keeps no screen text, labels or typed text)`,
    "",
    "| time | mode | action | target | outcome | code | ms |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    "",
    `**Environment:** ${environment()}`,
  ].join("\n");
  return { repo, title, body, fingerprint };
}

function environment(): string {
  const root = ROOT;
  let version = "?";
  try {
    version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;
  } catch {}
  const sh = (cmd: string[]) => {
    try {
      const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "ignore" });
      return r.exitCode === 0 ? r.stdout.toString().trim() : undefined;
    } catch {
      return undefined;
    }
  };
  const commit = sh(["git", "-C", root, "rev-parse", "--short", "HEAD"]);
  const macos = sh(["sw_vers", "-productVersion"]);
  return [`iphone-pilot ${version}${commit ? ` (${commit})` : ""}`, `macOS ${macos ?? "?"}`, `Bun ${Bun.version}`].join(", ");
}
