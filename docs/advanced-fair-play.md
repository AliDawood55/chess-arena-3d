# Experimental advanced fair-play evidence

Phase 2 extends the existing authenticated tournament evidence view and private report inspector. No new public endpoints, automatic sanctions, rating changes or result changes are introduced.

Historical context is anchored at the reviewed game's end timestamp, covers 30 days and caps each competition/side to 100 recent games. Ranked and scheduled tournament histories remain separate. Partial indexes support bounded scans. Deleted anchor accounts return no context. Only aggregate counts leave the history module.

Review priority is a deterministic, uncalibrated ordinal indicator, not a probability. Small and truncated ranked samples suppress historical flags; missing rating events suppress rating-reversal flags. Engine agreement requires at least ten sampled non-forced positions and eight centipawn comparisons. Server move intervals are descriptive only, not human thinking time. Scheduled rematches do not generate ranked signals. Reviewers must consider skill, openings, disconnection, opponents, and missing data. No individual indicator proves cheating.

The existing distributed Stockfish worker keeps its bounded leases, retries and integrity checks. Added timing quartiles are evidence fields, not verdicts. Historical context is computed on authorized inspection, not persisted or queued. This avoids a second data store; it is not a proactive all-player monitoring system.

Release gates: calibrate against representative legitimate and adjudicated games, measure false positives across skill levels and time controls, test query plans/load, verify all CI, and define independent human sanctions/appeal and retention policy. Public competitions remain disabled.
