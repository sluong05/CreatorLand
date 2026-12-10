# CapCut feature parity audit

Started 2026-12-10 against main @ f0d40c8. Living document: statuses here are updated as batches land (see PROGRESS.md for what changed when, TESTING_REPORT.md for evidence).

## How this was made
- **Research:** six parallel research passes over CapCut desktop (Mac first, 2025–2026 builds) plus mobile/web features that make sense on desktop: official help centre (capcut.com/help, capcut.com/resource), release notes, shortcut references (defkey, editlogic), tutorials and community threads. Sources are cited per feature; "general knowledge" marks items that could not be confirmed from a written source.
- **Code audit:** every feature was traced through the code path (UI → editorStore op → resolver/compositor → export) and cross-checked with docs/CHECKLIST.md. A button existing was never enough to mark a feature FULL.
- **Status values:** FULL (works end to end), PARTIAL, DEFECTIVE, MISSING, ARCH (needs architectural work), EXTERNAL (needs a model or service; local open models named where they exist), INFEASIBLE (offline/legal constraints, e.g. CapCut's licensed stock libraries or cloud collaboration).
- **Parity %:** FULL = 1, PARTIAL = 0.5, DEFECTIVE = 0.25, everything else 0; INFEASIBLE features are excluded from the denominator.
- **Priority:** P0 daily core editing, P1 common, P2 nice to have, P3 niche. **Complexity:** S < 1 day, M 1–3 days, L > 3 days.

CapCut is referenced here only as the comparison target. Nothing from CapCut (code, assets, effects, music, templates, look) is copied into CreatorLand.

## Summary now (after the batches listed in PROGRESS.md): {CUR_P}% parity

{CURRENT}

## Summary at the initial audit (2026-12-10): {INI_P}% parity

{INITIAL}

