import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Download,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import {
  calculateNotionalAndMargin,
  calculateUnrealizedPnl,
  computeOrderFlow,
  inferOrderTypeFromPrice,
  validateOrderParameters,
} from '../lib/orderFlowEngine';
import type { SmcOverlayResult } from '../lib/smcEngine';
import type {
  AISignalResponse,
  Candle,
  InstitutionalConfluence,
  OrderPreset,
  OrderSide,
  OrderType,
  TimeframeKey,
  TradeOrder,
} from '../types/market';

interface OrderFlowViewProps {
  currentPrice: number;
  timeframe: TimeframeKey;
  candles: Candle[];
  orders: TradeOrder[];
  startingBalance: number;
  onStartingBalanceChange: (val: number) => void;
  autoExecuteOrders: boolean;
  onAutoExecuteOrdersChange: (enabled: boolean) => void;
  activeSignal: AISignalResponse | null;
  smcSummary: SmcOverlayResult['summary'];
  institutionalConfluence?: InstitutionalConfluence;
  presetOrder: OrderPreset | null;
  onClearPreset: () => void;
  onCreateOrder: (input: {
    side: OrderSide;
    orderType: OrderType;
    lots: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    timeframe: TimeframeKey;
    sourceLabel: string;
    notes: string;
  }) => Promise<void> | void;
  onModifyOrder: (
    orderId: string,
    stopLoss: number,
    takeProfit: number,
    notes: string
  ) => Promise<void> | void;
  onCloseOrder: (order: TradeOrder) => Promise<void> | void;
  onFillPendingOrder: (order: TradeOrder) => Promise<void> | void;
  onCancelOrder: (order: TradeOrder) => Promise<void> | void;
  onClearClosedOrders: () => Promise<void> | void;
}

type BlotterTab = 'open' | 'pending' | 'history';

const LOT_PRESETS = [0.01, 0.05, 0.1, 0.25, 0.5, 1.0];

export function OrderFlowView({
  currentPrice,
  timeframe,
  candles,
  orders,
  startingBalance,
  onStartingBalanceChange,
  autoExecuteOrders,
  onAutoExecuteOrdersChange,
  activeSignal,
  smcSummary,
  institutionalConfluence,
  presetOrder,
  onClearPreset,
  onCreateOrder,
  onModifyOrder,
  onCloseOrder,
  onFillPendingOrder,
  onCancelOrder,
  onClearClosedOrders,
}: OrderFlowViewProps) {
  const [side, setSide] = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [lots, setLots] = useState<string>('0.10');
  const [entryPrice, setEntryPrice] = useState<string>(
    currentPrice > 0 ? currentPrice.toFixed(2) : '2650.00'
  );
  const [stopLoss, setStopLoss] = useState<string>(
    currentPrice > 0 ? (currentPrice - 12).toFixed(2) : '2638.00'
  );
  const [takeProfit, setTakeProfit] = useState<string>(
    currentPrice > 0 ? (currentPrice + 24).toFixed(2) : '2674.00'
  );
  const [sourceLabel, setSourceLabel] = useState<string>('Manual Ticket');
  const [notes, setNotes] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formFeedback, setFormFeedback] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const [blotterTab, setBlotterTab] = useState<BlotterTab>('open');
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editSl, setEditSl] = useState<string>('');
  const [editTp, setEditTp] = useState<string>('');
  const [editNotes, setEditNotes] = useState<string>('');
  const [editingBalance, setEditingBalance] = useState<boolean>(false);
  const [balanceInput, setBalanceInput] = useState<string>(String(startingBalance));

  // Keep Market entry synced to live spot price
  useEffect(() => {
    if (orderType === 'MARKET' && currentPrice > 0) {
      setEntryPrice(currentPrice.toFixed(2));
    }
  }, [orderType, currentPrice]);

  // Hydrate ticket when routed from SignalPanel, MTF Matrix, or Position Calculator
  useEffect(() => {
    if (!presetOrder) return;
    const nextSide = presetOrder.side;
    const nextType =
      presetOrder.orderType ??
      inferOrderTypeFromPrice(nextSide, presetOrder.entryPrice, currentPrice);

    setSide(nextSide);
    setOrderType(nextType);
    setEntryPrice(
      nextType === 'MARKET' && currentPrice > 0
        ? currentPrice.toFixed(2)
        : presetOrder.entryPrice.toFixed(2)
    );
    setStopLoss(presetOrder.stopLoss > 0 ? presetOrder.stopLoss.toFixed(2) : '');
    setTakeProfit(presetOrder.takeProfit > 0 ? presetOrder.takeProfit.toFixed(2) : '');
    if (presetOrder.lots && presetOrder.lots >= 0.01) {
      setLots(presetOrder.lots.toFixed(2));
    }
    setSourceLabel(presetOrder.sourceLabel);
    setFormError(null);
    setFormFeedback(`Loaded levels from ${presetOrder.sourceLabel}`);
    onClearPreset();
  }, [presetOrder, currentPrice, onClearPreset]);

  const orderFlow = useMemo(() => computeOrderFlow(candles), [candles]);

  const openOrders = useMemo(
    () => orders.filter((o) => o.status === 'OPEN'),
    [orders]
  );
  const pendingOrders = useMemo(
    () => orders.filter((o) => o.status === 'PENDING'),
    [orders]
  );
  const historyOrders = useMemo(
    () => orders.filter((o) => o.status === 'CLOSED' || o.status === 'CANCELLED'),
    [orders]
  );

  const accountStats = useMemo(() => {
    const realizedPnl = historyOrders
      .filter((o) => o.status === 'CLOSED')
      .reduce((acc, o) => acc + o.realizedPnl, 0);
    const unrealizedPnl = openOrders.reduce(
      (acc, o) => acc + calculateUnrealizedPnl(o, currentPrice),
      0
    );
    const closedTrades = historyOrders.filter((o) => o.status === 'CLOSED');
    const wins = closedTrades.filter((o) => o.realizedPnl > 0).length;
    const winRatePct =
      closedTrades.length > 0 ? Math.round((wins / closedTrades.length) * 100) : 0;
    const openLots = openOrders.reduce((acc, o) => acc + o.lots, 0);
    const balance = startingBalance + realizedPnl;
    const equity = balance + unrealizedPnl;
    return {
      balance,
      equity,
      realizedPnl,
      unrealizedPnl,
      closedCount: closedTrades.length,
      wins,
      winRatePct,
      openLots,
    };
  }, [historyOrders, openOrders, currentPrice, startingBalance]);

  const lotsNum = Number(lots) || 0;
  const effectiveEntry =
    orderType === 'MARKET' && currentPrice > 0
      ? currentPrice
      : Number(entryPrice) || 0;
  const slNum = Number(stopLoss) || 0;
  const tpNum = Number(takeProfit) || 0;

  const { notionalUsd, requiredMargin, ounces } = calculateNotionalAndMargin(
    effectiveEntry,
    lotsNum
  );
  const slRiskUsd =
    slNum > 0 && effectiveEntry > 0
      ? Math.abs(effectiveEntry - slNum) * ounces
      : 0;
  const tpRewardUsd =
    tpNum > 0 && effectiveEntry > 0
      ? Math.abs(tpNum - effectiveEntry) * ounces
      : 0;
  const rrRatio = slRiskUsd > 0 && tpRewardUsd > 0 ? tpRewardUsd / slRiskUsd : 0;

  const applySpotDefaults = (targetSide: OrderSide) => {
    if (currentPrice <= 0) return;
    setSide(targetSide);
    setOrderType('MARKET');
    setEntryPrice(currentPrice.toFixed(2));
    if (targetSide === 'BUY') {
      setStopLoss((currentPrice - 12).toFixed(2));
      setTakeProfit((currentPrice + 24).toFixed(2));
    } else {
      setStopLoss((currentPrice + 12).toFixed(2));
      setTakeProfit((currentPrice - 24).toFixed(2));
    }
    setSourceLabel('Live Spot');
    setFormError(null);
  };

  const applyAiSignal = () => {
    if (!activeSignal) return;
    const nextSide: OrderSide =
      activeSignal.bias === 'SELL' || activeSignal.bias === 'STRONG SELL'
        ? 'SELL'
        : 'BUY';
    const nextType = inferOrderTypeFromPrice(
      nextSide,
      activeSignal.entryPrice,
      currentPrice
    );
    setSide(nextSide);
    setOrderType(nextType);
    setEntryPrice(
      nextType === 'MARKET' && currentPrice > 0
        ? currentPrice.toFixed(2)
        : activeSignal.entryPrice.toFixed(2)
    );
    setStopLoss(activeSignal.stopLoss.toFixed(2));
    setTakeProfit(activeSignal.takeProfit1.toFixed(2));
    setSourceLabel(`AI ${activeSignal.timeframe.toUpperCase()} ${activeSignal.bias}`);
    setFormError(null);
    setFormFeedback(`Loaded AI Signal (${activeSignal.timeframe.toUpperCase()})`);
  };

  const applyOteSetup = () => {
    const sweetSpot = smcSummary.oteSweetSpot;
    const sig = smcSummary.latestSignal;
    if (sig) {
      const nextSide: OrderSide = sig.dir === 1 ? 'BUY' : 'SELL';
      const targetEntry = sweetSpot ?? sig.entry;
      const nextType = inferOrderTypeFromPrice(nextSide, targetEntry, currentPrice);
      setSide(nextSide);
      setOrderType(nextType);
      setEntryPrice(
        nextType === 'MARKET' && currentPrice > 0
          ? currentPrice.toFixed(2)
          : targetEntry.toFixed(2)
      );
      setStopLoss(sig.sl.toFixed(2));
      setTakeProfit(sig.tp1.toFixed(2));
      setSourceLabel(
        smcSummary.oteStatus !== 'NONE'
          ? `${smcSummary.oteStatus} (${timeframe.toUpperCase()})`
          : `SMC OTE 0.705 (${timeframe.toUpperCase()})`
      );
      setFormError(null);
      setFormFeedback('Loaded SMC / OTE 0.705 levels');
      return;
    }

    if (sweetSpot) {
      const nextSide: OrderSide =
        smcSummary.oteStatus === 'OTE SELL' || smcSummary.trendLabel === 'BEARISH'
          ? 'SELL'
          : 'BUY';
      const nextType = inferOrderTypeFromPrice(nextSide, sweetSpot, currentPrice);
      setSide(nextSide);
      setOrderType(nextType);
      setEntryPrice(sweetSpot.toFixed(2));
      setStopLoss(
        (nextSide === 'BUY' ? sweetSpot - 12 : sweetSpot + 12).toFixed(2)
      );
      setTakeProfit(
        (nextSide === 'BUY' ? sweetSpot + 24 : sweetSpot - 24).toFixed(2)
      );
      setSourceLabel(`OTE 0.705 (${timeframe.toUpperCase()})`);
      setFormError(null);
      setFormFeedback('Loaded OTE 0.705 zone target');
    }
  };

  const applyInstitutionalSetup = () => {
    if (!institutionalConfluence) return;
    const nextSide = institutionalConfluence.recommendedSide;
    const nextType = inferOrderTypeFromPrice(
      nextSide,
      institutionalConfluence.recommendedEntry,
      currentPrice
    );
    setSide(nextSide);
    setOrderType(nextType);
    setEntryPrice(
      nextType === 'MARKET' && currentPrice > 0
        ? currentPrice.toFixed(2)
        : institutionalConfluence.recommendedEntry.toFixed(2)
    );
    setStopLoss(institutionalConfluence.recommendedSl.toFixed(2));
    setTakeProfit(institutionalConfluence.recommendedTp1.toFixed(2));
    setSourceLabel(`${institutionalConfluence.verdict} (${timeframe.toUpperCase()})`);
    setFormError(null);
    setFormFeedback(
      `Loaded ${institutionalConfluence.verdict} (${institutionalConfluence.combinedScore}%)`
    );
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormFeedback(null);

    const validationError = validateOrderParameters({
      side,
      orderType,
      lots: lotsNum,
      entryPrice: effectiveEntry,
      stopLoss: slNum,
      takeProfit: tpNum,
      spotPrice: currentPrice,
    });
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setSubmitting(true);
    try {
      await onCreateOrder({
        side,
        orderType,
        lots: Number(lotsNum.toFixed(2)),
        entryPrice: Number(effectiveEntry.toFixed(2)),
        stopLoss: slNum > 0 ? Number(slNum.toFixed(2)) : 0,
        takeProfit: tpNum > 0 ? Number(tpNum.toFixed(2)) : 0,
        timeframe,
        sourceLabel: sourceLabel.trim() || 'Manual Ticket',
        notes: notes.trim(),
      });
      setNotes('');
      setBlotterTab(orderType === 'MARKET' ? 'open' : 'pending');
      setFormFeedback(
        `${side} ${orderType} ${lotsNum.toFixed(2)} lots submitted at $${effectiveEntry.toFixed(2)}`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to submit order.');
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (order: TradeOrder) => {
    setEditingOrderId(order.id);
    setEditSl(order.stopLoss > 0 ? order.stopLoss.toFixed(2) : '');
    setEditTp(order.takeProfit > 0 ? order.takeProfit.toFixed(2) : '');
    setEditNotes(order.notes);
  };

  const saveEdit = async (order: TradeOrder) => {
    const nextSl = Number(editSl) || 0;
    const nextTp = Number(editTp) || 0;
    if (nextSl > 0) {
      if (order.side === 'BUY' && nextSl >= order.entryPrice) {
        setFormError('Updated Buy Stop Loss must remain below entry price.');
        return;
      }
      if (order.side === 'SELL' && nextSl <= order.entryPrice) {
        setFormError('Updated Sell Stop Loss must remain above entry price.');
        return;
      }
    }
    if (nextTp > 0) {
      if (order.side === 'BUY' && nextTp <= order.entryPrice) {
        setFormError('Updated Buy Take Profit must remain above entry price.');
        return;
      }
      if (order.side === 'SELL' && nextTp >= order.entryPrice) {
        setFormError('Updated Sell Take Profit must remain below entry price.');
        return;
      }
    }
    await onModifyOrder(order.id, nextSl, nextTp, editNotes.trim());
    setEditingOrderId(null);
    setFormError(null);
  };

  const exportHistoryCsv = () => {
    if (historyOrders.length === 0) return;
    const headers = [
      'OrderID',
      'CreatedAt',
      'ClosedAt',
      'Side',
      'OrderType',
      'Status',
      'Lots',
      'EntryPrice',
      'StopLoss',
      'TakeProfit',
      'ClosePrice',
      'RealizedPnlUSD',
      'Source',
    ];
    const rows = historyOrders.map((o) =>
      [
        o.id,
        o.createdAt,
        o.closedAt,
        o.side,
        o.orderType,
        o.status,
        o.lots.toFixed(2),
        o.entryPrice.toFixed(2),
        o.stopLoss.toFixed(2),
        o.takeProfit.toFixed(2),
        o.closePrice.toFixed(2),
        o.realizedPnl.toFixed(2),
        `"${o.sourceLabel.replace(/"/g, '""')}"`,
      ].join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `xauusd-order-history-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const hasOteSource = Boolean(smcSummary.oteSweetSpot || smcSummary.latestSignal);

  return (
    <div className="space-y-5">
      {/* Top Account & Order Flow Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Paper Balance</span>
            <button
              type="button"
              onClick={() => {
                setBalanceInput(String(startingBalance));
                setEditingBalance((v) => !v);
              }}
              className="text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:underline"
            >
              {editingBalance ? 'Cancel' : 'Set Base'}
            </button>
          </div>
          {editingBalance ? (
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min="100"
                step="500"
                value={balanceInput}
                onChange={(e) => setBalanceInput(e.target.value)}
                className="w-full h-8 px-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded"
              />
              <button
                type="button"
                onClick={() => {
                  const next = Math.max(100, Number(balanceInput) || 25000);
                  onStartingBalanceChange(next);
                  setEditingBalance(false);
                }}
                className="px-2.5 h-8 text-xs font-medium bg-amber-600 text-white rounded hover:bg-amber-700"
              >
                Save
              </button>
            </div>
          ) : (
            <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-50">
              ${accountStats.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          )}
          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Equity: ${accountStats.equity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>

        <div className="p-4 flex flex-col justify-between gap-1.5">
          <span className="text-xs text-slate-500 dark:text-slate-400">Unrealized P&L</span>
          <div
            className={`text-xl font-mono font-semibold tabular-nums ${
              accountStats.unrealizedPnl > 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : accountStats.unrealizedPnl < 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-slate-50'
            }`}
          >
            {accountStats.unrealizedPnl >= 0 ? '+' : '-'}$
            {Math.abs(accountStats.unrealizedPnl).toFixed(2)}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {openOrders.length} open · {accountStats.openLots.toFixed(2)} lots · {pendingOrders.length} working
          </div>
        </div>

        <div className="p-4 flex flex-col justify-between gap-1.5">
          <span className="text-xs text-slate-500 dark:text-slate-400">Realized P&L</span>
          <div
            className={`text-xl font-mono font-semibold tabular-nums ${
              accountStats.realizedPnl > 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : accountStats.realizedPnl < 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-slate-50'
            }`}
          >
            {accountStats.realizedPnl >= 0 ? '+' : '-'}$
            {Math.abs(accountStats.realizedPnl).toFixed(2)}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {accountStats.closedCount > 0
              ? `Win Rate ${accountStats.winRatePct}% (${accountStats.wins}/${accountStats.closedCount})`
              : 'No closed orders yet'}
          </div>
        </div>

        <div className="p-4 flex flex-col justify-between gap-1.5">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Session Volume Delta ({timeframe.toUpperCase()})
          </span>
          <div
            className={`text-xl font-mono font-semibold tabular-nums ${
              orderFlow.netDelta >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {orderFlow.netDelta >= 0 ? '+' : ''}
            {orderFlow.netDelta.toLocaleString()}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            CVD: {orderFlow.cvd >= 0 ? '+' : ''}
            {orderFlow.cvd.toLocaleString()}
          </div>
        </div>

        <div className="p-4 col-span-2 lg:col-span-1 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Order Flow Balance</span>
            <span className="font-mono tabular-nums">
              {orderFlow.buyPressurePct.toFixed(1)}% Buy
            </span>
          </div>
          <div className="h-2 w-full bg-red-500/70 rounded overflow-hidden flex">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${orderFlow.buyPressurePct}%` }}
            />
          </div>
          <div
            className={`text-xs font-semibold ${
              orderFlow.imbalanceBias === 'BUYERS IN CONTROL'
                ? 'text-emerald-600 dark:text-emerald-400'
                : orderFlow.imbalanceBias === 'SELLERS IN CONTROL'
                ? 'text-red-600 dark:text-red-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {orderFlow.imbalanceBias}
          </div>
        </div>
      </div>

      {/* Main 2-Column Order Entry & Blotter/Tape Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: XAUUSD Order Ticket */}
        <section
          aria-label="XAUUSD Order Entry Ticket"
          className="xl:col-span-4 border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] rounded-lg overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                XAUUSD Order Ticket
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Live Spot ${currentPrice > 0 ? currentPrice.toFixed(2) : '—'} · 1 Lot = 100 oz
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitOrder} className="p-5 space-y-4">
            {/* Quick-Fill Bar */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => applySpotDefaults(side)}
                className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                Use Spot
              </button>
              {activeSignal && activeSignal.bias !== 'NEUTRAL' && (
                <button
                  type="button"
                  onClick={applyAiSignal}
                  className="px-2.5 py-1.5 text-xs font-medium bg-amber-600 text-white rounded hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0"
                >
                  Load AI Signal
                </button>
              )}
              {hasOteSource && (
                <button
                  type="button"
                  onClick={applyOteSetup}
                  className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-amber-600 dark:text-amber-400 border border-amber-500/30 rounded hover:bg-amber-50 dark:hover:bg-amber-950/20 transition-colors whitespace-nowrap shrink-0"
                >
                  Load OTE Setup
                </button>
              )}
              {institutionalConfluence && (
                <button
                  type="button"
                  onClick={applyInstitutionalSetup}
                  className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 rounded hover:bg-emerald-50 dark:hover:bg-emerald-950/20 transition-colors whitespace-nowrap shrink-0"
                >
                  Load Institutional Setup
                </button>
              )}
            </div>

            {/* Side Selector */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setSide('BUY');
                  setFormError(null);
                }}
                className={`h-10 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-md border transition-colors ${
                  side === 'BUY'
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                BUY (Long)
              </button>
              <button
                type="button"
                onClick={() => {
                  setSide('SELL');
                  setFormError(null);
                }}
                className={`h-10 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-md border transition-colors ${
                  side === 'SELL'
                    ? 'bg-red-600 border-red-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <ArrowDownRight className="w-4 h-4" aria-hidden="true" />
                SELL (Short)
              </button>
            </div>

            {/* Order Type */}
            <div
              role="group"
              aria-label="Order Execution Type"
              className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-md border border-slate-200 dark:border-slate-800"
            >
              {(['MARKET', 'LIMIT', 'STOP'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setOrderType(t);
                    setFormError(null);
                    if (t === 'MARKET' && currentPrice > 0) {
                      setEntryPrice(currentPrice.toFixed(2));
                    }
                  }}
                  className={`py-1.5 text-xs font-medium rounded transition-colors ${
                    orderType === t
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            {/* Lot Size + Presets */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="order-lots-input"
                  className="text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  Volume (Standard Lots)
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {ounces.toFixed(1)} troy oz
                </span>
              </div>
              <input
                id="order-lots-input"
                type="number"
                min="0.01"
                max="100"
                step="0.01"
                value={lots}
                onChange={(e) => setLots(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              />
              <div className="grid grid-cols-6 gap-1">
                {LOT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setLots(preset.toFixed(2))}
                    className={`py-1 text-[11px] font-mono tabular-nums rounded border transition-colors ${
                      Math.abs(lotsNum - preset) < 0.001
                        ? 'border-amber-500 bg-amber-500/10 text-amber-600 dark:text-amber-400 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Prices */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {orderType === 'MARKET' ? 'Market Price' : `${orderType} Trigger`}
                </span>
                <input
                  type="number"
                  step="0.01"
                  value={entryPrice}
                  readOnly={orderType === 'MARKET'}
                  onChange={(e) => setEntryPrice(e.target.value)}
                  className={`w-full h-10 px-3 text-sm font-mono tabular-nums border rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    orderType === 'MARKET'
                      ? 'bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      : 'bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                  }`}
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Stop Loss
                </span>
                <input
                  type="number"
                  step="0.01"
                  placeholder="Optional"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Take Profit
                </span>
                <input
                  type="number"
                  step="0.01"
                  placeholder="Optional"
                  value={takeProfit}
                  onChange={(e) => setTakeProfit(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                />
              </label>
            </div>

            {/* Optional Note */}
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Execution Note (Optional)
              </span>
              <input
                type="text"
                maxLength={280}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. London OTE 0.705 pullback + Bullish OB"
                className="w-full h-9 px-3 text-xs bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              />
            </label>

            {/* Pre-Trade Risk Summary */}
            <div className="grid grid-cols-2 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden text-xs">
              <div className="p-2.5 bg-slate-50 dark:bg-[#0E131D]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Notional / Margin (1:100)
                </div>
                <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  ${Math.round(notionalUsd).toLocaleString()} / ${requiredMargin.toFixed(0)}
                </div>
              </div>
              <div className="p-2.5 bg-slate-50 dark:bg-[#0E131D]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Risk : Reward
                </div>
                <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {rrRatio > 0 ? `1 : ${rrRatio.toFixed(2)}` : '—'}
                </div>
              </div>
              <div className="p-2.5 bg-slate-50 dark:bg-[#0E131D]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  SL Risk
                </div>
                <div className="font-mono font-semibold tabular-nums text-red-600 dark:text-red-400 mt-0.5">
                  {slRiskUsd > 0 ? `-$${slRiskUsd.toFixed(2)}` : 'No SL'}
                </div>
              </div>
              <div className="p-2.5 bg-slate-50 dark:bg-[#0E131D]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  TP Target
                </div>
                <div className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {tpRewardUsd > 0 ? `+$${tpRewardUsd.toFixed(2)}` : 'No TP'}
                </div>
              </div>
            </div>

            {formError && (
              <div className="p-2.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
                {formError}
              </div>
            )}

            {formFeedback && !formError && (
              <div className="p-2.5 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-md">
                {formFeedback}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || currentPrice <= 0}
              className={`w-full h-11 text-xs font-semibold text-white rounded-md transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                side === 'BUY'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-red-600 hover:bg-red-700'
              }`}
            >
              {submitting
                ? 'Submitting Order...'
                : `Place ${side} ${orderType} Order (${lotsNum.toFixed(2)} Lots)`}
            </button>
          </form>
        </section>

        {/* Right: Blotter + Real-Time Order Flow Tape */}
        <div className="xl:col-span-8 space-y-5">
          {/* Card 1: Order & Position Blotter */}
          <section
            aria-label="Orders and Positions Blotter"
            className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] rounded-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Order Blotter Views"
                className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-md border border-slate-200 dark:border-slate-800"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={blotterTab === 'open'}
                  onClick={() => setBlotterTab('open')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    blotterTab === 'open'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Open Positions ({openOrders.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={blotterTab === 'pending'}
                  onClick={() => setBlotterTab('pending')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    blotterTab === 'pending'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Working Orders ({pendingOrders.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={blotterTab === 'history'}
                  onClick={() => setBlotterTab('history')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    blotterTab === 'history'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  History ({historyOrders.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoExecuteOrders}
                    onChange={(e) => onAutoExecuteOrdersChange(e.target.checked)}
                    className="w-3.5 h-3.5 rounded accent-amber-600"
                  />
                  <span>Auto-Fill & TP/SL</span>
                </label>

                {blotterTab === 'history' && historyOrders.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={exportHistoryCsv}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      CSV
                    </button>
                    <button
                      type="button"
                      onClick={onClearClosedOrders}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Clear
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Open Positions Tab */}
            {blotterTab === 'open' && (
              openOrders.length === 0 ? (
                <div className="py-10 px-6 text-center space-y-1.5">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    No open XAUUSD positions
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Submit a Market order or wait for a Limit/Stop order to fill against live spot (${currentPrice.toFixed(2)}).
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/50">
                      <tr className="h-9">
                        <th className="px-4 font-medium">Side / Source</th>
                        <th className="px-4 font-medium text-right">Lots</th>
                        <th className="px-4 font-medium text-right">Entry</th>
                        <th className="px-4 font-medium text-right">SL</th>
                        <th className="px-4 font-medium text-right">TP</th>
                        <th className="px-4 font-medium text-right">Live P&L</th>
                        <th className="px-4 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {openOrders.map((order) => {
                        const pnl = calculateUnrealizedPnl(order, currentPrice);
                        const slRisk =
                          order.stopLoss > 0
                            ? Math.abs(order.entryPrice - order.stopLoss) * order.lots * 100
                            : 0;
                        const rMult = slRisk > 0 ? pnl / slRisk : null;
                        const isEditing = editingOrderId === order.id;

                        return (
                          <tr key={order.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`font-semibold ${
                                    order.side === 'BUY'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-red-600 dark:text-red-400'
                                  }`}
                                >
                                  {order.side}
                                </span>
                                <span className="text-slate-400">·</span>
                                <span className="text-slate-600 dark:text-slate-300 truncate max-w-[140px]">
                                  {order.sourceLabel}
                                </span>
                              </div>
                              {order.notes && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                                  {order.notes}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {order.lots.toFixed(2)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              ${order.entryPrice.toFixed(2)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                              {isEditing ? (
                                <input
                                  type="number"
                                  step="0.01"
                                  value={editSl}
                                  onChange={(e) => setEditSl(e.target.value)}
                                  aria-label="Edit Stop Loss"
                                  className="w-20 h-7 px-1.5 text-right text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded"
                                />
                              ) : order.stopLoss > 0 ? (
                                `$${order.stopLoss.toFixed(2)}`
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                              {isEditing ? (
                                <input
                                  type="number"
                                  step="0.01"
                                  value={editTp}
                                  onChange={(e) => setEditTp(e.target.value)}
                                  aria-label="Edit Take Profit"
                                  className="w-20 h-7 px-1.5 text-right text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded"
                                />
                              ) : order.takeProfit > 0 ? (
                                `$${order.takeProfit.toFixed(2)}`
                              ) : (
                                '—'
                              )}
                            </td>
                            <td
                              className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${
                                pnl >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {pnl >= 0 ? '+' : '-'}${Math.abs(pnl).toFixed(2)}
                              {rMult !== null && (
                                <span className="block text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                  {rMult >= 0 ? '+' : ''}
                                  {rMult.toFixed(2)}R
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              {isEditing ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => saveEdit(order)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-amber-600 text-white rounded hover:bg-amber-700"
                                  >
                                    <Check className="w-3 h-3" aria-hidden="true" />
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingOrderId(null)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded"
                                  >
                                    <X className="w-3 h-3" aria-hidden="true" />
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => startEdit(order)}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400"
                                  >
                                    <Pencil className="w-3 h-3" aria-hidden="true" />
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onCloseOrder(order)}
                                    className="px-2.5 py-1 text-[11px] font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded hover:opacity-90 transition-opacity"
                                  >
                                    Close
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {/* Working Orders Tab */}
            {blotterTab === 'pending' && (
              pendingOrders.length === 0 ? (
                <div className="py-10 px-6 text-center space-y-1.5">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    No working Limit or Stop orders
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Place a Limit or Stop order (or load an OTE 0.705 pullback entry) to stage an automated trigger.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/50">
                      <tr className="h-9">
                        <th className="px-4 font-medium">Order / Source</th>
                        <th className="px-4 font-medium text-right">Lots</th>
                        <th className="px-4 font-medium text-right">Trigger</th>
                        <th className="px-4 font-medium text-right">Dist</th>
                        <th className="px-4 font-medium text-right">SL</th>
                        <th className="px-4 font-medium text-right">TP</th>
                        <th className="px-4 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {pendingOrders.map((order) => {
                        const dist = order.entryPrice - currentPrice;
                        const isEditing = editingOrderId === order.id;

                        return (
                          <tr key={order.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-4 py-2.5">
                              <span
                                className={`font-semibold ${
                                  order.side === 'BUY'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'
                                }`}
                              >
                                {order.side} {order.orderType}
                              </span>
                              <span className="text-slate-400 mx-1.5">·</span>
                              <span className="text-slate-600 dark:text-slate-300">
                                {order.sourceLabel}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {order.lots.toFixed(2)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                              ${order.entryPrice.toFixed(2)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {dist >= 0 ? '+' : ''}
                              {dist.toFixed(2)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                              {isEditing ? (
                                <input
                                  type="number"
                                  step="0.01"
                                  value={editSl}
                                  onChange={(e) => setEditSl(e.target.value)}
                                  aria-label="Edit Pending Stop Loss"
                                  className="w-20 h-7 px-1.5 text-right text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded"
                                />
                              ) : order.stopLoss > 0 ? (
                                `$${order.stopLoss.toFixed(2)}`
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                              {isEditing ? (
                                <input
                                  type="number"
                                  step="0.01"
                                  value={editTp}
                                  onChange={(e) => setEditTp(e.target.value)}
                                  aria-label="Edit Pending Take Profit"
                                  className="w-20 h-7 px-1.5 text-right text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded"
                                />
                              ) : order.takeProfit > 0 ? (
                                `$${order.takeProfit.toFixed(2)}`
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              {isEditing ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => saveEdit(order)}
                                    className="px-2 py-1 text-[11px] font-medium bg-amber-600 text-white rounded"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingOrderId(null)}
                                    className="px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 rounded"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => startEdit(order)}
                                    className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onFillPendingOrder(order)}
                                    className="text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline"
                                  >
                                    Fill Now
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onCancelOrder(order)}
                                    className="text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {/* Order History Tab */}
            {blotterTab === 'history' && (
              historyOrders.length === 0 ? (
                <div className="py-10 px-6 text-center space-y-1.5">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    No closed or cancelled orders yet
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Completed positions and cancelled working orders appear here with realized P&L.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/50">
                      <tr className="h-9">
                        <th className="px-4 font-medium">Closed</th>
                        <th className="px-4 font-medium">Side / Type</th>
                        <th className="px-4 font-medium">Status</th>
                        <th className="px-4 font-medium text-right">Lots</th>
                        <th className="px-4 font-medium text-right">Entry</th>
                        <th className="px-4 font-medium text-right">Close</th>
                        <th className="px-4 font-medium text-right">Realized P&L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {historyOrders.map((order) => (
                        <tr key={order.id} className="h-10 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {new Date(order.closedAt || order.updatedAt).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="px-4">
                            <span
                              className={`font-semibold ${
                                order.side === 'BUY'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {order.side}
                            </span>{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              {order.orderType}
                            </span>
                          </td>
                          <td className="px-4 font-mono text-slate-600 dark:text-slate-300">
                            {order.status}
                          </td>
                          <td className="px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {order.lots.toFixed(2)}
                          </td>
                          <td className="px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            ${order.entryPrice.toFixed(2)}
                          </td>
                          <td className="px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {order.closePrice > 0 ? `$${order.closePrice.toFixed(2)}` : '—'}
                          </td>
                          <td
                            className={`px-4 text-right font-mono font-semibold tabular-nums ${
                              order.status === 'CANCELLED'
                                ? 'text-slate-400'
                                : order.realizedPnl >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {order.status === 'CANCELLED'
                              ? '—'
                              : `${order.realizedPnl >= 0 ? '+' : '-'}$${Math.abs(order.realizedPnl).toFixed(2)}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </section>

          {/* Card 2: Live XAUUSD Volume Delta, CVD & Absorption Flow */}
          <section
            aria-label="XAUUSD Order Flow Volume Delta and Absorption"
            className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] rounded-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Volume Delta, CVD & Liquidity Absorption ({timeframe.toUpperCase()})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Real-time intrabar buy/sell pressure, cumulative delta, and high-volume absorption levels from XAUUSD OHLCV flow
                </p>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Buy {orderFlow.totalBuyVol.toLocaleString()} · Sell{' '}
                {orderFlow.totalSellVol.toLocaleString()} · CVD {orderFlow.cvdSlope}
              </div>
            </div>

            {institutionalConfluence && (
              <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0E131D] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    SMC × Order Flow Confluence:
                  </span>
                  <span
                    className={`font-semibold ${
                      institutionalConfluence.alignment === 'ALIGNED BULLISH'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : institutionalConfluence.alignment === 'ALIGNED BEARISH'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {institutionalConfluence.verdict} ({institutionalConfluence.alignment})
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-600 dark:text-slate-300">
                    {institutionalConfluence.poiConfluence}
                  </span>
                </div>
                <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  Score {institutionalConfluence.combinedScore}% ·{' '}
                  {institutionalConfluence.divergence !== 'NONE'
                    ? institutionalConfluence.divergence
                    : institutionalConfluence.latestFlowSignal}
                </div>
              </div>
            )}

            {orderFlow.bars.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Waiting for live XAUUSD candle volume...
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
                {/* Absorption Price Nodes */}
                <div className="lg:col-span-4 p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    High-Volume Absorption Nodes
                  </h3>
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <tr className="h-8">
                        <th className="text-left font-medium">Zone</th>
                        <th className="text-right font-medium">Delta</th>
                        <th className="text-right font-medium">Bias</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {orderFlow.absorptionZones.map((zone) => (
                        <tr key={zone.priceLevel} className="h-9">
                          <td className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            ${zone.priceLevel.toFixed(2)}
                          </td>
                          <td
                            className={`text-right font-mono tabular-nums ${
                              zone.netDelta >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {zone.netDelta >= 0 ? '+' : ''}
                            {zone.netDelta.toLocaleString()}
                          </td>
                          <td
                            className={`text-right font-medium ${
                              zone.bias === 'Demand Absorption'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : zone.bias === 'Supply Absorption'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {zone.bias === 'Demand Absorption'
                              ? 'Demand'
                              : zone.bias === 'Supply Absorption'
                              ? 'Supply'
                              : 'Balanced'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Bar-by-Bar Volume Delta Tape */}
                <div className="lg:col-span-8 overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/50">
                      <tr className="h-9">
                        <th className="px-3 font-medium">Bar Time</th>
                        <th className="px-3 font-medium text-right">Close</th>
                        <th className="px-3 font-medium text-right">Buy / Sell</th>
                        <th className="px-3 font-medium text-right">Delta</th>
                        <th className="px-3 font-medium text-right">CVD</th>
                        <th className="px-3 font-medium text-right">Flow Signal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {orderFlow.bars.slice(0, 12).map((bar) => {
                        const d = new Date(bar.time * 1000);
                        const timeLabel =
                          timeframe === '1d'
                            ? d.toISOString().slice(5, 10)
                            : d.toISOString().slice(11, 16);
                        const isPos = bar.delta >= 0;
                        return (
                          <tr
                            key={bar.time}
                            className="h-9 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          >
                            <td className="px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {timeLabel} UTC
                            </td>
                            <td className="px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              ${bar.close.toFixed(2)}
                            </td>
                            <td className="px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {bar.buyVol} / {bar.sellVol}
                            </td>
                            <td
                              className={`px-3 text-right font-mono font-semibold tabular-nums ${
                                isPos
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {isPos ? '+' : ''}
                              {bar.delta}
                            </td>
                            <td className="px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {bar.cvd >= 0 ? '+' : ''}
                              {bar.cvd}
                            </td>
                            <td
                              className={`px-3 text-right font-medium ${
                                bar.classification.includes('Buy')
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : bar.classification.includes('Sell')
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {bar.classification}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
