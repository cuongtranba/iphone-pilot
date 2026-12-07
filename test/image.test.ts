import { beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readImage } from "../src/index.ts";

const root = join(import.meta.dir, "..");
const settingsPng = join(import.meta.dir, "fixtures", "settings.png");
// settings.png (326x720) stored as 720x326 pixels with EXIF orientation 6, so it only reads upright when the tag is honoured.
const rotatedJpg = join(import.meta.dir, "fixtures", "settings-rotated.jpg");

beforeAll(() => {
  if (!existsSync(join(root, "bin", "mirror-helper"))) {
    const built = Bun.spawnSync(["bun", "run", "build:helper"], { cwd: root });
    if (built.exitCode !== 0) throw new Error(`build:helper failed: ${built.stderr.toString()}`);
  }
});

test("reads the text of an image file, with line frames inside the image", async () => {
  const r = await readImage({ path: settingsPng });
  if (!r.ok) throw new Error(r.error.message);
  expect(r.text).toContain("General");
  expect(r.size).toEqual({ w: 326, h: 720 });
  const general = r.lines.find((l) => l.text === "General")!;
  expect(general.frame.x + general.frame.w).toBeLessThanOrEqual(r.size.w);
  expect(general.frame.y + general.frame.h).toBeLessThanOrEqual(r.size.h);
});

test("an EXIF-rotated photo is read upright: portrait size and horizontal lines", async () => {
  const r = await readImage({ path: rotatedJpg });
  if (!r.ok) throw new Error(r.error.message);
  expect(r.size).toEqual({ w: 326, h: 720 });
  const general = r.lines.find((l) => l.text === "General")!;
  expect(general.frame.w).toBeGreaterThan(general.frame.h);
});

test("a file that is not an image is refused as bad_image", async () => {
  const dir = mkdtempSync(join(tmpdir(), "iphone-pilot-image-test-"));
  try {
    const notImage = join(dir, "notes.txt");
    writeFileSync(notImage, "just words");
    const r = await readImage({ path: notImage });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("bad_image");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a language Vision does not know is refused with the supported list", async () => {
  const r = await readImage({ path: settingsPng }, { languages: ["xx"] });
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.error.code).toBe("unsupported_language");
    expect(r.error.supported).toContain("en-US");
  }
});

test("a helper built before read-image existed is reported as outdated with the rebuild command", async () => {
  const dir = mkdtempSync(join(tmpdir(), "iphone-pilot-image-test-"));
  const original = process.env.IPHONE_PILOT_HELPER;
  try {
    // What an old bin/mirror-helper does with a subcommand it does not know.
    const old = join(dir, "mirror-helper");
    writeFileSync(old, '#!/bin/sh\necho "mirror-helper: unknown subcommand $1" >&2\nexit 64\n');
    chmodSync(old, 0o755);
    process.env.IPHONE_PILOT_HELPER = old;
    const r = await readImage({ path: settingsPng });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: "helper_outdated", user_action: "run: bun run build:helper" });
  } finally {
    if (original === undefined) delete process.env.IPHONE_PILOT_HELPER;
    else process.env.IPHONE_PILOT_HELPER = original;
    rmSync(dir, { recursive: true, force: true });
  }
});
