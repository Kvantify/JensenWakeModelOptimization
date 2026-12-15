import type { FarmSummary } from "@/lib/optimizationUtils";
import { getPowerColor } from "@/lib/powerColor";
import { AlertCircle, Timer } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface RunInfo {
  method: string;
  computationTime: number;
  evaluations: number;
  roundTripSeconds: number;
}

interface ResultsPanelProps {
  summary: FarmSummary;
  run: RunInfo | null;
  isStale: boolean;
}

/** Smoothly animate a number towards `value`. */
const useAnimatedNumber = (value: number, duration = 700): number => {
  const [display, setDisplay] = useState(value);
  const displayRef = useRef(value);

  useEffect(() => {
    const from = displayRef.current;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min((now - start) / duration, 1);
      const eased = 1 - (1 - t) ** 3;
      displayRef.current = from + (value - from) * eased;
      setDisplay(displayRef.current);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return display;
};

const formatEvaluations = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(0)}k` : n.toLocaleString();

const formatSeconds = (s: number) => (s < 1 ? `${(s * 1000).toFixed(s < 0.01 ? 1 : 0)} ms` : `${s.toFixed(2)} s`);

/** Per-turbine efficiencies, sorted (or binned into a histogram for large farms). */
const EfficiencyDistribution = ({ efficiencies }: { efficiencies: number[] }) => {
  const sorted = [...efficiencies].sort((a, b) => b - a);
  const binned = sorted.length > 40;
  const bars = binned
    ? Array.from({ length: 10 }, (_, i) => {
        const count = sorted.filter((e) => Math.min(Math.floor(e * 10), 9) === i).length;
        return { value: count / sorted.length, color: getPowerColor((i + 0.5) / 10), title: `${i * 10}–${i * 10 + 10}%: ${count}` };
      })
    : sorted.map((e, i) => ({ value: e, color: getPowerColor(e), title: `#${i + 1}: ${(e * 100).toFixed(1)}%` }));
  const max = binned ? Math.max(...bars.map((b) => b.value), 1e-9) : 1;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>{binned ? "Efficiency distribution" : "Turbines by efficiency"}</span>
        <span className="tabular-nums">
          min {(Math.min(...efficiencies) * 100).toFixed(0)}% · max {(Math.max(...efficiencies) * 100).toFixed(0)}%
        </span>
      </div>
      <div className="flex h-10 items-end gap-px">
        {bars.map((b, i) => (
          <div
            key={i}
            title={b.title}
            className="min-w-[2px] flex-1 rounded-t-[2px] transition-[height] duration-700 ease-out"
            style={{ height: `${Math.max((b.value / max) * 100, 3)}%`, background: b.color, opacity: 0.85 }}
          />
        ))}
      </div>
      {binned && (
        <div className="flex justify-between text-[9px] tabular-nums text-muted-foreground/70">
          <span>0%</span>
          <span>100%</span>
        </div>
      )}
    </div>
  );
};

export const ResultsPanel = ({ summary, run, isStale }: ResultsPanelProps) => {
  const power = useAnimatedNumber(summary.totalPowerMW);
  const efficiency = useAnimatedNumber(summary.efficiency);
  const wakeLoss = Math.max(summary.freeStreamPowerMW - summary.totalPowerMW, 0);

  return (
    <div className="panel w-[300px] overflow-hidden animate-in fade-in-0 slide-in-from-right-2 duration-500">
      <div className="space-y-4 p-4">
        <div>
          <div className="eyebrow">Farm power output</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-[34px] font-semibold leading-none tracking-tight tabular-nums">{power.toFixed(2)}</span>
            <span className="text-base text-muted-foreground">MW</span>
          </div>
          <div className="mt-1.5 text-[11px] tabular-nums text-muted-foreground">
            {wakeLoss.toFixed(2)} MW lost to wakes · {summary.freeStreamPowerMW.toFixed(2)} MW free stream
          </div>
        </div>

        <div className="grid grid-cols-3 divide-x divide-white/[0.06] rounded-lg border border-white/[0.06]">
          <Stat label="Turbines" value={summary.turbines.length.toString()} />
          <Stat
            label="Efficiency"
            value={(efficiency * 100).toFixed(1)}
            unit="%"
            color={getPowerColor(summary.efficiency)}
          />
          <Stat label="Per turbine" value={(summary.totalPowerMW / Math.max(summary.turbines.length, 1)).toFixed(2)} unit="MW" />
        </div>

        <EfficiencyDistribution efficiencies={summary.turbines.map((t) => t.efficiency)} />
      </div>

      {run && (
        <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] bg-white/[0.02] px-4 py-2.5 text-[11px] text-muted-foreground">
          <span className="truncate" title={run.method}>
            {run.method}
          </span>
          <span className="flex shrink-0 items-center gap-1 tabular-nums" title={`${run.evaluations.toLocaleString()} evaluations`}>
            <Timer size={11} />
            {formatSeconds(run.computationTime)} · {formatEvaluations(run.evaluations)}
          </span>
        </div>
      )}

      {isStale && (
        <div className="flex items-center gap-2 border-t border-warning/20 bg-warning/[0.07] px-4 py-2 text-[11px] text-foreground/80">
          <AlertCircle size={13} className="shrink-0 text-warning" />
          Inputs changed since this layout was optimized.
        </div>
      )}
    </div>
  );
};

const Stat = ({ label, value, unit, color }: { label: string; value: string; unit?: string; color?: string }) => (
  <div className="px-2 py-2 text-center">
    <div className="text-sm font-semibold tabular-nums" style={color ? { color } : undefined}>
      {value}
      {unit && <span className="ml-0.5 text-[10px] font-normal text-muted-foreground">{unit}</span>}
    </div>
    <div className="mt-0.5 text-[10px] text-muted-foreground">{label}</div>
  </div>
);
