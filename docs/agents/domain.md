# Domain Docs

## Before exploring, read these

- Root `GLOSSARY.md`.
- Relevant decisions in `docs/adr/`.
- If a root `GLOSSARY-MAP.md` is introduced later, follow its links to the relevant context glossaries and ADRs.

If these files do not exist, proceed silently. Do not flag their absence or suggest creating them upfront. The `/domain-modeling` skill creates them when terms or decisions are resolved.

## File structure

This is a single-context repo. Domain terms belong in root `GLOSSARY.md`; architecture decisions belong in `docs/adr/NNNN-<decision>.md`.

## Use the glossary's vocabulary

Use glossary terms in issue titles, refactor proposals, hypotheses and tests. Avoid synonyms the glossary explicitly excludes. Reconsider invented terms; note real vocabulary gaps for `/domain-modeling`.

## Flag ADR conflicts

Explicitly identify a conflicting ADR and explain why it may need reopening. Do not silently override an existing decision.
