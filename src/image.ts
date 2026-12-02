import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILD, helperPath } from "./drivers/ocr.ts";
import type { Frame } from "./model.ts";
import { readingOrder } from "./order.ts";

export interface ImageLine {
  text: string;
  confidence: number;
  /** Upright pixels of the image, origin top-left. */
  frame: Frame;
}

export type ImageText =
  | { ok: true; text: string; lines: ImageLine[]; size: { w: number; h: number }; languages: string[]; ms: number }
  | { ok: false; error: { code: string; message: string; user_action?: string; supported?: string[] } };

const MAX_BYTES = 20 * 1024 * 1024;

const fail = (code: string, message: string, extra: { user_action?: string } = {}): ImageText => ({ ok: false, error: { code, message, ...extra } });

/**
 * Text of an image on this Mac, read by Apple Vision. Give a file `path` or base64 `data` (optionally a
 * data: URL). Languages: `opts.languages`, else IPHONE_PILOT_OCR_LANGUAGES, else detected automatically.
 */
export async function readImage(input: { path?: string; data?: string }, opts: { languages?: string[] } = {}): Promise<ImageText> {
  if ((input.path === undefined) === (input.data === undefined)) return fail("bad_input", "give exactly one of path or data");
  const bin = helperPath();
  if (!existsSync(bin)) return fail("helper_missing", `the Swift helper is not built (${bin})`, { user_action: BUILD });

  const env = process.env.IPHONE_PILOT_OCR_LANGUAGES?.split(",").map((s) => s.trim()).filter(Boolean);
  const languages = opts.languages?.length ? opts.languages : env?.length ? env : [];

  let dir: string | undefined;
  try {
    let path = input.path;
    if (input.data !== undefined) {
      const bytes = Buffer.from(input.data.replace(/^data:[^,]*;base64,/, ""), "base64");
      if (bytes.length > MAX_BYTES) return fail("image_too_large", `the image is over ${MAX_BYTES / 1024 / 1024} MB`);
      dir = mkdtempSync(join(tmpdir(), "iphone-pilot-image-"));
      path = join(dir, "image");
      writeFileSync(path, bytes);
    }
    const proc = Bun.spawn([bin, "ocr-image", path!, languages.join(",") || "auto"], { stdout: "pipe", stderr: "pipe", env: process.env });
    const [out, err, exit] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    let json: Record<string, any>;
    try {
      json = JSON.parse(out);
    } catch {
      // 64 is a usage error: a helper built before ocr-image existed does not know the subcommand.
      if (exit === 64) return fail("helper_outdated", `the Swift helper (${bin}) predates read-image: ${err.trim()}`, { user_action: BUILD });
      return fail("helper_crashed", `mirror-helper ocr-image exited ${exit}: ${err.trim() || "no output"}`);
    }
    if (json.ok !== true) return { ok: false, error: json.error ?? { code: "ocr_failed", message: "ocr failed" } };
    const lines = readingOrder((json.lines as ImageLine[]).filter((l) => l.text.trim() !== ""));
    return { ok: true, text: lines.map((l) => l.text).join("\n"), lines, size: json.size, languages: json.languages, ms: json.ms };
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}
