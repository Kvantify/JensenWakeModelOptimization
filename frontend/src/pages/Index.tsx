import { GridControls } from "@/components/GridControls";
import { OptimizationControls } from "@/components/OptimizationControls";
import { Section } from "@/components/ParamSlider";
import { ResultsPanel, type RunInfo } from "@/components/ResultsPanel";
import { WindCanvas } from "@/components/WindCanvas";
import { WindControls } from "@/components/WindControls";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { API_CONFIG, getApiUrl } from "@/config/api";
import { useBackendHealth } from "@/hooks/use-backend-health";
import {
  calculateFarmSummary,
  formatSearchSpace,
  prepareOptimizationPayload,
  type GridConfig,
  type WindParams,
} from "@/lib/optimizationUtils";
import { exceedsExhaustiveLimit, getSolver } from "@/lib/solvers";
import { compassName } from "@/lib/windUtils";
import { Cpu, Grid3x3, Loader2, RotateCcw, Trash2, Wind } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

// 240 m = 3 rotor diameters, the tight end of real-world turbine spacing.
const DEFAULT_GRID: GridConfig = { rows: 4, cols: 4, rowSpacing: 240, colSpacing: 240 };
const DEFAULT_WIND: WindParams = { direction: 0, speed: 10, rotorRadius: 40, wakeDecay: 0.075 };
const DEFAULT_TURBINES = 6;
const DEFAULT_SOLVER = "rust";
// Width of the results panel plus margins, kept free when framing the farm.
const RESULTS_PANEL_INSET = 340;

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Snapshot of everything that determines the optimal layout. */
const inputsKey = (grid: GridConfig, wind: WindParams, k: number) => JSON.stringify([grid, wind, k]);

/** Extract a readable error message from a failed API response. */
const readError = async (response: Response): Promise<string> => {
  try {
    const body = await response.json();
    if (body?.error) return body.error;
  } catch {
    // Non-JSON error body
  }
  return `Server responded with ${response.status} ${response.statusText}`;
};

/** How often a running background job is polled for progress. */
const JOB_POLL_MS = 250;

interface OptimizeResponse {
  placement: number[];
  total_power: number;
  method: string;
  computation_time: number;
  evaluations: number;
}

interface JobStatus {
  status: "running" | "done" | "cancelled" | "error";
  progress: number;
  elapsed: number;
  best_power: number | null;
  best_placement: number[] | null;
  result: OptimizeResponse | null;
  error: string | null;
}

/** Live state of a background optimization job. */
interface JobProgress {
  fraction: number;
  elapsed: number;
  bestPower: number | null;
  stopping: boolean;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(id);
      reject(new DOMException("Aborted", "AbortError"));
    });
  });

const Index = () => {
  const [gridConfig, setGridConfig] = useState<GridConfig>(DEFAULT_GRID);
  const [windParams, setWindParams] = useState<WindParams>(DEFAULT_WIND);
  const [numTurbines, setNumTurbines] = useState(DEFAULT_TURBINES);
  const [solverType, setSolverType] = useState(DEFAULT_SOLVER);
  const [placement, setPlacement] = useState<number[]>([]);
  const [run, setRun] = useState<RunInfo | null>(null);
  const [optimizedFor, setOptimizedFor] = useState<string | null>(null);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [fitKey, setFitKey] = useState(0);
  const [revealKey, setRevealKey] = useState(0);
  const [jobProgress, setJobProgress] = useState<JobProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const jobUrlRef = useRef<string | null>(null);
  const backendStatus = useBackendHealth();

  const maxTurbines = gridConfig.rows * gridConfig.cols;
  const k = Math.min(numTurbines, maxTurbines);
  const summary = useMemo(
    () => calculateFarmSummary(gridConfig, windParams, placement),
    [gridConfig, windParams, placement]
  );
  const hasTurbines = summary.turbines.length > 0;
  const isStale = hasTurbines && optimizedFor !== inputsKey(gridConfig, windParams, k);
  const solver = getSolver(solverType);
  const blockedReason = solver.exhaustive && exceedsExhaustiveLimit(maxTurbines, k)
    ? "Too many layouts for exhaustive search"
    : null;

  // Abort any in-flight request (and background job) on unmount.
  useEffect(
    () => () => {
      if (jobUrlRef.current) fetch(jobUrlRef.current, { method: "DELETE" }).catch(() => undefined);
      abortRef.current?.abort();
    },
    []
  );

  /** Tell the backend to stop the running job (it still reports its best layout). */
  const stopJob = () => {
    if (!jobUrlRef.current) return;
    fetch(jobUrlRef.current, { method: "DELETE" }).catch(() => undefined);
  };

  const cancelOptimization = () => {
    stopJob();
    jobUrlRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    setIsOptimizing(false);
    setJobProgress(null);
  };

  /** Stop a background job early but keep the best layout it has found. */
  const stopAndKeepBest = () => {
    stopJob();
    setJobProgress((p) => (p ? { ...p, stopping: true } : p));
  };

  const clearTurbines = () => {
    cancelOptimization();
    setPlacement([]);
    setRun(null);
    setOptimizedFor(null);
  };

  const handleGridChange = (next: GridConfig) => {
    // Placement indices are row-major, so they are meaningless once rows/cols change.
    if ((next.rows !== gridConfig.rows || next.cols !== gridConfig.cols) && (hasTurbines || isOptimizing)) {
      clearTurbines();
      toast.info("Grid resized — turbines cleared");
    }
    setNumTurbines((n) => Math.min(n, next.rows * next.cols));
    setGridConfig(next);
  };

  const handleOptimize = useCallback(async () => {
    if (isOptimizing || blockedReason) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsOptimizing(true);

    const snapshot = inputsKey(gridConfig, windParams, k);
    const startTime = performance.now();
    let revealed = false;
    try {
      const payload = { ...prepareOptimizationPayload(gridConfig, windParams, k), solver: solverType };
      const request = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      };
      let data: OptimizeResponse;
      if (solver.timeLimitSeconds) {
        // Long-running solver: start a background job and poll it, showing the best layout so far.
        const started = await fetch(getApiUrl("JOBS"), request);
        if (!started.ok) throw new Error(await readError(started));
        const jobUrl = `${getApiUrl("JOBS")}/${(await started.json()).job_id}`;
        jobUrlRef.current = jobUrl;
        setJobProgress({ fraction: 0, elapsed: 0, bestPower: null, stopping: false });
        let shown = "";
        for (;;) {
          await sleep(JOB_POLL_MS, controller.signal);
          const res = await fetch(jobUrl, { signal: controller.signal });
          if (!res.ok) throw new Error(await readError(res));
          const job: JobStatus = await res.json();
          setJobProgress((p) => ({
            fraction: job.progress,
            elapsed: job.elapsed,
            bestPower: job.best_power,
            stopping: p?.stopping ?? false,
          }));
          if (job.best_placement && job.status === "running") {
            const key = job.best_placement.join("");
            if (key !== shown) {
              shown = key;
              setPlacement(job.best_placement);
              setOptimizedFor(snapshot);
              if (!revealed) {
                setRevealKey((r) => r + 1);
                setRun(null);
              }
              revealed = true;
            }
          }
          if (job.status === "error") throw new Error(job.error ?? "Optimization failed");
          if (job.result) {
            data = job.result;
            break;
          }
        }
        jobUrlRef.current = null;
      } else {
        const response = await fetch(getApiUrl("OPTIMIZE"), request);
        if (!response.ok) throw new Error(await readError(response));
        data = await response.json();
      }
      if (controller.signal.aborted) return;

      const roundTripSeconds = (performance.now() - startTime) / 1000;
      setPlacement(data.placement);
      if (!revealed) setRevealKey((key) => key + 1);
      setOptimizedFor(snapshot);
      setRun({
        method: data.method ?? getSolver(solverType).name,
        computationTime: data.computation_time ?? roundTripSeconds,
        evaluations: data.evaluations ?? 0,
        roundTripSeconds,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("Optimization failed:", error);
      const message =
        error instanceof TypeError
          ? `Can't reach the optimization server at ${API_CONFIG.BASE_URL}. Is the backend running (make start)?`
          : error instanceof Error
            ? error.message
            : "Unknown error";
      toast.error("Optimization failed", { description: message, duration: 8000 });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        jobUrlRef.current = null;
        setIsOptimizing(false);
        setJobProgress(null);
      }
    }
  }, [isOptimizing, blockedReason, gridConfig, windParams, k, solverType, solver.timeLimitSeconds]);

  // ⌘/Ctrl + Enter runs the optimizer.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        handleOptimize();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleOptimize]);

  const handleClear = () => {
    clearTurbines();
    toast.success("All turbines cleared");
  };

  const handleReset = () => {
    clearTurbines();
    setGridConfig(DEFAULT_GRID);
    setWindParams(DEFAULT_WIND);
    setNumTurbines(DEFAULT_TURBINES);
    setSolverType(DEFAULT_SOLVER);
    setFitKey((key) => key + 1);
    toast.success("Reset to default settings");
  };

  const statusColor =
    backendStatus === "online" ? "bg-[hsl(158_38%_56%)]" : backendStatus === "offline" ? "bg-destructive" : "bg-warning";
  const spacingLabel =
    gridConfig.rowSpacing === gridConfig.colSpacing
      ? `${gridConfig.rowSpacing} m`
      : `${gridConfig.rowSpacing}×${gridConfig.colSpacing} m`;
  const rotorsOverlap = Math.min(gridConfig.rowSpacing, gridConfig.colSpacing) < 2 * windParams.rotorRadius;
  const canvasInsets = useMemo(() => (hasTurbines ? { right: RESULTS_PANEL_INSET } : undefined), [hasTurbines]);

  return (
    <div className="flex h-screen w-full flex-col-reverse overflow-hidden bg-background md:flex-row">
      {/* Sidebar */}
      <aside className="z-10 flex h-[46vh] w-full shrink-0 flex-col border-t border-white/[0.06] bg-gradient-panel md:h-full md:w-[340px] md:border-r md:border-t-0">
        <header className="flex items-center gap-3 px-5 pb-3 pt-4 md:pt-5">
          <svg viewBox="0 0 32 32" className="h-8 w-8 shrink-0" aria-hidden>
            <rect width="32" height="32" rx="8" fill="hsl(var(--foreground))" fillOpacity="0.07" />
            <g stroke="hsl(var(--foreground))" strokeWidth="1.8" strokeLinecap="round">
              <path d="M16 15V7.5" />
              <path d="M16 15l6.5 3.75" />
              <path d="M16 15l-6.5 3.75" />
              <path d="M16 15v10.5" strokeOpacity="0.45" />
            </g>
            <circle cx="16" cy="15" r="1.8" fill="hsl(var(--foreground))" />
          </svg>
          <div className="min-w-0 flex-1">
            <h1 className="text-[15px] font-semibold leading-tight tracking-tight">Wind Farm Optimizer</h1>
            <p className="hidden text-[11px] text-muted-foreground md:block">Jensen wake model</p>
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="flex items-center gap-1.5 rounded-full border border-white/[0.07] px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                <span className={`h-1.5 w-1.5 rounded-full ${statusColor}`} />
                {backendStatus === "online" ? "Online" : backendStatus === "offline" ? "Offline" : "…"}
              </div>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="text-xs">
              {backendStatus === "online"
                ? `Backend online (${API_CONFIG.BASE_URL})`
                : backendStatus === "offline"
                  ? `Backend unreachable at ${API_CONFIG.BASE_URL}`
                  : "Checking backend…"}
            </TooltipContent>
          </Tooltip>
        </header>

        <div className="thin-scrollbar flex flex-1 flex-col overflow-y-auto border-t border-white/[0.05]">
          <Section
            icon={<Grid3x3 size={13} />}
            title="Site grid"
            summary={`${gridConfig.rows} × ${gridConfig.cols} · ${spacingLabel}`}
            warning={rotorsOverlap ? "Spacing is below the rotor diameter" : null}
          >
            <GridControls config={gridConfig} rotorRadius={windParams.rotorRadius} onChange={handleGridChange} />
          </Section>
          <Section
            icon={<Wind size={13} />}
            title="Wind & turbine"
            summary={`${compassName(windParams.direction)} · ${windParams.speed} m/s · r₀ ${windParams.rotorRadius} m`}
          >
            <WindControls params={windParams} onChange={setWindParams} />
          </Section>
          <Section icon={<Cpu size={13} />} title="Optimizer" summary={`${solver.short} · k = ${k}`} warning={blockedReason}>
            <OptimizationControls
              numTurbines={k}
              maxTurbines={maxTurbines}
              solverType={solverType}
              onNumTurbinesChange={setNumTurbines}
              onSolverTypeChange={setSolverType}
            />
          </Section>
          <p className="mt-auto hidden px-5 pb-4 pt-8 text-[11px] leading-relaxed text-muted-foreground/60 md:block">
            Scroll to zoom · drag to pan · double-click to re-frame
          </p>
        </div>

        <footer className="space-y-2 border-t border-white/[0.06] p-4">
          {isOptimizing && jobProgress && (
            <div className="space-y-1.5 px-0.5 pb-1" role="status" aria-live="polite">
              <div className="flex items-baseline justify-between text-[11px] tabular-nums text-muted-foreground">
                <span>
                  {jobProgress.stopping ? "Stopping…" : `${solver.name}`} · {jobProgress.elapsed.toFixed(1)} s
                  <span className="text-muted-foreground/60"> / ≤{solver.timeLimitSeconds} s</span>
                </span>
                {jobProgress.bestPower !== null && (
                  <span className="font-medium text-foreground">best {jobProgress.bestPower.toFixed(2)} MW</span>
                )}
              </div>
              <div
                className="h-1 overflow-hidden rounded-full bg-white/[0.08]"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(jobProgress.fraction * 100)}
              >
                <div
                  className="h-full rounded-full bg-foreground/80 transition-[width] duration-200 ease-linear"
                  style={{ width: `${Math.max(2, jobProgress.fraction * 100)}%` }}
                />
              </div>
            </div>
          )}
          <Button
            onClick={handleOptimize}
            disabled={isOptimizing || !!blockedReason}
            className="h-10 w-full bg-foreground text-[14px] font-semibold text-background transition-colors hover:bg-foreground/90 disabled:opacity-40"
            title={blockedReason ?? `Optimize (${isMac ? "⌘" : "Ctrl"}+Enter)`}
          >
            {isOptimizing ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Optimizing…
              </>
            ) : (
              <>
                Optimize layout
                <kbd className="ml-2.5 rounded border border-background/15 px-1.5 py-px font-sans text-[10px] font-medium text-background/60">
                  {isMac ? "⌘" : "Ctrl"} ↵
                </kbd>
              </>
            )}
          </Button>
          {blockedReason && !isOptimizing && (
            <p className="px-1 text-center text-[11px] leading-snug text-warning/90">
              {blockedReason} — choose another algorithm or fewer turbines.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            {isOptimizing ? (
              jobProgress ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="col-span-2 text-muted-foreground"
                  onClick={jobProgress.bestPower === null ? cancelOptimization : stopAndKeepBest}
                  disabled={jobProgress.stopping}
                  title="Stop searching and keep the best layout found so far"
                >
                  Stop
                </Button>
              ) : (
                <Button variant="ghost" size="sm" className="col-span-2 text-muted-foreground" onClick={cancelOptimization}>
                  Cancel
                </Button>
              )
            ) : (
              <>
                <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-white/5 hover:text-foreground" onClick={handleClear} disabled={!hasTurbines}>
                  <Trash2 size={13} className="mr-1.5" /> Clear turbines
                </Button>
                <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-white/5 hover:text-foreground" onClick={handleReset}>
                  <RotateCcw size={13} className="mr-1.5" /> Reset all
                </Button>
              </>
            )}
          </div>
        </footer>
      </aside>

      {/* Visualization */}
      <main className="relative min-h-0 flex-1">
        <WindCanvas
          gridConfig={gridConfig}
          windParams={windParams}
          turbines={summary.turbines}
          fitKey={fitKey}
          revealKey={revealKey}
          isOptimizing={isOptimizing}
          insets={canvasInsets}
        />

        {hasTurbines ? (
          <>
            <div className="absolute right-4 top-4 hidden md:block">
              <ResultsPanel summary={summary} run={run} isStale={isStale} />
            </div>
            <div className="panel absolute right-3 top-3 flex items-center gap-2 px-3 py-1.5 text-xs tabular-nums md:hidden">
              <span className="font-semibold">{summary.totalPowerMW.toFixed(2)} MW</span>
              <span className="text-muted-foreground">· {(summary.efficiency * 100).toFixed(1)}%</span>
            </div>
          </>
        ) : (
          <div className="pointer-events-none absolute bottom-6 left-1/2 hidden -translate-x-1/2 sm:block">
            <div className="panel px-4 py-2.5 text-[13px] text-muted-foreground">
              {isOptimizing ? (
                <span>Searching {formatSearchSpace(maxTurbines, k)} possible layouts…</span>
              ) : (
                <span>
                  Press <span className="font-medium text-foreground">Optimize layout</span> to place {k} turbines on {maxTurbines} slots
                </span>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default Index;
