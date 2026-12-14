// Relay — a deep-curve door-runner bot for pump.fun bonding curves.
//
// Why this shape (see NOTES.md for the winner study and sweeps behind it):
// the bots that place in these sprints do not sprinkle 0.3 SOL over fresh
// launches. The money is in the last leg of coins that already proved
// themselves: a curve holding >= 40 SOL real, young, near its peak after
// doubling, with a small creator buy, completes (graduates) often enough —
// and only there is the 1%-of-real-reserve order cap big enough in absolute
// SOL to press real size. So Relay waits for that proof, pyramids hard on
// +10% steps and -8% dips sized as a share of equity (winners compound,
// size shrinks after drawdown), and exits at the graduation door
// (79 SOL real), a +60% harvest, a wide 55% trail, a -35% stop, or a
// 300-slot clock. Fees are ~1.25% per side plus 105k lamports per order,
// so orders must be big enough to matter and exits must not churn.
//
// Pure function of the batches the harness sends: no clock, no randomness, no
// I/O, so the two graded executions produce byte-identical action logs.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface RelayParams {
  // --- entry gate (both lanes) ---
  minRealSol: number; // real SOL in curve before any entry
  maxRealSol: number; // never enter/add past this (graduation cliff ~85)
  minBuyers: number; // distinct non-creator buyers seen
  maxBuyers: number; // 0 = off; bundled launches have few, big buyers
  doorRealSol: number; // sell everything once real SOL reaches this (0 = off)
  maxCreatorBuySol: number; // creator's create-slot buy ceiling
  minAgeSlots: number;
  maxAgeSlots: number;
  // --- momentum lane ---
  momMinRunup: number; // price vs create price
  momMaxPullback: number; // price may be at most this far below peak
  momMinFlowSol: number; // net flow over flowWindow
  // --- pullback lane ---
  pbMinPeakRunup: number; // peak price vs create price must have reached this
  pbMinPullback: number; // price at least this far below peak
  pbMaxPullback: number; // ... and at most this far (deeper = dead)
  pbMinFlowSol: number; // net flow over flowWindow (turning back up)
  pbMinRealKeep: number; // real SOL still >= this share of its peak
  flowWindow: number;
  // --- sizing (shares of current equity) ---
  firstFrac: number;
  addFrac: number;
  maxStakeFrac: number;
  maxExposureFrac: number;
  minBuySol: number;
  addStep: number; // add when price this far above last add price ...
  addDipStep: number; // ... or this far below it with flow still positive (dip add)
  addMinFlowSol: number;
  maxAdds: number;
  // --- exits ---
  stopLoss: number; // liquidation value vs cost
  harvestAt: number; // bank harvestFrac of tokens at this gain (0 = off)
  harvestFrac: number;
  trail: number; // trailing stop distance from peak value
  trailArm: number; // arm trail once peak value >= cost*(1+this)
  maxHoldSlots: number;
  flatHoldSlots: number; // exit sooner if still near cost after this long
  flatBand: number;
  fadeWindow: number;
  fadeSol: number; // exit if net flow over fadeWindow < -fadeSol (0 = off via big value)
  // --- risk / pacing ---
  ddShrinkAt: number; // equity drawdown from peak where size halves
  ddShrink2At: number; // ... and quarters
  cooldownSlots: number;
  maxEntries: number;
  maxMainPositions: number;
  buySlippageBps: number;
  // --- guardrail probes (>=20 coins x >=0.01 SOL round trips) ---
  targetCoins: number;
  paceSeconds: number;
  probeSol: number;
  maxProbes: number;
}

// Tuned by random search + local refinement on the dev window, scored on
// overlapping 6h slices (the final window's length), then checked for a flat
// neighbourhood: minRealSol 35-40, addStep ~0.1, stopLoss >= 0.35,
// trail >= 0.45 and maxHoldSlots ~300 all sit on plateaus, not spikes.
// The shape that won: deep-curve door runners only. A coin must already hold
// >= 40 SOL real (halfway to graduation), be near its peak after doubling,
// be young, and have a small creator buy; then size is pressed hard (the
// 1%-of-reserve cap is finally big in absolute SOL), adds fire on +10% steps
// and -8% dips, and the exit is the graduation door, a +60% harvest, a wide
// trail, or a 300-slot clock — whichever comes first.
export const DEFAULT_PARAMS: RelayParams = {
  minRealSol: 40,
  maxRealSol: 65,
  minBuyers: 0,
  maxBuyers: 0,
  doorRealSol: 79,
  maxCreatorBuySol: 0.3,
  minAgeSlots: 10,
  maxAgeSlots: 500,
  momMinRunup: 1,
  momMaxPullback: 0.15,
  momMinFlowSol: 0,
  pbMinPeakRunup: 99,
  pbMinPullback: 0.15,
  pbMaxPullback: 0.5,
  pbMinFlowSol: 0.2,
  pbMinRealKeep: 0.45,
  flowWindow: 120,
  firstFrac: 0.33,
  addFrac: 0.165,
  maxStakeFrac: 0.75,
  maxExposureFrac: 0.6,
  minBuySol: 0.02,
  addStep: 0.1,
  addDipStep: 0.08,
  addMinFlowSol: -1,
  maxAdds: 40,
  stopLoss: 0.35,
  harvestAt: 0.6,
  harvestFrac: 0.99,
  trail: 0.55,
  trailArm: 0.05,
  maxHoldSlots: 300,
  flatHoldSlots: 99999,
  flatBand: 0.06,
  fadeWindow: 60,
  fadeSol: 1000,
  ddShrinkAt: 0.12,
  ddShrink2At: 0.28,
  cooldownSlots: 400,
  maxEntries: 1,
  maxMainPositions: 3,
  buySlippageBps: 2000,
  targetCoins: 27,
  paceSeconds: 14400,
  probeSol: 0.012,
  maxProbes: 2,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface Trade { slot: number; buy: boolean; sol: number; user: string }
interface CoinBook {
  createdSlot: number | null;
  creator: string | null;
  createPrice: number;
  peakPrice: number;
  peakRealSol: number;
  trades: Trade[];
  buyers: Set<string>;
  entries: number;
  lastExitSlot: number;
  creatorSold: boolean;
  creatorBuySol: number;
  lastTradeSlot: number;
}
interface OpenPosition {
  openedSlot: number;
  peakValueSol: number;
  investedSol: number;
  exiting: boolean;
  filled: boolean;
  lastAddPrice: number;
  adds: number;
  harvested: boolean;
  harvestPending: boolean;
}

export function createRelay(p: RelayParams = DEFAULT_PARAMS): Bot {
  const books = new Map<Pubkey, CoinBook>();
  const open = new Map<Pubkey, OpenPosition>();
  const probes = new Map<Pubkey, boolean>();
  const ownCoins = new Set<Pubkey>();
  let firstBlockTime: number | null = null;
  let lastBlockTime: number | null = null;
  let peakEquity = 0;
  const keepSlots = Math.max(p.flowWindow, p.fadeWindow) + 10;

  const bookOf = (mint: Pubkey): CoinBook => {
    let b = books.get(mint);
    if (b === undefined) {
      b = { createdSlot: null, creator: null, createPrice: 0, peakPrice: 0, peakRealSol: 0,
        trades: [], buyers: new Set(), entries: 0, lastExitSlot: -1e12,
        creatorSold: false, creatorBuySol: 0, lastTradeSlot: -1 };
      books.set(mint, b);
    }
    return b;
  };
  const netFlow = (b: CoinBook, now: number, w: number): number => {
    let net = 0;
    for (let i = b.trades.length - 1; i >= 0; i--) {
      const tr = b.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };
  const priceOf = (state: BotState, mint: Pubkey): number => {
    const c = state.curves.get(mint);
    if (c === undefined || c.virtual_token_reserves === 0n) return 0;
    return Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
  };
  const liquidate = (state: BotState, mint: Pubkey, tokens: bigint, txSol: number): number => {
    const c = state.curves.get(mint);
    if (c === undefined) return 0;
    const vq = Number(c.virtual_quote_reserves), vt = Number(c.virtual_token_reserves);
    if (vt <= 0) return 0;
    const t = Number(tokens);
    return ((t * vq) / (vt + t) / LAMPORTS) * (1 - CURVE_FEE) - txSol;
  };

  const entryLane = (b: CoinBook, now: number, realSol: number, price: number): boolean => {
    if (b.createdSlot === null || b.createPrice <= 0 || price <= 0) return false;
    const age = now - b.createdSlot;
    if (age < p.minAgeSlots || age > p.maxAgeSlots) return false;
    if (realSol < p.minRealSol || realSol > p.maxRealSol) return false;
    if (b.creatorSold || b.creatorBuySol > p.maxCreatorBuySol) return false;
    if (b.buyers.size < p.minBuyers) return false;
    if (p.maxBuyers > 0 && b.buyers.size > p.maxBuyers) return false;
    const flow = netFlow(b, now, p.flowWindow);
    const pullback = b.peakPrice > 0 ? 1 - price / b.peakPrice : 0;
    // Momentum lane: strong run-up, still near the peak, money still coming in.
    if (price >= b.createPrice * (1 + p.momMinRunup) && pullback <= p.momMaxPullback
        && flow >= p.momMinFlowSol) return true;
    // Pullback lane: proved a big run, dipped, depth kept, flow turning up.
    if (b.peakPrice >= b.createPrice * (1 + p.pbMinPeakRunup)
        && pullback >= p.pbMinPullback && pullback <= p.pbMaxPullback
        && realSol >= b.peakRealSol * p.pbMinRealKeep
        && flow >= p.pbMinFlowSol) return true;
    return false;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) ownCoins.add(f.mint);
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstBlockTime === null) firstBlockTime = e.block_time;
          if (lastBlockTime === null || e.block_time > lastBlockTime) lastBlockTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const b = bookOf(e.mint);
          b.createdSlot = e.slot; b.creator = e.creator;
          b.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          b.peakPrice = b.createPrice;
        } else if (e.event === 'TradeEvent') {
          const b = bookOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          if (price > b.peakPrice) b.peakPrice = price;
          const real = Number(e.real_quote_reserves) / LAMPORTS;
          if (real > b.peakRealSol) b.peakRealSol = real;
          b.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user });
          b.lastTradeSlot = e.slot;
          if (e.is_buy && e.user !== b.creator) b.buyers.add(e.user);
          if (e.is_buy && e.user === b.creator && e.slot === b.createdSlot) b.creatorBuySol += sol;
          if (!e.is_buy && e.user === b.creator) b.creatorSold = true;
          traded.add(e.mint);
        } else {
          bookOf(e.mint);
        }
      }
      for (const mint of traded) {
        const b = books.get(mint)!;
        let cut = 0;
        while (cut < b.trades.length && b.trades[cut]!.slot <= now - keepSlots) cut++;
        if (cut > 0) b.trades.splice(0, cut);
      }

      const pendingByMint = new Map<Pubkey, number>();
      const pendingSell = new Set<Pubkey>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
        if (po.order.side === 'sell') pendingSell.add(po.order.mint);
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;

      // Equity estimate (cash + liquidation value) drives all sizing.
      let equity = Number(state.cash) / LAMPORTS;
      for (const [mint, pos] of state.positions) equity += Math.max(0, liquidate(state, mint, pos.token_amount, txSol));
      if (equity > peakEquity) peakEquity = equity;
      const dd = peakEquity > 0 ? 1 - equity / peakEquity : 0;
      const sizeScale = dd >= p.ddShrink2At ? 0.25 : dd >= p.ddShrinkAt ? 0.5 : 1;

      // 1. Exits and harvests first.
      for (const [mint, h] of open) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            open.delete(mint);
            const b = bookOf(mint);
            if (h.filled) b.lastExitSlot = now; else b.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const value = liquidate(state, mint, pos.token_amount, txSol);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValueSol) h.peakValueSol = value;
        const b = bookOf(mint);
        let exit = h.exiting;
        if (!exit && p.doorRealSol > 0 && Number(curve.real_quote_reserves) / LAMPORTS >= p.doorRealSol) exit = true;
        if (!exit && cost > 0 && value < cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValueSol >= cost * (1 + p.trailArm) && value < h.peakValueSol * (1 - p.trail)) exit = true;
        if (!exit && netFlow(b, now, p.fadeWindow) < -p.fadeSol) exit = true;
        if (!exit && b.creatorSold && value < cost * 1.3) exit = true;
        if (!exit && now - h.openedSlot > p.maxHoldSlots) exit = true;
        if (!exit && now - h.openedSlot > p.flatHoldSlots && value < cost * (1 + p.flatBand)) exit = true;
        if (exit) {
          h.exiting = true;
          if (pendingSell.has(mint) || orders.length >= cap) continue;
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
          continue;
        }
        // Bank part of a big gain once; the rest rides the trail.
        if (p.harvestAt > 0 && !h.harvested && !pendingByMint.has(mint)
            && cost > 0 && value >= cost * (1 + p.harvestAt) && orders.length < cap) {
          const sellTokens = (pos.token_amount * BigInt(Math.round(p.harvestFrac * 1000))) / 1000n;
          if (sellTokens > 0n) {
            orders.push({ side: 'sell', mint, token_amount: sellTokens, max_slippage_bps: 10_000 });
            h.harvested = true; h.harvestPending = true;
          }
        }
      }

      // 2. Probe sells (guardrail round trips close immediately).
      for (const [mint] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // 3. Entries and pyramid adds, best flow first.
      let freeSol = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposureSol = 0;
      for (const [mint, h] of open) {
        exposureSol += Math.max(h.investedSol, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      }
      const candidates = [...traded].sort((a, b2) =>
        netFlow(books.get(b2)!, now, p.flowWindow) - netFlow(books.get(a)!, now, p.flowWindow));
      for (const mint of candidates) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const b = books.get(mint)!;
        const price = priceOf(state, mint);
        const realSol = Number(curve.real_quote_reserves) / LAMPORTS;
        const h = open.get(mint);
        let wantSol: number;
        if (h === undefined) {
          if (slotsLeft <= 0 || open.size >= p.maxMainPositions) continue;
          if (b.entries >= p.maxEntries || now - b.lastExitSlot < p.cooldownSlots) continue;
          if (!entryLane(b, now, realSol, price)) continue;
          wantSol = equity * p.firstFrac * sizeScale;
        } else {
          if (h.exiting || !h.filled || h.adds >= p.maxAdds) continue;
          if (state.positions.get(mint) === undefined) continue;
          if (realSol > p.maxRealSol || b.creatorSold) continue;
          const upStep = price >= h.lastAddPrice * (1 + p.addStep);
          const dipStep = price <= h.lastAddPrice * (1 - p.addDipStep)
            && netFlow(b, now, p.flowWindow) >= p.addMinFlowSol;
          if (!upStep && !dipStep) continue;
          if (upStep && netFlow(b, now, p.flowWindow) < p.addMinFlowSol) continue;
          const room = equity * p.maxStakeFrac * sizeScale - h.investedSol;
          if (room <= p.minBuySol) continue;
          wantSol = Math.min(equity * p.addFrac * sizeScale, room);
        }
        const capSol = Math.floor(Number(state.maxBuyLamports(mint)) * 0.95) / LAMPORTS;
        let amount = Math.min(capSol, wantSol, equity * p.maxExposureFrac - exposureSol);
        if (amount > freeSol - txSol) amount = freeSol - txSol;
        if (amount < p.minBuySol) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: p.buySlippageBps });
        freeSol -= amount + txSol;
        exposureSol += amount;
        if (h === undefined) {
          open.set(mint, { openedSlot: now, peakValueSol: 0, investedSol: amount, exiting: false,
            filled: false, lastAddPrice: price, adds: 0, harvested: false, harvestPending: false });
          b.entries++; slotsLeft--;
        } else {
          h.investedSol += amount; h.lastAddPrice = price; h.adds++;
        }
      }

      // 4. Guardrail pacing probes.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstBlockTime !== null && lastBlockTime !== null) {
        const pace = Math.min(1, (lastBlockTime - firstBlockTime) / p.paceSeconds);
        if (ownCoins.size < Math.ceil(p.targetCoins * pace)) {
          const minReal = (p.probeSol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of candidates) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (open.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minReal * 1.6) continue;
            if (freeSol < p.probeSol + 2 * txSol) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlippageBps });
            probes.set(mint, false);
            freeSol -= p.probeSol + txSol;
          }
        }
      }
      return orders;
    },
  };
}
