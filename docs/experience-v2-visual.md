# Royal Arena Experience 2.0 · Visual interface

This work starts at `519c55b`. The browser remains a presentation client. Game state, matchmaking, identity, eligibility, ratings, search timing and results still come from the existing controllers and server.

## Visual system

- `experience-visual.css` loads after the original stylesheet. Canvas, paper, ink, muted, accent, bronze, danger and focus tokens distinguish surfaces, primary actions, supporting text and feedback. System fonts and inline decorative SVGs need no runtime service. The dashboard uses the original court artwork.
- Play, My games and Collection move focus to their headings without touching the invitation URL. Recent matches still come from the existing lobby controller. The Casual/Ranked and time selectors keep native keyboard interaction and their original values.
- Game preferences stores the match layout in the existing device settings. Immersive is the default. Competitive reserves a right rail at 1100 × 680 CSS pixels and above, and a scrollable bottom strip otherwise. The layout yields to setup and replay. The same clock buttons, history drawer and legal moves work in both modes.
- `experience-visual.js` consumes the verbose history already used by the trays. It compares SAN and updates only changed rows in the two lists. The view never reconstructs game state. Camera fitting uses the actual renderer host. Resizing skips redundant drawing buffer writes and retains demand rendering and cached shadows.
- Keep SAN and the physical controls in chess order. Static labels are in `arabic.js`. Logical text alignment and RTL layout apply to the surrounding interface.

## Accessibility and integration

The design follows [Nielsen Norman Group's usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) for visible status and familiar controls, [WCAG 2.2](https://www.w3.org/TR/WCAG22/) for contrast and keyboard focus, and the [Xbox Accessibility Guidelines](https://learn.microsoft.com/en-us/gaming/accessibility/guidelines) for input alternatives and reduced motion. Targets include 4.5 to 1 normal text contrast and 44 CSS pixel primary actions. Compact replay controls and chess squares can be smaller. Focusable history supports keyboard scrolling. Reduced motion disables decorative waiting effects and smooth shortcuts.

The journey controller should supply `#public-time-hint`, `#search-details`, `#search-time-description`, `#search-compatibility`, `#search-countdown` and `#search-action-hint` once, with translated, authoritative content. This stylesheet only styles those hooks. Retest translated line wrapping, long names, cancellation, expiry and focus restoration with those nodes in the combined branch. Keep existing live regions and avoid announcing every countdown tick.

## Verification and screenshots

Run `npm run check`, `npm test` and `npm run build --workspace=@arena/web`. Use the project's isolated browser environment to run `npx playwright test tests/browser/experience-visual.spec.js --workers=1 --retries=0`. No new accounts are required for this spec. It covers section focus, preference persistence, renderer resizing, competitive play, manual handoff, undo, history, replay and contrast.

Local Chrome PNGs are in the worktree under `playwright-report/visual/` and excluded from Git. Reproduce the lobby and sign-in images as a guest. For play, choose Competitive, manual time and play e4 before pressing White's clock.

| Prefix | Viewport | Locale | Board |
| --- | --- | --- | --- |
| desktop | 1440 × 900 | English | 3D |
| tablet | 768 × 1024 | Arabic | 3D |
| mobile | 390 × 844 | Arabic | 2D |
| wide | 844 × 390 | English | 2D |
| short | 740 × 360 | Arabic | 3D |

Each prefix has `-lobby.png`, `-auth.png` and `-play.png`. At 960 × 720, `record.png` and `collection.png` show guest progress and the preview. `result.png` shows the local result after 1. f3 e5 2. g4 Qh4#.

These are Chromium viewport checks. Real device safe areas, Safari, screen-reader walkthroughs and combined journey CI remain outstanding. Vite still warns about the lazy Three.js chunk. No chunk warning threshold was changed.
