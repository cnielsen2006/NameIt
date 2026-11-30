import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import express from "express";
import Anthropic from "@anthropic-ai/sdk";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
// Models offered in the page's drop-down. NAMEIT_MODEL picks the default (and is added if not listed).
const MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
];
const DEFAULT_MODEL = process.env.NAMEIT_MODEL || "claude-opus-5-5";
if (!MODELS.some((m) => m.id === DEFAULT_MODEL)) MODELS.unshift({ id: DEFAULT_MODEL, label: DEFAULT_MODEL });
const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

// How the server reaches Claude:
//   "claude-code" (default): through the Claude Code CLI, using its signed-in
//                            account (a Pro/Max subscription login). No API key.
//   "api":                   the Anthropic API, with ANTHROPIC_API_KEY.
const AUTH = (process.env.NAMEIT_AUTH || "claude-code").toLowerCase();
if (AUTH !== "claude-code" && AUTH !== "api") {
  console.error(`NAMEIT_AUTH must be "claude-code" or "api", not "${AUTH}".`);
  process.exit(1);
}
// A full chart of 60+ items with alternatives takes a few minutes to write out.
const CLAUDE_TIMEOUT_MS = 360_000;

let apiClient;
const getApiClient = () => (apiClient ??= new Anthropic());

/** The Claude Code executable: an explicit override, the npm global install on Windows, or PATH. */
function findClaudeCli() {
  if (process.env.NAMEIT_CLAUDE_PATH) return process.env.NAMEIT_CLAUDE_PATH;
  if (process.platform === "win32" && process.env.APPDATA) {
    // npm installs a .cmd shim, which cannot be spawned without a shell; go to the exe behind it.
    const exe = path.join(
      process.env.APPDATA,
      "npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe",
    );
    if (fs.existsSync(exe)) return exe;
  }
  return "claude";
}

const SYSTEM = `You label photographs for a language-learning flashcard app.

Given an image and a target language, find the distinct, nameable physical things a learner would want vocabulary for, and locate each one.

What to include:
- Concrete objects, animals, people (by generic role: "woman", "child", "cyclist"), furniture, food, vehicles, clothing, plants, and prominent scene elements ("sky", "river", "road") when they occupy a clear region.
- How many depends on the kind of image:
  - A photo or drawing of a scene: aim for the 5 to 40 most clearly visible and useful items. Prefer a clean, confident set over an exhaustive one.
  - A chart, poster, vocabulary sheet, catalogue or labelled diagram that presents a collection of separate items (a chart of animals, a page of fruits, the parts of a bicycle): label every item it shows, however many there are. Work through it systematically, row by row or region by region, and check before answering that none were skipped. There is no upper limit.
- When several of the same thing appear, label the one or two clearest instances, not every one.
- Printed captions next to items (as on a chart) are a reliable guide to what each item is; use them. Box the pictured item itself, not its caption.
- Skip anything you cannot localize with confidence. Do not label text, logos or brand names as objects in their own right.

Naming:
- "english": the everyday singular noun, lowercase, no article ("coffee mug", "traffic light").
- "translation": the natural everyday word in the target language as a native speaker would say it, written in that language's normal script. Include the definite article when the language marks grammatical gender with articles (Spanish "la taza", German "der Hund", French "l'arbre"), since learners need the gender.
- "romanization": for languages not written in Latin script, the standard romanization (pinyin with tone marks, Hepburn romaji, etc.). Otherwise an empty string.
- "alternatives": other words a learner is likely to meet or be taught for the same object in the target language, the kind a course such as Duolingo would also accept. Include, when they exist: the more general term (Spanish "la mesa" for "la mesa de centro"), common synonyms, and widely used regional variants (Spanish "la computadora portátil" in Latin America, "el ordenador portátil" in Spain). Write each like "translation", with its article and its own romanization, and give a "note" of one to three English words on how it differs ("more general", "Latin America", "informal", "Spain"). Give at most four, most useful first. Use an empty list when the main word is the only natural one. Never repeat the main translation, and never invent rare or literal coinages.

Boxes:
- Each box is the tight axis-aligned rectangle around the whole visible extent of that one object.
- The user message states the image's coordinate frame: its width and height. Give every coordinate as an integer in that frame, with x running from 0 at the left edge to the frame width at the right edge, and y from 0 at the top edge to the frame height at the bottom edge. x1,y1 is the top-left corner and x2,y2 the bottom-right.
- Report the frame you measured against in "frame_width" and "frame_height". These must be the same frame every box uses; boxes in one scale and a frame in another put every highlight in the wrong place.

If the image contains nothing nameable, return an empty list.`;

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    frame_width: { type: "integer" },
    frame_height: { type: "integer" },
    objects: {
      type: "array",
      items: {
        type: "object",
        properties: {
          english: { type: "string" },
          translation: { type: "string" },
          romanization: { type: "string" },
          alternatives: {
            type: "array",
            items: {
              type: "object",
              properties: {
                word: { type: "string" },
                romanization: { type: "string" },
                note: { type: "string" },
              },
              required: ["word", "romanization", "note"],
              additionalProperties: false,
            },
          },
          x1: { type: "integer" },
          y1: { type: "integer" },
          x2: { type: "integer" },
          y2: { type: "integer" },
        },
        required: ["english", "translation", "romanization", "alternatives", "x1", "y1", "x2", "y2"],
        additionalProperties: false,
      },
    },
  },
  required: ["frame_width", "frame_height", "objects"],
  additionalProperties: false,
};

/** Pixel size of a JPEG, PNG or GIF from its header, or null when it cannot be read (e.g. WebP). */
function imageSize(base64, mediaType) {
  try {
    // 256 KB of base64 is far more than any header needs.
    const buf = Buffer.from(base64.slice(0, 350_000), "base64");
    if (mediaType === "image/png" && buf.length >= 24) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (mediaType === "image/gif" && buf.length >= 10) {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    if (mediaType === "image/jpeg") {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        // SOF0..SOF15 carry the frame size; C4, C8 and CC are other segment types.
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch {
    // fall through
  }
  return null;
}

/** The frame the boxes are requested in: the image's own pixels, or 0-1000 when its size is unknown. */
function frameFor(input) {
  const size = imageSize(input.image, input.mediaType);
  return size && size.width > 0 && size.height > 0 ? size : { width: 1000, height: 1000 };
}

const userText = (language, frame) =>
  `Target language: ${language}\nImage coordinate frame: ${frame.width} wide by ${frame.height} high.`;

/**
 * Decide which frame the model's boxes are really in. Models occasionally answer in a
 * different scale than asked (0-1000 instead of pixels, or the reverse), which shrinks or
 * stretches every box, so trust the numbers over the instruction.
 */
function resolveFrame(parsed, asked) {
  const maxX = Math.max(0, ...parsed.objects.map((o) => Math.max(o.x1, o.x2)));
  const maxY = Math.max(0, ...parsed.objects.map((o) => Math.max(o.y1, o.y2)));
  const fits = (f) => f && f.width > 0 && f.height > 0 && maxX <= f.width * 1.03 && maxY <= f.height * 1.03;
  const echoed = { width: Number(parsed.frame_width), height: Number(parsed.frame_height) };
  const candidates = [echoed, asked, { width: 1000, height: 1000 }];
  const frame = candidates.find(fits);
  if (frame && (frame.width !== asked.width || frame.height !== asked.height)) {
    console.warn(`Boxes came back in a ${frame.width}x${frame.height} frame, not the ${asked.width}x${asked.height} asked for.`);
  }
  // Nothing fits: the boxes overflow every known frame, so scale to their own extent.
  return frame ?? { width: Math.max(maxX, 1), height: Math.max(maxY, 1) };
}

const clamp01 = (n) => Math.min(1, Math.max(0, n));

/** Up to four distinct alternative words, none repeating the main translation. */
function cleanAlternatives(list, main) {
  const seen = new Set([main.toLowerCase()]);
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    const word = String(a?.word ?? "").trim();
    if (!word || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    out.push({
      word,
      romanization: String(a?.romanization ?? "").trim(),
      note: String(a?.note ?? "").trim().slice(0, 40),
    });
    if (out.length === 4) break;
  }
  return out;
}

/** Model output (corner coordinates in some frame) -> the fractional boxes the front end draws. */
function toClientObjects(parsed, asked) {
  const raw = parsed.objects.filter((o) => o && [o.x1, o.y1, o.x2, o.y2].every(Number.isFinite));
  const frame = resolveFrame({ ...parsed, objects: raw }, asked);
  const out = [];
  for (const o of raw) {
    const left = clamp01(Math.min(o.x1, o.x2) / frame.width);
    const right = clamp01(Math.max(o.x1, o.x2) / frame.width);
    const top = clamp01(Math.min(o.y1, o.y2) / frame.height);
    const bottom = clamp01(Math.max(o.y1, o.y2) / frame.height);
    const w = right - left;
    const h = bottom - top;
    const english = String(o.english ?? "").trim();
    const translation = String(o.translation ?? "").trim();
    if (!english || !translation || w < 0.01 || h < 0.01) continue;
    out.push({
      id: out.length,
      english,
      translation,
      romanization: String(o.romanization ?? "").trim(),
      alternatives: cleanAlternatives(o.alternatives, translation),
      box: { x: left, y: top, w, h },
    });
  }
  return out;
}

/** Label the image through the Claude Code CLI in headless mode, on its signed-in account. */
function analyzeWithClaudeCode({ image, mediaType, language, model }) {
  const frame = frameFor({ image, mediaType });
  const args = [
    "--print",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--model", model,
    "--system-prompt", SYSTEM,
    "--json-schema", JSON.stringify(OUTPUT_SCHEMA),
    "--tools", "", // pure vision question: no file, shell or web access
    "--strict-mcp-config",
    "--no-session-persistence",
  ];
  // Without these the CLI would bill an API key instead of the signed-in account.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  // Debugger hooks meant for this Node process, not for the CLI.
  delete env.NODE_OPTIONS;
  delete env.VSCODE_INSPECTOR_OPTIONS;

  const message = {
    type: "user",
    message: {
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
        { type: "text", text: userText(language, frame) },
      ],
    },
  };

  return new Promise((resolve, reject) => {
    // Run outside the project so no CLAUDE.md or project settings are picked up.
    const child = spawn(findClaudeCli(), args, { cwd: os.tmpdir(), env, windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new HttpError(504, "Claude Code took too long to label this image. Try again."));
    }, CLAUDE_TIMEOUT_MS);

    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
    child.stdin.on("error", () => {}); // the close handler reports the real failure
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(
        err.code === "ENOENT"
          ? new HttpError(
              500,
              "Claude Code was not found. Install it and sign in, or set NAMEIT_CLAUDE_PATH to claude.exe.",
            )
          : err,
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      let result;
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line);
          if (event.type === "result") result = event;
        } catch {
          // not a JSON event line
        }
      }
      if (!result) {
        // Whatever the CLI printed instead of an answer is the best clue to why.
        const said = (stderr.trim() || stdout.trim()).slice(-600) || "no output";
        console.error(`Claude Code exited with code ${code}:`, stderr || stdout);
        return reject(new HttpError(502, `Claude Code exited (code ${code}) without an answer: ${said}`));
      }
      if (result.is_error || result.subtype !== "success") {
        const detail = typeof result.result === "string" && result.result ? result.result : result.subtype;
        console.error("Claude Code:", detail);
        return reject(
          new HttpError(
            502,
            `Claude Code could not label the image: ${detail}. If it is not signed in, run \`claude\` and use /login.`,
          ),
        );
      }
      let parsed = result.structured_output;
      if (!parsed && typeof result.result === "string") {
        try {
          parsed = JSON.parse(result.result);
        } catch {
          // handled below
        }
      }
      if (!parsed || !Array.isArray(parsed.objects)) {
        return reject(new HttpError(502, "The model returned labels in an unreadable format."));
      }
      resolve(toClientObjects(parsed, frame));
    });

    child.stdin.end(JSON.stringify(message) + String.fromCharCode(10));
  });
}

/** Label the image through the Anthropic API, billed to an API key. */
async function analyzeWithApi({ image, mediaType, language, model }) {
  const frame = frameFor({ image, mediaType });
  // Streamed so a long answer (a full chart) is not cut off by the non-streaming time limit.
  const response = await getApiClient().beta.messages.stream({
    model,
    max_tokens: 64000,
    // Claude Haiku 5.5 has no server-side refusal fallback.
    ...(model === "claude-haiku-5-5"
      ? {}
      : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }),
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema: OUTPUT_SCHEMA },
    },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
          { type: "text", text: userText(language, frame) },
        ],
      },
    ],
  }).finalMessage();

  if (response.stop_reason === "refusal") {
    throw new HttpError(422, "The model declined to label this image. Try a different one.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new HttpError(502, "The labelling response was cut off. Try a simpler image.");
  }
  const text = response.content.find((b) => b.type === "text")?.text;
  if (!text) throw new HttpError(502, "The model returned no labels.");

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(502, "The model returned labels in an unreadable format.");
  }
  if (!Array.isArray(parsed.objects)) parsed.objects = [];
  return toClientObjects(parsed, frame);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validate(body) {
  const { image, mediaType, language, model } = body ?? {};
  if (typeof image !== "string" || image.length === 0) {
    throw new HttpError(400, "No image was sent.");
  }
  if (!MEDIA_TYPES.has(mediaType)) {
    throw new HttpError(400, "Unsupported image type. Use JPEG, PNG, WebP or GIF.");
  }
  if (typeof language !== "string") throw new HttpError(400, "Pick a language first.");
  // The language name goes into the prompt, so keep it to a plain name.
  const cleaned = language.replace(/[^\p{L}\p{M} ()'-]/gu, "").trim().slice(0, 60);
  if (!cleaned) throw new HttpError(400, "Pick a language first.");
  if (model !== undefined && !MODELS.some((m) => m.id === model)) {
    throw new HttpError(400, "That model is not available. Pick another from the list.");
  }
  return { image, mediaType, language: cleaned, model: model ?? DEFAULT_MODEL };
}

const app = express();
app.use(express.json({ limit: "15mb" }));
app.use(express.static(path.join(here, "public")));

app.get("/api/models", (_req, res) => {
  res.json({ models: MODELS, default: DEFAULT_MODEL });
});

app.post("/api/analyze", async (req, res) => {
  try {
    const input = validate(req.body);
    const objects = await (AUTH === "api" ? analyzeWithApi(input) : analyzeWithClaudeCode(input));
    res.json({ objects });
  } catch (err) {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
    } else if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      res.status(500).json({
        error:
          "The server has no working Anthropic API credentials. Set ANTHROPIC_API_KEY and restart it.",
      });
    } else if (err instanceof Anthropic.RateLimitError) {
      res.status(429).json({ error: "Rate limited by the Claude API. Wait a moment and try again." });
    } else if (err instanceof Anthropic.BadRequestError) {
      console.error(err);
      res.status(400).json({ error: `The Claude API rejected the request: ${err.message}` });
    } else if (err instanceof Anthropic.APIConnectionError) {
      res.status(502).json({ error: "Could not reach the Claude API. Check your connection." });
    } else if (err instanceof Anthropic.APIError) {
      console.error(err);
      res.status(502).json({ error: `Claude API error (${err.status ?? "unknown"}). Try again.` });
    } else if (err instanceof Anthropic.AnthropicError) {
      // Raised before any request is sent: missing, expired or unreadable credentials.
      console.error(err.message);
      res.status(500).json({
        error:
          "The server has no working Anthropic API credentials. Set ANTHROPIC_API_KEY and restart it.",
      });
    } else {
      console.error(err);
      res.status(500).json({ error: "Something went wrong on the server." });
    }
  }
});

// Body-parser failures (oversized upload, malformed JSON) as JSON, not an HTML page.
app.use((err, _req, res, _next) => {
  const tooBig = err?.type === "entity.too.large";
  res
    .status(tooBig ? 413 : 400)
    .json({ error: tooBig ? "That image is too large to upload." : "Malformed request." });
});

app.listen(PORT, "127.0.0.1", (err) => {
  if (err) {
    console.error(
      err.code === "EADDRINUSE"
        ? `Port ${PORT} is already in use. Is NameIt already running? Stop it, or set PORT to another number.`
        : err,
    );
    process.exit(1);
  }
  console.log(
    AUTH === "api"
      ? "Labelling through the Anthropic API (ANTHROPIC_API_KEY)."
      : `Labelling through Claude Code's signed-in account (${findClaudeCli()}).`,
  );
  console.log(`NameIt is running at http://localhost:${PORT}`);
});
