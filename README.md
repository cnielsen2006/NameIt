# NameIt

Drop in any image, pick a language, and drill the names of the things in it.

NameIt sends the image to Claude, which finds the nameable objects, draws a box around each one, and names it in English and in the language you chose. You then explore the picture by hovering or clicking the boxes, or switch to Drill mode and test yourself at your own pace.

## Run it

Requires Node 20 or later and [Claude Code](https://claude.com/claude-code), signed in to your Claude account.

```
npm install
npm start
```

Then open http://localhost:3000.

### Sign-in

By default NameIt has no API key. It labels images by running the Claude Code command-line tool in headless mode, so requests use whatever account Claude Code is signed in to (for example a Max subscription) and count against that plan's usage limits. To check or change the account, run `claude auth status`, or start `claude` and use `/login`.

To bill an Anthropic API key instead, set `NAMEIT_AUTH=api` and `ANTHROPIC_API_KEY` before starting the server.

## Using it

- **Add an image**: choose a file, drag one onto the page, or paste from the clipboard.
- **Explore**: hover or click a box to see the word in both languages and hear it spoken.
- **Drill**: labels are hidden. Either recall the word for a highlighted object and grade yourself, or get shown a word and click the matching object.

Append `?demo` to the URL to try the interface with canned labels and no API call.

## Settings

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the server listens on (localhost only). |
| `NAMEIT_MODEL` | `claude-opus-5-5` | Claude model used for labelling. |
| `NAMEIT_AUTH` | `claude-code` | `claude-code` uses Claude Code's signed-in account; `api` uses `ANTHROPIC_API_KEY`. |
| `NAMEIT_CLAUDE_PATH` | found automatically | Full path to the Claude Code executable, if it is not found. |

Each image is one Claude request. Images are downscaled in the browser before upload and are not stored by the server.

## Layout

- `server.js`: Express server; `POST /api/analyze` asks Claude (through Claude Code, or the API) and returns `{ objects: [{ id, english, translation, romanization, box: { x, y, w, h } }] }` with box values as fractions of the image size.
- `public/`: the front end (plain HTML, CSS and JavaScript, no build step).
