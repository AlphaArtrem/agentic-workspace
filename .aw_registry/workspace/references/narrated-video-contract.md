# Narrated Video Contract

The contract a project's video CLI is expected to meet, plus the review checklist and the voice
and visual lessons behind the `narrated-video-guides` skill. The tool itself is project-local: each
consuming project names it in its own instruction file and config, and the tool's own `AGENTS.md`
overrides anything here.

## Locating The Tool

- The project's instruction file (`AGENTS.md` or `CLAUDE.md`) carries a short "Videos" note naming
  the tool, its config file, its docs, and where the voice key lives.
- The config is a file at the repo root (for example `<tool>.toml`) pointing at storyboards,
  narration, roles, intros, lexicon, voices, the brand guard and pitch boards.
- `doctor` reports missing binaries, fonts, config and keys without sending anything.

## Commands

| Command | Purpose |
| --- | --- |
| `guides check` | Validate storyboards, narration and guards; sends nothing |
| `guides count` | Characters that would be sent to the voice service, excluding cached scenes |
| `guides render` | Render guide videos |
| `guides manifest` | Write the list of rendered videos for publishing |
| `pitch check` | Validate a pitch board and its claims |
| `pitch render --board <file>` | Render one pitch video |
| `publish` | Copy rendered videos to the agreed host location |
| `doctor` | Environment and config health |

Common flags: `--locales`, `--only` (guide ids), `--roles`, `--devices`, `--no-intros`, `--tts`
(voice backend, for example a local or silent preview voice), `--max-chars` (spend cap).

## Exit Codes

| Code | Meaning | Agent action |
| --- | --- | --- |
| 0 | All clips rendered | Report outputs |
| 1 | Some clips failed | Report which clips and why; re-run only those |
| 2 | Voice service refused; run stopped | Stop and report; do not retry in a loop |
| 3 | Brand or claims guard hit before sending | Fix the script or board; nothing was spent |
| 4 | Bad arguments or config, or spend cap exceeded; nothing sent | Fix the input or ask the user to raise the cap |

## Inputs

- **Storyboard JSON**, one per guide: scenes with heading, caption, spoken text, screenshot path,
  marker rectangle and step numbers, grouped into phone and computer device sections. Produced by a
  project-side exporter that reuses the app's guide parser, never written by hand.
- **Narration overrides**, keyed by scene id: `<device>-NN` for a step scene, `<device>-open` and
  `<device>-close` for the intro and outro. An empty string drops that scene.
- **Roles file**: which guides each role's video contains.
- **Intros**, **lexicon** (pronunciation fixes) and **voices** (voice per locale).
- **Brand guard**: names that must never be spoken or captioned, checked before any voice request.
- **Pitch board**: scenes of type `title`, `problem`, `points`, `compare`, `flow`, `chips`, `recap`,
  `closing` and `screen`; items are revealed at the sentence index given by `at`.

## Review Loop Checklist

1. `doctor` passes and the user has confirmed the scope (guides, roles, devices, locales).
2. Scripts are drafted for every scene in scope and shown to the user.
3. Silent or local-voice preview renders cleanly; timing and pictures look right.
4. Ask which language to sample first; render one guide in that language with the paid voice,
   after `check`, `count` and a `--max-chars` cap.
5. The user approves the sample, or the scripts are revised and step 4 repeats.
6. Repeat the sample for each further language before any full render.
7. Full render with `--max-chars` set from a fresh `count`; report failures by clip.

## Script Lessons

- Write for listening: one trainer, one listener, second person, present tense.
- Join steps with connectors ("then", "and once that opens", "now") instead of full stops.
- Say the exact on-screen label in the viewer's language, matching the screenshot.
- Say the guide title once, at the start; close with one short line.
- Keep every instruction from the guide; add nothing the guide does not say.

## Voice Lessons

- Send a whole scene per request; per-sentence requests lose intonation and sound robotic.
- Captions follow the audio: align sentence starts from detected silences, not from text length.
- Keep normal speaking pace; do not speed audio up to fit pictures.
- A mixed-language script reads best written in that mix's own script, with a voice that
  supports the mix.
- Audio is cached per scene; the cache key covers text, voice and settings. Do not alter those
  inputs to force a re-render; use the tool's own option if one exists.

## Visual Lessons

- One eased push-in toward the marked control, then hold still while the narration finishes.
- Picture, dimming and highlight ring move as one layer at subpixel precision, so the ring never
  drifts off the control.
- Never zoom by scaling and cropping the whole rendered scene; it shimmers and softens text.

## Pitch Claims

- Keep a claims ledger: each spoken or shown claim maps to a doc or guide line.
- No invented numbers, prices, customers or unbuilt features; the claims guard enforces the
  ledger before any voice spend.
- Screens in a pitch come from the same screenshot set as the guides.

## Delivery

- Rendered videos are large and git-ignored; never commit them.
- Publish next to the web build or to another host the owner agrees; the hosting choice is theirs.
- Voice keys live in a user-level file or environment variable, never in the repo, logs or output.
