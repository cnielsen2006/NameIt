# NameIt

**Point at any picture and learn the names of the things in it, in another language.**

Drop in a photo, pick a language, and NameIt asks Claude to find every nameable object, draw a box around it, and name it in English and in your target language. Hover the picture to learn the words, then switch to Drill mode and test yourself at your own pace.

![Exploring a room in Spanish: the cat is pinned in the side card while hovering the mug shows "la taza"](docs/screenshots/explore.png)

## Features

- **Any image.** Choose a file, drag one onto the page, or paste from the clipboard.
- **25 languages plus any other.** Pick from the list or type a language name. Words in languages with grammatical gender come with their article ("la taza", "der Hund"), and non-Latin scripts get a romanization (猫 *neko*).
- **Alternatives you'll also see.** Each word comes with up to four other accepted words, the kind a course like Duolingo also uses: the more general term ("la mesa" for "la mesa de centro"), common synonyms, and regional variants ("la nevera" in Spain, "la heladera" in Argentina). The speaker button reads the word and all its alternatives in turn; click a single alternative to hear just that one.
- **Explore mode.** Hover a box to see both words; click to pin it and hear it spoken.
- **Drill mode, self-paced.** Two directions:
  - *Object → word*: a box is highlighted, you recall the word, reveal it, and grade yourself **Again** or **Got it**.
  - *Word → object*: you're shown a word and click the matching object.
- **Answer aloud.** In *Object → word*, turn on **Answer aloud** and just say the word. Say it right and NameIt marks it known and moves to the next object. Say it wrong and it shows what it heard and listens again. The main word or any alternative counts, with or without the article ("taza" for "la taza").
- **Pronunciation with real voices.** Words are read by a voice trained for that language, never by an English voice guessing at foreign spelling. You can choose the voice and speed.
- **Remembers your work.** Your last 12 images are kept in the browser, along with the labels for every language and model you've used and your drill progress. Reopening one is instant and costs no new request.
- **Your choice of model.** Claude Opus 5.5 by default; Sonnet 5.5, Haiku 5.5 and Fable 5.2 are a drop-down away.
- **Zoom and pan.** Scroll, pinch or use the + and − buttons to zoom up to 6×, drag to move around, and use the mini-map to jump. Boxes stay sharp and aligned at any zoom, and in Drill the view follows the object being asked about.
- **Traced highlights.** Each object is outlined along its own shape, like a lasso, not a rectangle, so overlapping objects are easy to tell apart and pick. Switch back to rectangles in Settings if you prefer, and turn the outline and fill down until they barely show, or up for busy photos.
- Works on narrow screens, follows your light or dark theme, and can be driven from the keyboard.

| Drill: recall the word, then grade yourself | Japanese, with romanization |
|---|---|
| ![Drill mode with "el portátil" revealed, 4 of 21 words known](docs/screenshots/drill.png) | ![The same room labelled in Japanese, hovering 猫 neko](docs/screenshots/japanese.png) |

| Highlight and voice settings | On a phone |
|---|---|
| ![Settings panel with outline, fill, voice and speed controls](docs/screenshots/settings.png) | <img src="docs/screenshots/phone.png" alt="NameIt on a 390-pixel-wide phone screen" width="260"> |

## Getting started

You need [Node.js](https://nodejs.org/) 20 or later and one way to reach Claude (see [Signing in](#signing-in)).

```
git clone https://github.com/cnielsen2006/NameIt.git
cd NameIt
npm install
npm start
```

Then open http://localhost:3000 and drop in a picture. [docs/sample-room.png](docs/sample-room.png), the illustration used in the screenshots, makes a good first test.

To try the interface without making any requests, open http://localhost:3000/?demo, which uses canned labels.

In VS Code, press F5: the included launch configurations start the server and open the browser (the second one opens demo mode).

## Signing in

NameIt can reach Claude in two ways.

**Claude Code (default).** If you have [Claude Code](https://claude.com/claude-code) installed and signed in, for example with a Pro or Max subscription, NameIt uses that login. No API key is needed; each image is one request that counts against your plan's usage. Check which account is signed in with `claude auth status`, or run `claude` and use `/login`.

**Anthropic API key.** Set `NAMEIT_AUTH=api` and `ANTHROPIC_API_KEY`, then start the server. Each image is billed to that key.

A subscription login is for your own use. If you host NameIt for other people, use an API key.

## Settings

Environment variables read when the server starts:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on. The server only accepts connections from this machine. |
| `NAMEIT_AUTH` | `claude-code` | `claude-code` uses Claude Code's signed-in account; `api` uses `ANTHROPIC_API_KEY`. |
| `NAMEIT_MODEL` | `claude-opus-5-5` | The model selected by default. The page's Model drop-down can switch. |
| `NAMEIT_CLAUDE_PATH` | found automatically | Full path to the Claude Code executable, if it isn't found. |

In the page, the sliders button at the top right holds the highlight and voice settings.

## Keyboard shortcuts

| Key | In Drill mode |
|---|---|
| `Space` | Reveal the word |
| `2` | Got it |
| `1` | Again |
| `N` | Next object |
| `M` | Answer aloud on or off |
| `Tab` / `Enter` | Move between boxes and choose one (works in both modes) |
| `+` / `-` / `0` | Zoom in, zoom out, show the whole picture (both modes) |
| Arrow keys | Move around a zoomed picture (both modes) |

## Good to know

- **Voices come from your browser.** Chrome includes Google voices for about a dozen languages; Microsoft Edge has natural voices for many more. On Windows you can add voices under Settings › Time & language › Speech. If no voice exists for a language, NameIt says so and stays silent.
- **Answering aloud uses the browser's speech recognition.** It works in Chrome, Edge and Safari but not in Firefox or Brave. Chrome and Edge send the audio to Google's or Microsoft's speech service, so you need to be online. The first time, the browser asks for permission to use the microphone.
- **Boxes and outlines are the model's estimate.** They are usually close but not pixel-exact. Pictures labelled before outlines were added show rectangles until you Re-label them. If a picture comes back badly placed, click **Re-label** above the word list to ask again.
- **Where your images go.** They are shrunk in the browser to at most 1568 pixels before upload, sent to Claude for labelling, and saved only in this browser's storage. The server keeps nothing. Clearing the site's data removes them, and each browser keeps its own list.

## How it works

```
browser (public/)                    server.js                         Claude
-----------------                    ---------                         ------
shrink image, POST /api/analyze ───▶ check input, read image size ───▶ "find the objects; name them in
                                                                        English and <language>; give
                                                                        boxes in this pixel frame"
draw boxes, run explore and drill ◀── convert boxes to fractions  ◀─── JSON matching a fixed schema
save to IndexedDB
```

- [server.js](server.js) is a small Express server. It sends one structured-output request per image, through the Claude Code CLI in headless mode (all tools disabled) or the Anthropic SDK, and checks the returned boxes against the image's dimensions before passing them on.
- [public/](public/) is plain HTML, CSS and JavaScript with no build step.

The sample room ([docs/sample-room.svg](docs/sample-room.svg)) is an original illustration made for this project.
