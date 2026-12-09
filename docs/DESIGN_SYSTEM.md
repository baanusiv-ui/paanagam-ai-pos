# Paanagam POS — DESIGN SYSTEM

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Existing visual tokens
`src/index.css`: canvas #FAF6F0, primary #6B1D2F, secondary #1E4D3B, accent #D99B26; dark-mode tokens; Plus Jakarta Sans/Noto Sans Tamil, Playfair headings, JetBrains Mono tabular amounts.

## Required interaction conventions
Reuse components and token definitions. Keep readable type and contrast, visible focus, semantic labels, keyboard access, responsive layouts, clear loading/empty/error/success/disabled states. Use text and icons, not color alone. Preserve localized text and avoid clipping. Exact component sizing and breakpoints are determined by existing CSS; audit before introducing new tokens.
