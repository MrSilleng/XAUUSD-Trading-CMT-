import { ArrowUpRight } from 'lucide-react';
import type {
  InstitutionalConfluence,
  OrderFlowSummary,
  OrderPreset,
  TimeframeKey,
} from '../types/market';

interface InstitutionalAnalysisCardProps {
  timeframe: TimeframeKey;
  confluence: InstitutionalConfluence;
  orderFlow: OrderFlowSummary;
  onExecuteSetup: (preset: OrderPreset) => void;
  onOpenOrderFlow: () => void;
}

export function InstitutionalAnalysisCard({
  timeframe,
  confluence,
  orderFlow,
  onExecuteSetup,
  onOpenOrderFlow,
}: InstitutionalAnalysisCardProps) {
  const isBull =
    confluence.alignment === 'ALIGNED BULLISH' ||
    confluence.verdict.includes('BULLISH') ||
    confluence.verdict.includes('ACCUMULATION');
  const isBear =
    confluence.alignment === 'ALIGNED BEARISH' ||
    confluence.verdict.includes('BEARISH') ||
    confluence.verdict.includes('DISTRIBUTION');

  const verdictColor = isBull
    ? 'text-emerald-600 dark:text-emerald-400'
    : isBear
    ? 'text-red-600 dark:text-red-400'
    : 'text-amber-600 dark:text-amber-400';

  return (
    <section
      aria-label="Combined SMC/ICT and Institutional Order Flow Analysis"
      className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] rounded-lg overflow-hidden"
    >
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
            SMC/ICT & Institutional Order Flow Synthesis ({timeframe.toUpperCase()})
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Structural liquidity, OBs, FVGs, and OTE 0.705 combined with Volume Delta, CVD slope, and institutional absorption
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenOrderFlow}
            className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 hover:underline whitespace-nowrap shrink-0"
          >
            Open Order Flow Desk
          </button>
          <button
            type="button"
            onClick={() =>
              onExecuteSetup({
                side: confluence.recommendedSide,
                entryPrice: confluence.recommendedEntry,
                stopLoss: confluence.recommendedSl,
                takeProfit: confluence.recommendedTp1,
                timeframe,
                sourceLabel: `${confluence.verdict} (${timeframe.toUpperCase()})`,
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            Execute {confluence.recommendedSide} Setup
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        {/* Left: Combined Verdict & Levels */}
        <div className="lg:col-span-4 p-4 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Institutional Verdict · {confluence.alignment}
              </div>
              <div className={`text-xl font-display font-bold tracking-tight ${verdictColor}`}>
                {confluence.verdict}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                {confluence.poiConfluence}
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="text-xs text-slate-500 dark:text-slate-400">Combined</div>
              <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50">
                {confluence.combinedScore}%
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                SMC {confluence.smcScore}% · Flow {confluence.orderFlowScore}%
              </div>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden text-xs">
            <div className="p-2.5 bg-slate-50 dark:bg-[#0E131D]">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Entry</div>
              <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                ${confluence.recommendedEntry.toFixed(2)}
              </div>
            </div>
            <div className="p-2.5 bg-slate-50 dark:bg-[#0E131D]">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Stop Loss</div>
              <div className="font-mono font-semibold tabular-nums text-red-600 dark:text-red-400 mt-0.5">
                ${confluence.recommendedSl.toFixed(2)}
              </div>
            </div>
            <div className="p-2.5 bg-slate-50 dark:bg-[#0E131D]">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">TP1</div>
              <div className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                ${confluence.recommendedTp1.toFixed(2)}
              </div>
            </div>
            <div className="p-2.5 bg-slate-50 dark:bg-[#0E131D]">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">TP2</div>
              <div className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                ${confluence.recommendedTp2.toFixed(2)}
              </div>
            </div>
          </div>
        </div>

        {/* Middle: 5-Factor Confluence Matrix */}
        <div className="lg:col-span-5 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/50">
              <tr className="h-9">
                <th className="px-4 text-left font-medium">Institutional Driver</th>
                <th className="px-4 text-left font-medium">Live Reading</th>
                <th className="px-4 text-right font-medium">Bias</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {confluence.drivers.map((drv) => (
                <tr key={drv.label} className="h-9">
                  <td className="px-4 text-slate-700 dark:text-slate-300 font-medium whitespace-nowrap">
                    {drv.label}
                  </td>
                  <td className="px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {drv.reading}
                  </td>
                  <td
                    className={`px-4 text-right font-semibold whitespace-nowrap ${
                      drv.impact === 'BULLISH'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : drv.impact === 'BEARISH'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {drv.impact}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Right: Delta Balance & Key Absorption Nodes */}
        <div className="lg:col-span-3 p-4 space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Buy / Sell Pressure
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {orderFlow.buyPressurePct.toFixed(1)}% Buy
              </span>
            </div>
            <div className="h-2 w-full bg-red-500/70 rounded overflow-hidden flex">
              <div
                className="h-full bg-emerald-500 transition-all duration-200"
                style={{ width: `${orderFlow.buyPressurePct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>
                Net Δ: {orderFlow.netDelta >= 0 ? '+' : ''}
                {orderFlow.netDelta.toLocaleString()}
              </span>
              <span>
                CVD: {orderFlow.cvd >= 0 ? '+' : ''}
                {orderFlow.cvd.toLocaleString()} ({orderFlow.cvdSlope})
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Top Absorption Price Nodes
            </div>
            {orderFlow.absorptionZones.length === 0 ? (
              <div className="text-xs text-slate-400">Collecting volume nodes...</div>
            ) : (
              <div className="space-y-1">
                {orderFlow.absorptionZones.slice(0, 3).map((z) => (
                  <div
                    key={z.priceLevel}
                    className="flex items-center justify-between text-xs font-mono tabular-nums"
                  >
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      ${z.priceLevel.toFixed(2)}
                    </span>
                    <span
                      className={
                        z.bias === 'Demand Absorption'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : z.bias === 'Supply Absorption'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {z.bias === 'Demand Absorption'
                        ? 'Demand'
                        : z.bias === 'Supply Absorption'
                        ? 'Supply'
                        : 'Balanced'}{' '}
                      ({z.netDelta >= 0 ? '+' : ''}
                      {z.netDelta})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
