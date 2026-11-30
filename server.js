import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import express from "express";
import Anthropic from "@anthropic-ai/sdk";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const MODEL = process.env.NAMEIT_MODEL || "claude-opus-5-5";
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
const CLAUDE_TIMEOUT_MS = 180_000;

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
- Aim for the 5 to 25 most clearly visible and useful items. Prefer a clean, confident set over an exhaustive one.
- When several of the same thing appear, label the one or two clearest instances, not every one.
- Skip anything you cannot localize with confidence, and skip text, logos and brand names.

Naming:
- "english": the everyday singular noun, lowercase, no article ("coffee mug", "traffic light").
- "translation": the natural everyday word in the target language as a native speaker would say it, written in that language's normal script. Include the definite article when the language marks grammatical gender with articles (Spanish "la taza", German "der Hund", French "l'arbre"), since learners need the gender.
- "romanization": for languages not written in Latin script, the standard romanization (pinyin with tone marks, Hepburn romaji, etc.). Otherwise an empty string.

Boxes:
- Each box is the tight axis-aligned rectangle around the whole visible extent of that one object.
- Coordinates are integers from 0 to 1000, normalized to the image: x runs left (0) to right (1000), y runs top (0) to bottom (1000). x1,y1 is the top-left corner and x2,y2 the bottom-right.

If the image contains nothing nameable, return an empty list.`;

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    objects: {
      type: "array",
      items: {
        type: "object",
        properties: {
          english: { type: "string" },
          translation: { type: "string" },
          romanization: { type: "string" },
          x1: { type: "integer" },
          y1: { type: "integer" },
          x2: { type: "integer" },
          y2: { type: "integer" },
        },
        required: ["english", "translation", "romanization", "x1", "y1", "x2", "y2"],
        additionalProperties: false,
      },
    },
  },
  required: ["objects"],
  additionalProperties: false,
};

const clamp01 = (n) => Math.min(1, Math.max(0, n));

/** Model output (0-1000 corner coordinates) -> the shape the front end draws. */
function toClientObjects(raw) {
  const out = [];
  for (const o of raw) {
    const left = clamp01(Math.min(o.x1, o.x2) / 1000);
    const right = clamp01(Math.max(o.x1, o.x2) / 1000);
    const top = clamp01(Math.min(o.y1, o.y2) / 1000);
    const bottom = clamp01(Math.max(o.y1, o.y2) / 1000);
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
      box: { x: left, y: top, w, h },
    });
  }
  return out;
}

/** Label the image through the Claude Code CLI in headless mode, on its signed-in account. */
function analyzeWithClaudeCode({ image, mediaType, language }) {
  const args = [
    "--print",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--model", MODEL,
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
        { type: "text", text: `Target language: ${language}` },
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
      resolve(toClientObjects(parsed.objects));
    });

    child.stdin.end(JSON.stringify(message) + String.fromCharCode(10));
  });
}

/** Label the image through the Anthropic API, billed to an API key. */
async function analyzeWithApi({ image, mediaType, language }) {
  const response = await getApiClient().beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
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
          { type: "text", text: `Target language: ${language}` },
        ],
      },
    ],
  });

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
  return toClientObjects(Array.isArray(parsed.objects) ? parsed.objects : []);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validate(body) {
  const { image, mediaType, language } = body ?? {};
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
  return { image, mediaType, language: cleaned };
}

const app = express();
app.use(express.json({ limit: "15mb" }));
app.use(express.static(path.join(here, "public")));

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
