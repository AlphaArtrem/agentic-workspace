# Hand Off By Reference

Whenever work or results move between sessions, agents, apps, CLIs or models (Claude, Codex, OpenCode, Cursor, Copilot, Antigravity, any provider), the brief lives in project memory and the message is only its id. They all read the same `.aw/memory/`, so a long pasted brief costs input tokens twice for nothing.

1. **Sender:** `aw-memory thread new --title "<task>"` (or reuse the open thread: `aw-memory thread list`), then `aw-memory thread note <id> --text "<goal, files, constraints, acceptance check>"`. For the next session of the same work use `aw-memory handoff --stdin`; for a durable fact use `aw-memory record`.
2. **Message:** `aw-memory resume <id>` (or the note id) and nothing else. In a headless CLI that is the whole prompt, for example `opencode run -m <model> "aw-memory resume <id>"`.
3. **Receiver:** run `aw-memory resume <id>`, do the work, answer with `aw-memory thread note <id> --worker <name> --text "<result, files touched, what failed>"`, and reply with one line naming the note. The sender reads the note, then checks the files it names; a note is a claim, not proof.
4. **Never in a note:** secrets, keys, tokens, or personal data; notes live in project memory that can be committed or pushed.
5. Ids are scoped to the project; a receiver in another repository cannot resume them.
