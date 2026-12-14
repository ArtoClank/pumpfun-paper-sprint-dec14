# Relay — Pump.fun 6H Paper Sprint bot

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/ArtoClank/pumpfun-paper-sprint-dec14/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/ArtoClank/pumpfun-paper-sprint-dec14/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)

An autonomous paper-trading bot for the [Pump.fun 6H Paper Sprint (Dec 14)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
on [make.fun](https://make.fun): it trades pump.fun bonding-curve tokens on a
forward replay of real Solana chain data, ranked on Net PnL over a six-hour final.

## Strategy

Deep-curve door runners, equity-sized pyramiding, wide trail
(see `NOTES.md` for the winner study and sweeps behind it):

1. **Wait for proof**: a young coin already holding ≥ 40 SOL real, price
   doubled and near its peak, small creator buy, creator not sold. Only
   there is the 1%-of-reserve order cap big enough to press real size.
2. **Pyramid hard**: adds on +10% steps and −8% dips, sized as a share of
   current equity so winners compound; size shrinks after drawdown.
3. **Exit at the door**: sell at 79 SOL real (near graduation), a +60%
   harvest, a wide 55% trail, a −35% stop, or a 300-slot clock.
4. **Probe round trips** keep the guardrail (≥ 20 coins × ≥ 0.01 SOL round
   trips) on pace.

Pure function of the batches the harness sends: no clock, no randomness, no
I/O — the two graded executions produce byte-identical action logs.

## Layout

- `main.ts` — entrypoint, run by the grader as `node main.ts`.
- `strategy.ts` — the Relay strategy.
- `vendor/makefun-bot.ts` — the kit's agent-fun/replay/v2 wire shim, vendored.
- `NOTES.md` — research notes: what was learned and why this approach.

## Local grading

Dev-window grade (kit grader, process driver, 2026-12-14): **+17.49 SOL**
net PnL (return +175%, 90% interval +3.49…+33.47 SOL), 369 fills over 40
coins, 133 round trips, max drawdown 0.257, guardrails met; top 3 coins
made 60% of gains, without them +4.80 SOL. Two runs produced identical
action logs. House baselines: hold-cash 0.000, equal-weight −0.019,
sniper −0.49, reversion −3.9, momentum −9.6 SOL. See `NOTES.md` for the
6h-slice distribution and the honest caveat (dev is search-flattered; the
final window is unseen and bimodal).

From the unpacked kit directory:

```sh
node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver docker
node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver docker --stress
```
