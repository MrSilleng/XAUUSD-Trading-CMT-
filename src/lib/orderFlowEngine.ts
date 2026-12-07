import type {
  Candle,
  InstitutionalConfluence,
  InstitutionalConfluenceDriver,
  OrderFlowAbsorptionZone,
  OrderFlowBar,
  OrderFlowClassification,
  OrderFlowSummary,
  OrderSide,
  OrderType,
  TradeOrder,
} from '../types/market';
import type { SmcOverlayResult } from './smcEngine';

const OUNCES_PER_LOT = 100; // 1.00 XAUUSD standard lot = 100 troy ounces
const LEVERAGE = 100;

/**
 * Computes deterministic XAUUSD Order Flow analytics (Volume Delta, CVD,
 * Buy/Sell Pressure, and Absorption Nodes) directly from live OHLCV candles.
 */
export function computeOrderFlow(candles: Candle[]): OrderFlowSummary {
  if (!candles || candles.length === 0) {
    return {
      totalBuyVol: 0,
      totalSellVol: 0,
      netDelta: 0,
      cvd: 0,
      cvdSlope: 'FLAT',
      buyPressurePct: 50,
      imbalanceBias: 'BALANCED FLOW',
      latestFlowSignal: 'Balanced',
      bars: [],
      absorptionZones: [],
    };
  }

  const recent = candles.slice(-80);
  const avgVol =
    recent.reduce((acc, c) => acc + Math.max(1, c.volume || 1), 0) / recent.length;

  let cvd = 0;
  let totalBuyVol = 0;
  let totalSellVol = 0;
  const bars: OrderFlowBar[] = [];

  for (const c of recent) {
    const range = Math.max(0.01, c.high - c.low);
    const body = Math.abs(c.close - c.open);
    const vol = Math.max(1, c.volume || Math.round(range * 100));

    // Close location value (CLV) in [0, 1] + candle polarity weighting
    const closeLoc = Math.min(1, Math.max(0, (c.close - c.low) / range));
    const bodyRatio = Math.min(1, body / range);
    const dirWeight = c.close >= c.open ? 0.5 + 0.35 * bodyRatio : 0.5 - 0.35 * bodyRatio;
    const buyRatio = Math.min(0.92, Math.max(0.08, closeLoc * 0.65 + dirWeight * 0.35));

    const buyVol = Math.round(vol * buyRatio);
    const sellVol = Math.max(0, Math.round(vol - buyVol));
    const delta = buyVol - sellVol;
    cvd += delta;
    totalBuyVol += buyVol;
    totalSellVol += sellVol;

    const imbalancePct = vol > 0 ? (delta / vol) * 100 : 0;

    // Detect absorption vs aggressive initiative flow
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;
    const isHighVol = vol >= avgVol * 1.25;

    let classification: OrderFlowClassification = 'Balanced';
    if (isHighVol && lowerWick > body * 1.1 && c.close >= c.open - range * 0.15) {
      classification = 'Buy Absorption';
    } else if (isHighVol && upperWick > body * 1.1 && c.close <= c.open + range * 0.15) {
      classification = 'Sell Absorption';
    } else if (imbalancePct >= 22) {
      classification = 'Aggressive Buy';
    } else if (imbalancePct <= -22) {
      classification = 'Aggressive Sell';
    }

    bars.push({
      time: c.time,
      close: c.close,
      high: c.high,
      low: c.low,
      volume: vol,
      buyVol,
      sellVol,
      delta,
      cvd,
      imbalancePct,
      classification,
    });
  }

  const totalVol = totalBuyVol + totalSellVol;
  const buyPressurePct = totalVol > 0 ? (totalBuyVol / totalVol) * 100 : 50;
  const netDelta = totalBuyVol - totalSellVol;

  const imbalanceBias =
    buyPressurePct >= 54
      ? 'BUYERS IN CONTROL'
      : buyPressurePct <= 46
      ? 'SELLERS IN CONTROL'
      : 'BALANCED FLOW';

  const recent10 = bars.slice(-10);
  const recentDeltaSum = recent10.reduce((acc, b) => acc + b.delta, 0);
  const recentVolSum = Math.max(1, recent10.reduce((acc, b) => acc + b.volume, 0));
  const recentImbalance = recentDeltaSum / recentVolSum;
  const cvdSlope: OrderFlowSummary['cvdSlope'] =
    recentImbalance >= 0.06 ? 'RISING' : recentImbalance <= -0.06 ? 'FALLING' : 'FLAT';

  const latestFlowSignal: OrderFlowClassification =
    bars.length > 0 ? bars[bars.length - 1].classification : 'Balanced';

  // Cluster recent volume by rounded $2.00 price buckets to surface key absorption nodes
  const bucketSize = 2.0;
  const buckets = new Map<number, { vol: number; delta: number }>();
  for (const b of bars.slice(-40)) {
    const bucketPrice = Math.round(b.close / bucketSize) * bucketSize;
    const cur = buckets.get(bucketPrice) ?? { vol: 0, delta: 0 };
    cur.vol += b.volume;
    cur.delta += b.delta;
    buckets.set(bucketPrice, cur);
  }

  const absorptionZones: OrderFlowAbsorptionZone[] = Array.from(buckets.entries())
    .map(([priceLevel, stats]) => {
      const ratio = stats.vol > 0 ? stats.delta / stats.vol : 0;
      return {
        priceLevel,
        totalVolume: stats.vol,
        netDelta: stats.delta,
        bias:
          ratio >= 0.12
            ? ('Demand Absorption' as const)
            : ratio <= -0.12
            ? ('Supply Absorption' as const)
            : ('Balanced Node' as const),
      };
    })
    .sort((a, b) => b.totalVolume - a.totalVolume)
    .slice(0, 5);

  return {
    totalBuyVol,
    totalSellVol,
    netDelta,
    cvd,
    cvdSlope,
    buyPressurePct,
    imbalanceBias,
    latestFlowSignal,
    bars: bars.slice().reverse(), // most recent first for tape display
    absorptionZones,
  };
}

/**
 * Unifies SMC/ICT structural analysis (BOS/CHoCH, Order Blocks, FVGs, Sweeps,
 * Dealing Range, OTE 0.62-0.79) with Institutional Order Flow (Delta, CVD Slope,
 * CVD Divergence, and High-Volume Absorption Nodes).
 */
export function computeInstitutionalConfluence(
  candles: Candle[],
  smc: SmcOverlayResult,
  precomputedFlow?: OrderFlowSummary
): InstitutionalConfluence {
  const flow = precomputedFlow ?? computeOrderFlow(candles);
  const s = smc.summary;
  const lastPrice = candles.length > 0 ? candles[candles.length - 1].close : s.liveSetup.entry;

  // Detect recent price vs CVD divergence across last 12 bars
  let divergence: InstitutionalConfluence['divergence'] = 'NONE';
  if (candles.length >= 12 && flow.bars.length >= 12) {
    const chrono = flow.bars.slice(0, 12).reverse();
    const priceChange = chrono[chrono.length - 1].close - chrono[0].close;
    const cvdChange = chrono[chrono.length - 1].cvd - chrono[0].cvd;
    if (priceChange < -1.5 && cvdChange > 0) {
      divergence = 'BULLISH CVD DIVERGENCE';
    } else if (priceChange > 1.5 && cvdChange < 0) {
      divergence = 'BEARISH CVD DIVERGENCE';
    }
  }

  // Check proximity to active OB / FVG / Supply-Demand boxes
  const poiThreshold = Math.max(4, lastPrice * 0.0022);
  const nearBullPoi = smc.boxes.some((bx) => {
    const label = (bx.text ?? '').toLowerCase();
    return (
      (bx.kind === 'OB' || bx.kind === 'FVG' || bx.kind === 'SD') &&
      (label.includes('bull') || label.includes('demand')) &&
      lastPrice >= bx.bot - poiThreshold &&
      lastPrice <= bx.top + poiThreshold
    );
  });
  const nearBearPoi = smc.boxes.some((bx) => {
    const label = (bx.text ?? '').toLowerCase();
    return (
      (bx.kind === 'OB' || bx.kind === 'FVG' || bx.kind === 'SD') &&
      (label.includes('bear') || label.includes('supply')) &&
      lastPrice >= bx.bot - poiThreshold &&
      lastPrice <= bx.top + poiThreshold
    );
  });

  // Check recent liquidity sweeps / stop hunts
  const recentStart = Math.max(0, candles.length - 14);
  const recentBullSweep = smc.labels.some(
    (lb) =>
      lb.x >= recentStart &&
      (lb.kind === 'SWEEP' || lb.kind === 'HUNT') &&
      lb.position === 'below'
  );
  const recentBearSweep = smc.labels.some(
    (lb) =>
      lb.x >= recentStart &&
      (lb.kind === 'SWEEP' || lb.kind === 'HUNT') &&
      lb.position === 'above'
  );

  // Check nearby absorption nodes
  const nearDemandAbs = flow.absorptionZones.some(
    (z) => z.bias === 'Demand Absorption' && Math.abs(z.priceLevel - lastPrice) <= poiThreshold * 1.4
  );
  const nearSupplyAbs = flow.absorptionZones.some(
    (z) => z.bias === 'Supply Absorption' && Math.abs(z.priceLevel - lastPrice) <= poiThreshold * 1.4
  );

  // Score SMC directional weight (0-100) and Order Flow directional weight (0-100)
  let bullFlowPts = 0;
  let bearFlowPts = 0;
  if (flow.imbalanceBias === 'BUYERS IN CONTROL') bullFlowPts += 35;
  else if (flow.imbalanceBias === 'SELLERS IN CONTROL') bearFlowPts += 35;
  else {
    bullFlowPts += 15;
    bearFlowPts += 15;
  }

  if (flow.cvdSlope === 'RISING') bullFlowPts += 25;
  else if (flow.cvdSlope === 'FALLING') bearFlowPts += 25;

  if (
    flow.latestFlowSignal === 'Aggressive Buy' ||
    flow.latestFlowSignal === 'Buy Absorption'
  ) {
    bullFlowPts += 20;
  } else if (
    flow.latestFlowSignal === 'Aggressive Sell' ||
    flow.latestFlowSignal === 'Sell Absorption'
  ) {
    bearFlowPts += 20;
  }

  if (nearDemandAbs) bullFlowPts += 20;
  if (nearSupplyAbs) bearFlowPts += 20;
  if (divergence === 'BULLISH CVD DIVERGENCE') bullFlowPts += 15;
  if (divergence === 'BEARISH CVD DIVERGENCE') bearFlowPts += 15;

  bullFlowPts = Math.min(100, bullFlowPts);
  bearFlowPts = Math.min(100, bearFlowPts);

  const smcIsBull = s.liveSetup.bias === 'BULLISH' || s.trendLabel === 'BULLISH';
  const smcIsBear = s.liveSetup.bias === 'BEARISH' || s.trendLabel === 'BEARISH';
  const flowIsBull = bullFlowPts >= bearFlowPts + 10;
  const flowIsBear = bearFlowPts >= bullFlowPts + 10;

  let alignment: InstitutionalConfluence['alignment'] = 'NEUTRAL';
  if (smcIsBull && flowIsBull) alignment = 'ALIGNED BULLISH';
  else if (smcIsBear && flowIsBear) alignment = 'ALIGNED BEARISH';
  else if ((smcIsBull && flowIsBear) || (smcIsBear && flowIsBull) || divergence !== 'NONE') {
    alignment = 'DIVERGENT';
  }

  const smcScore = s.liveSetup.confirmationPct;
  const recommendedSide: OrderSide =
    alignment === 'ALIGNED BULLISH'
      ? 'BUY'
      : alignment === 'ALIGNED BEARISH'
      ? 'SELL'
      : bullFlowPts > bearFlowPts + 25
      ? 'BUY'
      : bearFlowPts > bullFlowPts + 25
      ? 'SELL'
      : s.liveSetup.bias === 'BEARISH'
      ? 'SELL'
      : 'BUY';

  const orderFlowScore = recommendedSide === 'BUY' ? bullFlowPts : bearFlowPts;
  const combinedScore = Math.min(
    100,
    Math.round(smcScore * 0.55 + orderFlowScore * 0.45 + (alignment.startsWith('ALIGNED') ? 8 : 0))
  );

  let verdict: InstitutionalConfluence['verdict'] = 'NEUTRAL / BALANCED';
  if (alignment === 'ALIGNED BULLISH') {
    verdict =
      combinedScore >= 78 || (s.oteStatus === 'OTE BUY' && nearDemandAbs)
        ? 'STRONG ACCUMULATION'
        : 'BULLISH ALIGNED';
  } else if (alignment === 'ALIGNED BEARISH') {
    verdict =
      combinedScore >= 78 || (s.oteStatus === 'OTE SELL' && nearSupplyAbs)
        ? 'STRONG DISTRIBUTION'
        : 'BEARISH ALIGNED';
  } else if (divergence === 'BULLISH CVD DIVERGENCE' || nearDemandAbs) {
    verdict = 'BULLISH ABSORPTION';
  } else if (divergence === 'BEARISH CVD DIVERGENCE' || nearSupplyAbs) {
    verdict = 'BEARISH ABSORPTION';
  }

  // POI Confluence narrative
  const poiTags: string[] = [];
  if (s.oteStatus !== 'NONE') {
    poiTags.push(`${s.oteStatus} (0.705 $${s.oteSweetSpot?.toFixed(2) ?? '—'})`);
  } else {
    poiTags.push(`${s.zonePosition} Range`);
  }
  if (recommendedSide === 'BUY' && nearBullPoi) poiTags.push('Bullish OB/FVG');
  if (recommendedSide === 'SELL' && nearBearPoi) poiTags.push('Bearish OB/FVG');
  if (recommendedSide === 'BUY' && recentBullSweep) poiTags.push('SSL Sweep');
  if (recommendedSide === 'SELL' && recentBearSweep) poiTags.push('BSL Sweep');
  if (nearDemandAbs) poiTags.push('Demand Absorption');
  if (nearSupplyAbs) poiTags.push('Supply Absorption');
  const poiConfluence = poiTags.join(' + ');

  // Execution levels aligned to recommended side
  const riskSpan = Math.max(2, Math.abs(s.liveSetup.entry - s.liveSetup.sl));
  const useSweetSpot =
    (recommendedSide === 'BUY' && s.oteStatus === 'OTE BUY' && s.oteSweetSpot) ||
    (recommendedSide === 'SELL' && s.oteStatus === 'OTE SELL' && s.oteSweetSpot);

  const recommendedEntry = useSweetSpot
    ? Number(s.oteSweetSpot!.toFixed(2))
    : Number(lastPrice.toFixed(2));
  const matchesSmcSide =
    (recommendedSide === 'BUY' && s.liveSetup.bias === 'BULLISH') ||
    (recommendedSide === 'SELL' && s.liveSetup.bias === 'BEARISH');
  const recommendedSl = matchesSmcSide
    ? s.liveSetup.sl
    : Number(
        (recommendedSide === 'BUY'
          ? recommendedEntry - riskSpan
          : recommendedEntry + riskSpan
        ).toFixed(2)
      );
  const slDist = Math.max(1.5, Math.abs(recommendedEntry - recommendedSl));
  const recommendedTp1 = Number(
    (recommendedSide === 'BUY'
      ? recommendedEntry + slDist * 2.0
      : recommendedEntry - slDist * 2.0
    ).toFixed(2)
  );
  const recommendedTp2 = Number(
    (recommendedSide === 'BUY'
      ? recommendedEntry + slDist * 3.5
      : recommendedEntry - slDist * 3.5
    ).toFixed(2)
  );

  const drivers: InstitutionalConfluenceDriver[] = [
    {
      label: 'SMC Structure & Dealing Range',
      reading: `${s.trendLabel} · ${s.zonePosition} (${s.activeBullOBs} Bull / ${s.activeBearOBs} Bear OB)`,
      impact:
        s.trendLabel === 'BULLISH'
          ? 'BULLISH'
          : s.trendLabel === 'BEARISH'
          ? 'BEARISH'
          : 'NEUTRAL',
    },
    {
      label: 'OTE & Institutional POI',
      reading:
        s.oteStatus !== 'NONE'
          ? `${s.oteStatus} · 0.705 $${s.oteSweetSpot?.toFixed(2) ?? '—'}`
          : nearBullPoi
          ? 'Testing Bullish OB / FVG'
          : nearBearPoi
          ? 'Testing Bearish OB / FVG'
          : `${s.activeFVGs} FVG · ${s.activeBSL} BSL / ${s.activeSSL} SSL`,
      impact:
        s.oteStatus === 'OTE BUY' || nearBullPoi
          ? 'BULLISH'
          : s.oteStatus === 'OTE SELL' || nearBearPoi
          ? 'BEARISH'
          : 'NEUTRAL',
    },
    {
      label: 'Volume Delta & Buy Pressure',
      reading: `${flow.netDelta >= 0 ? '+' : ''}${flow.netDelta.toLocaleString()} Δ (${flow.buyPressurePct.toFixed(1)}% Buy)`,
      impact:
        flow.imbalanceBias === 'BUYERS IN CONTROL'
          ? 'BULLISH'
          : flow.imbalanceBias === 'SELLERS IN CONTROL'
          ? 'BEARISH'
          : 'NEUTRAL',
    },
    {
      label: 'CVD Slope & Divergence',
      reading:
        divergence !== 'NONE'
          ? `${divergence} (CVD ${flow.cvd >= 0 ? '+' : ''}${flow.cvd.toLocaleString()})`
          : `CVD ${flow.cvdSlope} (${flow.cvd >= 0 ? '+' : ''}${flow.cvd.toLocaleString()})`,
      impact:
        divergence === 'BULLISH CVD DIVERGENCE' || flow.cvdSlope === 'RISING'
          ? 'BULLISH'
          : divergence === 'BEARISH CVD DIVERGENCE' || flow.cvdSlope === 'FALLING'
          ? 'BEARISH'
          : 'NEUTRAL',
    },
    {
      label: 'Absorption & Liquidity Sweep',
      reading: nearDemandAbs
        ? `Demand Absorption · ${flow.latestFlowSignal}`
        : nearSupplyAbs
        ? `Supply Absorption · ${flow.latestFlowSignal}`
        : recentBullSweep
        ? `SSL Sweep · ${flow.latestFlowSignal}`
        : recentBearSweep
        ? `BSL Sweep · ${flow.latestFlowSignal}`
        : flow.latestFlowSignal,
      impact:
        nearDemandAbs || recentBullSweep || flow.latestFlowSignal.includes('Buy')
          ? 'BULLISH'
          : nearSupplyAbs || recentBearSweep || flow.latestFlowSignal.includes('Sell')
          ? 'BEARISH'
          : 'NEUTRAL',
    },
  ];

  return {
    verdict,
    alignment,
    combinedScore,
    smcScore,
    orderFlowScore,
    cvdSlope: flow.cvdSlope,
    divergence,
    latestFlowSignal: flow.latestFlowSignal,
    poiConfluence,
    recommendedSide,
    recommendedEntry,
    recommendedSl,
    recommendedTp1,
    recommendedTp2,
    drivers,
  };
}

export function calculateUnrealizedPnl(order: TradeOrder, currentPrice: number): number {
  if (!currentPrice || currentPrice <= 0) return 0;
  if (order.status === 'CLOSED') return order.realizedPnl;
  if (order.status !== 'OPEN') return 0;
  const diff =
    order.side === 'BUY' ? currentPrice - order.entryPrice : order.entryPrice - currentPrice;
  return diff * order.lots * OUNCES_PER_LOT;
}

export function calculateNotionalAndMargin(price: number, lots: number) {
  const safePrice = Math.max(0, price);
  const safeLots = Math.max(0, lots);
  const notionalUsd = safePrice * safeLots * OUNCES_PER_LOT;
  const requiredMargin = notionalUsd / LEVERAGE;
  return { notionalUsd, requiredMargin, ounces: safeLots * OUNCES_PER_LOT };
}

export function validateOrderParameters(params: {
  side: OrderSide;
  orderType: OrderType;
  lots: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  spotPrice: number;
}): string | null {
  const { side, orderType, lots, entryPrice, stopLoss, takeProfit, spotPrice } = params;

  if (!Number.isFinite(lots) || lots < 0.01 || lots > 100) {
    return 'Lot size must be between 0.01 and 100.00 lots.';
  }
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return 'Entry price must be greater than $0.00.';
  }

  if (orderType === 'LIMIT' && spotPrice > 0) {
    if (side === 'BUY' && entryPrice >= spotPrice) {
      return `Buy Limit entry ($${entryPrice.toFixed(2)}) must be below live spot ($${spotPrice.toFixed(2)}). Use Buy Stop to enter above spot.`;
    }
    if (side === 'SELL' && entryPrice <= spotPrice) {
      return `Sell Limit entry ($${entryPrice.toFixed(2)}) must be above live spot ($${spotPrice.toFixed(2)}). Use Sell Stop to enter below spot.`;
    }
  }

  if (orderType === 'STOP' && spotPrice > 0) {
    if (side === 'BUY' && entryPrice <= spotPrice) {
      return `Buy Stop entry ($${entryPrice.toFixed(2)}) must be above live spot ($${spotPrice.toFixed(2)}). Use Buy Limit to enter below spot.`;
    }
    if (side === 'SELL' && entryPrice >= spotPrice) {
      return `Sell Stop entry ($${entryPrice.toFixed(2)}) must be below live spot ($${spotPrice.toFixed(2)}). Use Sell Limit to enter above spot.`;
    }
  }

  if (stopLoss > 0) {
    if (side === 'BUY' && stopLoss >= entryPrice) {
      return `Buy Stop Loss ($${stopLoss.toFixed(2)}) must be below entry ($${entryPrice.toFixed(2)}).`;
    }
    if (side === 'SELL' && stopLoss <= entryPrice) {
      return `Sell Stop Loss ($${stopLoss.toFixed(2)}) must be above entry ($${entryPrice.toFixed(2)}).`;
    }
  }

  if (takeProfit > 0) {
    if (side === 'BUY' && takeProfit <= entryPrice) {
      return `Buy Take Profit ($${takeProfit.toFixed(2)}) must be above entry ($${entryPrice.toFixed(2)}).`;
    }
    if (side === 'SELL' && takeProfit >= entryPrice) {
      return `Sell Take Profit ($${takeProfit.toFixed(2)}) must be below entry ($${entryPrice.toFixed(2)}).`;
    }
  }

  return null;
}

export function shouldFillPendingOrder(order: TradeOrder, spotPrice: number): boolean {
  if (order.status !== 'PENDING' || !spotPrice || spotPrice <= 0) return false;
  if (order.orderType === 'LIMIT') {
    return order.side === 'BUY'
      ? spotPrice <= order.entryPrice
      : spotPrice >= order.entryPrice;
  }
  if (order.orderType === 'STOP') {
    return order.side === 'BUY'
      ? spotPrice >= order.entryPrice
      : spotPrice <= order.entryPrice;
  }
  return false;
}

export function checkProtectionTrigger(
  order: TradeOrder,
  spotPrice: number
): { hit: 'TP' | 'SL'; closePrice: number; realizedPnl: number } | null {
  if (order.status !== 'OPEN' || !spotPrice || spotPrice <= 0) return null;

  if (order.side === 'BUY') {
    if (order.stopLoss > 0 && spotPrice <= order.stopLoss) {
      const realizedPnl = (order.stopLoss - order.entryPrice) * order.lots * OUNCES_PER_LOT;
      return { hit: 'SL', closePrice: order.stopLoss, realizedPnl };
    }
    if (order.takeProfit > 0 && spotPrice >= order.takeProfit) {
      const realizedPnl = (order.takeProfit - order.entryPrice) * order.lots * OUNCES_PER_LOT;
      return { hit: 'TP', closePrice: order.takeProfit, realizedPnl };
    }
  } else {
    if (order.stopLoss > 0 && spotPrice >= order.stopLoss) {
      const realizedPnl = (order.entryPrice - order.stopLoss) * order.lots * OUNCES_PER_LOT;
      return { hit: 'SL', closePrice: order.stopLoss, realizedPnl };
    }
    if (order.takeProfit > 0 && spotPrice <= order.takeProfit) {
      const realizedPnl = (order.entryPrice - order.takeProfit) * order.lots * OUNCES_PER_LOT;
      return { hit: 'TP', closePrice: order.takeProfit, realizedPnl };
    }
  }
  return null;
}

export function inferOrderTypeFromPrice(
  side: OrderSide,
  targetEntry: number,
  spotPrice: number
): OrderType {
  if (!spotPrice || spotPrice <= 0) return 'MARKET';
  const diff = Math.abs(targetEntry - spotPrice);
  if (diff <= 0.25) return 'MARKET';
  if (side === 'BUY') {
    return targetEntry < spotPrice ? 'LIMIT' : 'STOP';
  }
  return targetEntry > spotPrice ? 'LIMIT' : 'STOP';
}
