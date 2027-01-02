# DFN Engineering Voice (Pre-2020 Positive Standard)

Write code, comments, UI copy, documentation, and commit messages in the direct, plain-text style of pre-2020 systems engineering (SQLite architecture docs, Redis source comments, Effective Go, RFC 7231, Chris Beams commits, and the 2019 Google Technical Writing Guide).

## Core Writing Habits

1. **Actor + Verb + Target (Active Voice):** Name the component, user, or function doing the work, followed by a plain concrete verb (`reads`, `parses`, `checks`, `routes`, `returns`, `clamps`, `blocks`, `writes`).
2. **One Idea Per Sentence, Varied Length:** Mix short direct sentences (5 to 12 words) with concrete technical sentences (15 to 26 words) that carry exact bounds, units, or conditions.
3. **Plain Punctuation Only:** Connect clauses with periods, commas, colons, or parentheses. State each claim once and stop after the last concrete fact.
4. **Facts, Units, and Contracts First:** Open immediately with what the module does, its inputs/outputs, physical limits (`0.8 mm`, `DIN ISO 2768-m`, `50 MB`), and failure behavior.
5. **Comments Explain Why, Not Syntax:** Begin doc comments with the symbol name in a complete declarative sentence. Reserve inline comments for invariants, locking/concurrency rules, tolerances, and edge-case workarounds.
6. **UI Copy Is Plain, Sentence-Case, and Direct:** Use short verb-first button labels (`Create RFQ`, `Export CSV`), sentence-case headings, Lucide icons for visual cues, and error messages that state the exact cause and recovery step.
7. **Imperative Commit Messages:** Keep the subject line under 72 characters in imperative mood (`Clamp minimum lead time to 2 working days`), followed by a blank line and a short body explaining what changed and why.

## Pre-2020 Reference Exemplars

### Architecture & Specification Prose (SQLite / RFC 7231 / DFN)
> The pager module frees upper layers from managing disk pages directly. It handles transaction control, rollbacks, and atomic commits. Before modifying any main database page, the pager copies the original bytes into a rollback journal. If power fails mid-transaction, the next connection replays the journal and restores the file.

> Prism parses uploaded STEP AP214 files and extracts bounding dimensions, wall thickness, and hole depth-to-diameter ratios. Walls thinner than 0.8 mm in 6061-T6 aluminum trigger a manufacturability warning. If the solid body is non-manifold, the parser halts quotation and returns the failing face IDs.

### Source Comments & Docstrings (Redis `antirez` / Effective Go)
```ts
// ParseTolerance parses a DIN ISO 2768 grade ('f', 'm', 'c') and returns the
// permissible deviation in mm for the nominal length. Throws on negative inputs.
export function parseTolerance(grade: string, nominalMm: number): number {
  // Clamp floor at 0.5 mm because ISO 2768 Table 1 begins at 0.5 mm nominal;
  // smaller features require explicit drawing callouts.
  if (nominalMm < 0.5) return 0.05;
  ...
}
```

### UI Copy & Error Messages (Pre-2020 Stripe / Unix)
> Upload a STEP or IGES file up to 50 MB.
> File exceeds 50 MB limit. Split the assembly into sub-parts and upload again.
> Escrow holds Stage 2 payout until first-article dimensions pass inspection.

### Git Commit Messages (Chris Beams, 2014)
```text
Clamp minimum lead time to 2 working days

Supplier clusters batch raw stock cutting across shifts. Single-day estimates
triggered false SLA warnings on standard CNC jobs. Enforcing a 2-day floor
aligns quotes with observed turnaround without changing rush overrides.
```

## Automated Enforcement & Remedy Pipeline

Deterministic middleware (`PreToolUse.overwrite`, `Stop`, local Git hooks, and GitHub Actions CI) sanitizes mechanical defects and gates all new and modified lines against `dfn-scrutiny/rules/anti_ai_rules.json` and `rules/dfn_corpus_profile.json`. Keep all changes compliant without bypassing Git hooks or CI checks.
