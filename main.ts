// Relay: deep-curve door-runner bot for the Pump.fun 6H Paper Sprint (Dec 14).
// Entrypoint at the repo root, run by the grader as `node main.ts`.
// Strategy in strategy.ts; wire shim vendored in vendor/makefun-bot.ts
// (the kit's sdk/ts/makefun-bot.ts). Pure function of the harness batches:
// hello, then one orders reply per batch, keyed by slot.

import { runBot } from './vendor/makefun-bot.ts';
import { createRelay, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createRelay(DEFAULT_PARAMS));
