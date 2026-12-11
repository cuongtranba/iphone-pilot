import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPilot, fileIssue } from "../src/index.ts";

// Self-reports go through a fake gh on PATH that keeps what would have been filed in $FAKE_GH_DIR.
const fakeBin = join(import.meta.dir, "fixtures", "bin");
const originalPath = process.env.PATH;
const originalSelfReport = process.env.IPHONE_PILOT_SELF_REPORT;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "iphone-pilot-report-"));
  process.env.PATH = `${fakeBin}:${originalPath}`;
  process.env.FAKE_GH_DIR = dir;
  process.env.FAKE_IPH_LOG = join(dir, "iph.log");
  delete process.env.IPHONE_PILOT_SELF_REPORT;
});

afterEach(() => {
  process.env.PATH = originalPath;
  delete process.env.FAKE_GH_DIR;
  delete process.env.FAKE_IPH_LOG;
  delete process.env.FAKE_IPH_READ;
  if (originalSelfReport === undefined) delete process.env.IPHONE_PILOT_SELF_REPORT;
  else process.env.IPHONE_PILOT_SELF_REPORT = originalSelfReport;
  rmSync(dir, { recursive: true, force: true });
});

type Gh = { calls: string[][]; issues: { repo: string; title: string; labels: string[]; body: string }[]; comments: { number: number; body: string }[] };
const github = (): Gh => (existsSync(join(dir, "gh.json")) ? JSON.parse(readFileSync(join(dir, "gh.json"), "utf8")) : { calls: [], issues: [], comments: [] });
const pilot = (selfReport?: boolean) => createPilot({ mode: "iph", stateDir: dir, selfReport });

test("a read failing the same way three times in a row opens one issue with the action history, and a failure that goes on opens no more", async () => {
  const p = pilot(true);
  await p.snapshot();
  await p.type("hunter2-passcode");
  await p.tap("General");
  process.env.FAKE_IPH_READ = "garbage";
  for (let i = 0; i < 5; i++) await expect(p.snapshot()).rejects.toThrow();

  const { issues, comments } = github();
  expect(issues).toHaveLength(1);
  expect(comments).toHaveLength(0);
  const [issue] = issues;
  expect(issue!.repo).toBe("cuongtranba/iphone-pilot");
  expect(issue!.labels).toEqual(["self-report"]);
  expect(issue!.title).toContain("stuck: iph_bad_output");
  expect(issue!.body).toMatch(/\| iph \| type \|  \| done \|/);
  expect(issue!.body).toMatch(/\| iph \| tap \| text \| done \|/);
  expect(issue!.body.match(/\| snapshot \|  \| not_sent \| iph_bad_output \|/g)).toHaveLength(3);
  // The tracker is public: what was typed and what the screen said stay on the Mac.
  expect(issue!.body).not.toContain("hunter2-passcode");
  expect(issue!.body).not.toContain("General");
});

test("failures send nothing to GitHub unless self-report is turned on", async () => {
  const p = pilot();
  process.env.FAKE_IPH_READ = "garbage";
  for (let i = 0; i < 3; i++) await expect(p.snapshot()).rejects.toThrow();
  expect(github().calls).toEqual([]);
});

test("IPHONE_PILOT_SELF_REPORT=1 turns self-report on, and a command that crashes is reported at once with its stack", async () => {
  process.env.IPHONE_PILOT_SELF_REPORT = "1";
  process.env.FAKE_IPH_READ = "no-screen";
  await expect(pilot().snapshot()).rejects.toThrow(TypeError);

  const { issues } = github();
  expect(issues).toHaveLength(1);
  expect(issues[0]!.title).toContain("snapshot crashed: TypeError");
  expect(issues[0]!.body).toContain("iph.ts");
});

test("the same trouble while its issue is still open is added to it as a comment, not filed twice", async () => {
  const draft = { repo: "someone/tool", title: "[self-report] stuck: x", body: "it broke", fingerprint: "stuck:x" };
  const first = await fileIssue(draft);
  const second = await fileIssue({ ...draft, body: "it broke again" });

  expect(first).toMatchObject({ ok: true, action: "created", url: "https://github.com/someone/tool/issues/1" });
  expect(second).toMatchObject({ ok: true, action: "commented" });
  const { issues, comments } = github();
  expect(issues).toHaveLength(1);
  expect(comments).toEqual([{ number: 1, body: expect.stringContaining("it broke again") }]);
});
