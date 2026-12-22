# Royal Arena Experience 2.0: player journey

Baseline: 519c55bd7f083230f4f8dc6b63a13770b96384d5
Parallel visual branch: feature/experience-v2-visual
Behavior branch: feature/experience-v2-player-journey

## Ownership and integration contract
Codex owns index.html, style.css, main.js, board/flat-board/framing/
physical-clock/preferences/board-collection/replay presentation, static
arabic.js and experience-visual* modules/tests. ChatGPT owns public-search,
lobby, friend, auth, endgame, i18n, experience-journey* modules and
dynamic translations, online-play and ranked-matchmaking browser tests.
No backend, dependencies, Docker, security or workflow changes in this
parallel effort. Preserve DOM IDs, select values, existing API/callbacks,
semantic HTML and test hooks. Any cross-owner change is requested during
integration, not written independently.

Behavior creates #public-time-hint, #search-details,
#search-time-description, #search-compatibility, #search-countdown and
#search-action-hint dynamically. Visual branch styles these nodes but
must not duplicate them. The search dialog exposes data-search-phase,
while preserving existing data-searching. Dynamic copy is merged into
i18n from a separate dictionary; do not duplicate the new keys in arabic.js.

## Increment 1: match selection and search
Observed in local user testing: two real signed-in accounts searched
on different time controls (3+2 vs 5+3) and timed out; same preset paired.
Explain minutes, increment and the same-mode/time condition before
searching and during the search. Use a confirmed server ticket expiry
and HTTP Date to display remaining search time, falling back to local
time if Date is unavailable. Clamp to the known two-minute maximum and
use a monotonic display deadline that cannot be extended by retries.
No countdown before server confirmation; no fake queue position,
opponent counts or expected waiting time. At zero keep checking the
authoritative result. No per-second live announcement.

Keep existing status messages and show separate actionable hints for
expiry, cancellation, transport interruptions, rate limiting, existing
matches, other searches and rank eligibility. Interpret only allowlisted
server conflict messages. A conflict asking to recover expired status
retries the same request ID instead of discarding it. No server
authorization, queue grouping, session or clock policy changes.

Regression extends the existing two-account browser scenario: different
presets remain waiting, cancel one, select matching preset, pair exactly
once and preserve avatar/Arabic/reload/move assertions. No added account
registrations. Unit checks cover lease calculation, clock formatting,
error mapping and dynamic translation coverage.

## Increment 2: match continuity and actionable states
Recent games prioritize active games and pending invitations ahead of
completed history, while keeping server recency within each state.
Existing cards show the match type, time control and action. No hidden
or fabricated games. The backend still returns the most recent 20.
Style existing .recent-match[data-match-state] cards in the visual branch.

A failed authoritative snapshot or ambiguous mutation response pauses
move and manual clock input until a successful authenticated snapshot.
Do not replay mutations. An online browser event is not proof of game
recovery; offline pauses polling until reconnect, and HTTP 404 is
distinguished from session expiry. The existing match notice and friend
message carry these states. The two-account browser regression includes
a simulated HTTP 503 snapshot followed by confirmed recovery.
No added account registration.

Account form feedback is localized, including busy/validation states
and rate-limit responses. In-flight form values cannot be edited, and
no password storage is added. Localize already-open result copy when the
language changes, without reopening the dialog.

## Increment 3: account security and bounded search recovery
Expose existing password-change, reset-request and reset-confirm APIs
through generated account dialogs. Confirm the replacement password,
block duplicate submission, clear password inputs, retain generic reset
request messaging and report an ambiguous response without automatically
replaying the mutation. Canonical account fragments prefill only; remove
the recognized fragment from the address bar and require an explicit
confirmation. Tokens remain in memory/form fields only and clear on close.
Password reset does not log the user in. No new backend access or email
transport; real email delivery remains outside scope and the UI says so.

Generated #account-forgot-password, #account-change-password,
#account-reset-dialog and #account-change-dialog use the existing
.auth-dialog and .auth-field conventions. Codex must not duplicate them;
review layout during integration. Tests reuse an existing disposable
account for real password rotation, old-cookie revocation, new login,
local confirmation validation and fragment handling without auto-submit.

On reload, GET the old authenticated search ticket before allowing a
heartbeat. A missing ticket is terminal and requires explicit retry;
never recreate it automatically. At the confirmed lease deadline or
initial two-minute admission limit, switch to read-only status checks
with a 30-second final-check budget. Cancel remains a server mutation
using the same ticket ID; ambiguous outcomes direct users to recent
games. The real-browser regression verifies reload and missing-ticket
behavior without additional account registration.

## Further player-journey increments
- Ranked eligibility and saved-game discoverability integration with
  Codex layout, including no fake availability.
- Review post-match navigation and error recovery with the visual branch.
- Joint review with visual branch: desktop/mobile, Arabic/RTL, keyboard,
  accessible announcements, real match flow and no regressions.

Reference principles: Nielsen Norman usability heuristics (visibility
of system status, error prevention, recovery and consistency), WCAG
2.2 AA as a target, Xbox accessibility interaction guidance. User
testing and formal accessibility conformance still require verification.
No production deployment or enablement of ranked.

## Account dialog regression follow-up
The full browser runs 51041323633 and 51041312897 exposed duplicate
exact `Email` labels in the login and generated recovery dialogs.
Give recovery its own localized accessible label and scope login tests
semantically to their dialog. Keep every registration, sign-in, invalid
password, profile and friend-mode assertion. The existing credential
rotation regression checks focus on the recovery-specific label.
