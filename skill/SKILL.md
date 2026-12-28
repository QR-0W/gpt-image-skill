---
name: gpt-image
description: Generate, edit, and iteratively refine raster images using GPT Image 2.6 / 2.5 via any OpenAI-compatible gateway (/v1/images/generations and /v1/images/edits). Use whenever the user asks to draw diagrams, figures, illustrations, product mockups, paint 3D clay sculpts, edit existing images, or perform multi-turn visual refinements. Do not use when editing code-native SVG/HTML/CSS assets directly is better.
---

# GPT Image Skill (`gpt-image`)

Zero-dependency CLI workflow for **text-to-image (`generate`)**, **image-to-image (`edit`)**, and **multi-turn iterative editing (`refine`)** against any configured OpenAI-compatible image gateway.

The bundled CLI lives at `scripts/imagegen.mjs` inside this skill's directory (resolve its absolute path from this `SKILL.md` location, e.g. `~/.agents/skills/gpt-image/scripts/imagegen.mjs`).

---

## Model Selection

Pick the right model for the task (both cost the same per token on GPT Image 2.6):

- **`gpt-image-2.6-flare`** *(default)*: Fast turnaround (~10–20s). Use for drafts, rapid layout exploration, simple illustrations, and quick iterations.
- **`gpt-image-2.6-sunburst`**: Highest precision. Use for **image-to-image editing**, 3D clay-to-painted figure rendering, dense text/labels, scientific comparison charts, infographics, and strict layout fidelity.

---

## Core Commands

> Never pass API keys directly on the command line during normal runs. The CLI automatically reads `~/.ai-proxy-imagegen/config.json` or `IMAGEGEN_API_KEY` / `OPENAI_API_KEY` and `IMAGEGEN_BASE_URL` / `OPENAI_BASE_URL`.

### 1. Check Environment (First-Time Troubleshooting)
```bash
node <skill_dir>/scripts/imagegen.mjs doctor
```

### 2. Text-to-Image (`generate`)
```bash
node <skill_dir>/scripts/imagegen.mjs generate \
  --model gpt-image-2.6-flare \
  --size 1536x1024 \
  --quality medium \
  --session my-figure \
  --prompt "English structured prompt here..."
```

### 3. Image-to-Image / Reference Edit (`edit`)
- First `--in` is the primary target image being edited; additional `--in` flags serve as reference images (up to 16).
- Optional `--mask <transparent.png>` or `--markup <annotation.png>` (never combine both).
```bash
node <skill_dir>/scripts/imagegen.mjs edit \
  --model gpt-image-2.6-sunburst \
  --in "/path/to/source.jpg" \
  --size 1024x1024 \
  --quality medium \
  --session clay-render \
  --prompt "Transform the grey clay sculpt into a finished painted resin figure. Keep pose, expression, crown, bat wings, and baroque frame unchanged..."
```

### 4. Multi-Turn Iterative Editing (`refine`)
- Automatically feeds the previous version (`v1.png` → `v2.png` → `v3.png`) into `/v1/images/edits`, inherits the session's model, and preserves full version history in `session.json`.
- Use `--last` for the most recent session, or `--session <id>`, and optionally `--from v1` to branch from an earlier version.
```bash
node <skill_dir>/scripts/imagegen.mjs refine \
  --last \
  --prompt "Change ONLY the background lighting to warm candlelight bokeh. Keep the figure, face, colors, pose, and ornate frame completely unchanged."
```

### 5. Copy Final Deliverable Into Project (`--out`)
Pass `--out <target_path>` on `generate`, `edit`, or `refine` to save a copy directly into the user's project directory (automatically versions filename instead of overwriting unless `--overwrite` is explicitly requested).

### 6. Inspect Session History / Available Models
```bash
node <skill_dir>/scripts/imagegen.mjs history
node <skill_dir>/scripts/imagegen.mjs history --session clay-render
node <skill_dir>/scripts/imagegen.mjs models
```

---

## Mandatory Quality Workflow (Closed-Loop Iteration)

Follow this exact loop for every visual request:

1. **Choose intent & model**:
   - New visual → `generate` (`gpt-image-2.6-flare` for drafts, `gpt-image-2.6-sunburst` for dense text/research charts).
   - Modifying an existing image or painting a clay sculpt → `edit` with `gpt-image-2.6-sunburst`.
   - Follow-up tweak on a just-generated image → `refine --last` (or `--session <id>`).
2. **Write a crisp English prompt** (see `references/prompting.md`):
   - Always write the visual description in English; wrap any required on-image text (including Chinese labels) verbatim in quotes `"..."` and specify exact placement.
   - Structure as: **Subject & Use Case → Composition → Style/Materials → Lighting → Exact Text → Constraints/Invariants**.
   - For edits & multi-turn refinements, explicitly state **what changes** AND **what must stay unchanged** (invariants). Repeat invariants on every turn to prevent drift.
   - For long prompts with quotes/newlines, write the prompt to a temp file and pass `--prompt-file <path>` to avoid shell escaping errors.
3. **Run the CLI** and parse the returned JSON (`turn.files[0].path`, `session_id`, `turn.version`).
4. **Visually inspect the output**:
   - Use your client's built-in image reader (`Read` / `view_image`) on `turn.files[0].path` to inspect the generated image yourself!
   - Check anatomy/geometry, text spelling, label alignment, artifacts, and invariant preservation.
5. **Refine one thing at a time**:
   - If anything is off (typos, cropped text, wrong lighting, drifted details), run `refine --last` fixing **one focused issue per turn** until clean.
   - If a turn drifted too far, branch cleanly from the better version with `refine --session <id> --from v1`.
6. **Deliver clearly**:
   - Share the final full-resolution saved file path (and copy into the user's workspace if the asset belongs to their project). Never claim an edit succeeded without reading the saved image first.

---

## Parameter Reference

| Flag | Values | Notes |
|---|---|---|
| `--model` | `gpt-image-2.6-flare`, `gpt-image-2.6-sunburst`, `gpt-image-2.5-*` | Defaults to config `default_model` (`gpt-image-2.6-flare`) |
| `--size` | `auto`, `1k`, `2k`, `landscape`, `portrait`, `2k-wide`, `4k-wide`, `WIDTHxHEIGHT` | Omit on `edit`/`refine` to follow source aspect ratio |
| `--quality` | `low`, `medium`, `high`, `xhigh`, `max`, `auto` | Use `low` for fast drafts; `medium`/`high` for final visuals & text |
| `--complexity` | `low`, `medium`, `high` | Planning effort; `high` suits dense diagrams, `low` suits targeted edits |
| `--background` | `auto`, `opaque`, `transparent` | `transparent` requires `png` or `webp` |
| `--format` | `png`, `jpeg`, `webp`, `gif` | `gif` is `generate`-only (with `--frame-count`, `--frame-duration-ms`) |
| `--n` | `1`–`4` | Variants of one prompt |
