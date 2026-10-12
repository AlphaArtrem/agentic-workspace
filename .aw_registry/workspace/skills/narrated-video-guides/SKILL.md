---
name: workspace:narrated-video-guides
description: Use when a project needs narrated screenshot videos (role training guides or a stakeholder pitch) made with its video CLI, reviewed cheaply before any paid voice spend.
---

# Narrated Video Guides

## Goal

Produce narrated screenshot videos (per-role training guides and stakeholder pitch videos) with
the project's existing video CLI, with scripts written for the ear, every claim backed by a
source line, and no paid voice spend the user has not approved.

## When To Use

- A project wants role-based training or how-to videos built from app screenshots.
- A project wants a short pitch video for stakeholders built from its docs and screens.
- An existing video needs a script fix, a new language, a new role, or a re-render.

## Workflow

1. Discover the tool before touching anything.
   Find the project's video CLI and its config (for example a `<tool>.toml` at the repo root) from
   the project's own instruction file or docs. Read the tool's own `AGENTS.md` first; it is the
   authority on its rules. Run `doctor`. Never write new rendering code when a tool exists.
2. Build inputs from the app, not by hand.
   Screenshots carry marker sidecars; a project-side storyboard exporter turns them into per-guide
   storyboard JSON by reusing the app's own guide parser, so steps, markers and translated
   pictures match the in-app help.
3. Write narration for the ear.
   Put scripts in narration override files keyed by scene id. A friendly trainer talks to one
   person in flowing sentences with connectors and few full stops, names the exact on-screen
   button label in each language, says the title once, and closes briefly. Keep every
   instruction accurate and add no facts.
4. Review with the user, cheapest first.
   Silent or local-voice preview, then one language sample with the paid voice, then user
   approval, then the next language, then the full render. Ask which language to sample first.
5. Gate every paid run.
   Run `check`, then `count` for the characters not yet cached, then `render` with `--max-chars`
   set to that count. Stop and report on exit codes 2, 3 or 4 instead of retrying.
6. Check the result.
   Captions follow the audio, the camera pushes in once toward the marked control and holds, and
   the brand or claims guard passed before any voice request was sent.
7. Deliver.
   Publish with `publish` to the host the owner agreed; rendered videos stay out of git.

## Guardrails

- Never print, log or commit a voice API key; keys live in a user-level file or environment variable.
- Audio is cached per scene; never change what feeds the cache key to "force" a re-render.
- Synthesise a whole scene per voice request; per-sentence requests sound robotic.
- Use one eased push-in with picture, dimming and ring moving as one layer at subpixel precision;
  never a whole-scene scale-and-crop zoom.
- Reusable training videos for a multi-client product say "the app", never a client brand.
- A pitch states only what a doc or guide line backs: keep a claims ledger, and add no invented
  numbers, prices or unbuilt features.
- Hosting and publishing are the owner's decision; confirm before publishing anywhere.

## Output

Produce:

- the storyboards, narration overrides and pitch board changed, with scene ids
- the `check` and `count` results and the `--max-chars` used for each paid run
- rendered or sampled files per language, role and device, with any failed clips and exit codes
- for a pitch, the claims ledger mapping each spoken claim to its source line
- the decision the user still owes (next language, full render, or hosting)

## References

- [narrated-video-contract](../../references/narrated-video-contract.md)
