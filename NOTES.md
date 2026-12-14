# Research notes — Relay (Pump.fun 6H Paper Sprint, Dec 14)

## Winner study (before building)

Sources: this kit (RULES.txt, competition.yaml, baselines, SDK, harness
source, dev dataset), the make.fun API leaderboards of finished/running
sister sprints, and our own earlier entries' notes (Runner, Sprinter).

- The leaderboard `score` is the **dev-window** net PnL (our Sprinter shows
  0.1025, matching its local dev grade +0.103). Dev leaders reach +100 SOL
  (this sprint's dev board: #1 +124.5, #10 +9.0, #50 +1.0 at check time) —
  that is hill-climbing on a known window plus aggressive compounding, not a
  forecast. The final is an unseen 6h window; guardrails are >= 20 coins
  with >= 0.01 SOL round trips and max drawdown <= 50%, and a prize needs
  net PnL > 0. House bots hold paid places they take.
- Winning titles repeat the same recipe: pyramid adds, pullback/survivor
  entries, partial harvests, pre-graduation ("door") exits, drawdown-capped
  exposure, pacing. Nobody places sprinkling 0.3 SOL with a +20% target —
  our Sprinter did exactly that: dev +0.103, ~rank 100 territory.
- House pilots on the dev window: hold-cash 0.000, equal-weight -0.019,
  sniper -0.49, reversion -3.9, momentum -9.6 SOL. Early unfiltered entry
  and dip-buying both bleed; fees (1.25%/side + 105k lamports/order) are
  the whole game at small size.

## Dev-dataset facts (measured, 128,058 events, 1,222 mints, 35 completes)

- Speed and depth predict graduation: coins reaching >= 40 SOL real within
  200 slots completed 65% of the time; >= 30 SOL within 200 slots, 45%.
  Slow organic coins (many buyers, old age) mostly die — buyers >= 20 at
  the 20 SOL crossing completed only 5%.
- A small creator buy and no creator sell roughly double completion odds.
- The binding constraint is the order cap: buys per reply <= 1% of the
  mint's real SOL reserve. At 5 SOL real you can only spend 0.05 SOL; at
  40-65 SOL real the cap is 0.4-0.65 SOL per reply, so real size can only
  be pressed on deep curves. Size has to be earned as the reserve grows.

## Approach chosen and why

Deep-curve door runner (strategy.ts DEFAULT_PARAMS):
1. Enter only proven coins: >= 40 SOL real (<= 65), age <= 500 slots, price
   >= 2x create and within 15% of peak, net flow >= 0 over 120 slots,
   creator buy <= 0.3 SOL, creator not sold. One entry per coin, max 3
   main positions.
2. Press size: first buy and adds sized as equity shares (stake cap 75% of
   equity, exposure cap 60%), adds on +10% steps and -8% dips — dip adds
   turned out essential (removing them cut dev PnL ~4x in sim).
3. Exit at the door (79 SOL real), +60% harvest, 55% trail, -35% stop, or
   300 slots. Tight stops/trails and long holds all tested much worse:
   the final leg is violent and needs room.
4. Size halves at 12% equity drawdown, quarters at 28% (guardrail is 50%).
5. Probe round trips (0.012 SOL) keep the 20-coin guardrail on pace.

Parameters came from a seeded random search (240 configs) plus two local
refinement rounds (~340 configs), scored on overlapping 6h slices of the
dev window (mean + median + tail, guardrail-filtered), using a local
simulator calibrated against grade-local (sim +16.8 vs grader +16.0 on the
same config). One-at-a-time plateau checks: minRealSol 35-40, addStep ~0.1,
stopLoss >= 0.35, trail >= 0.45, hold ~300 are flat regions; minRealSol
>= 45, hold >= 450, or no dip adds fall off a cliff. Rejected families:
fresh-launch sniping, pullback/reversion lanes, small-stake TP20 scalping
(our old bot), hammering every slot regardless of price, and stake caps
above ~75% (tail gains, drawdown risk).

## Local grade numbers (kit grader, process driver, 2026-12-14)

- Dev window: **+17.49 SOL** net PnL (return +175%, 90% interval
  +3.49..+33.47), 369 fills, 40 coins, 133 round trips, max drawdown
  0.257, guardrails met, fees 1.53 SOL curve + 0.04 tx, at 2x fees +15.78.
  Top 3 coins made 60% of gains; without them +4.80 SOL.
- Determinism: two grade-local runs, identical action_log_sha256
  (94cfcee2...), L1 regrade reproduced byte for byte.
- Stress (grade-local --stress 20, block-reshuffled dev copies, which
  scramble within-coin price paths and are harsher than a fresh window):
  median -0.05 SOL, p10 -1.02, p90 +2.33, 11/20 copies lost money, dev
  score above 20/20 copies. Both stress warnings fire: the dev score
  leans on this window's particular door runners, as expected.
- 6h slices of dev (local sim, 19 overlapping windows): mean +5.2 SOL,
  median +5.2, p25 -0.6, p75 +10.1, positive 11/19, guardrails 19/19.
  The distribution is bimodal: windows containing a door runner pay
  several SOL; windows without one lose ~0.5 SOL. That is the tournament
  shape this entry is built for — a conservative bot has near-zero chance
  at a paid place among thousands of aggressive ones.

## Honest caveat

Dev numbers are flattered by parameter search on the same window (the
slice windows overlap and share coins). The final 6h window is unseen:
expect the bimodal shape, not +17 SOL. The bot is built to survive the
bad draw (drawdown-capped sizing, ~0.5 SOL typical losing window in sim)
and to press hard when a door runner appears.
