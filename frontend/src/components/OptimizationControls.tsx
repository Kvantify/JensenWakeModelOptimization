import { ParamSlider } from "@/components/ParamSlider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatSearchSpace } from "@/lib/optimizationUtils";
import { MAX_OPTIMAL_SOLVER_COMBINATIONS, SOLVERS, exceedsExhaustiveLimit, getSolver } from "@/lib/solvers";
import { AlertTriangle } from "lucide-react";

interface OptimizationControlsProps {
  numTurbines: number;
  maxTurbines: number;
  solverType: string;
  onNumTurbinesChange: (value: number) => void;
  onSolverTypeChange: (value: string) => void;
}

export const OptimizationControls = ({
  numTurbines,
  maxTurbines,
  solverType,
  onNumTurbinesChange,
  onSolverTypeChange,
}: OptimizationControlsProps) => {
  const solver = getSolver(solverType);
  const tooLarge = solver.exhaustive && exceedsExhaustiveLimit(maxTurbines, numTurbines);

  return (
    <>
      <div className="space-y-2">
        <div className="text-[13px] text-muted-foreground">Algorithm</div>
        <Select value={solverType} onValueChange={onSolverTypeChange}>
          <SelectTrigger className="h-auto border-white/[0.08] bg-white/[0.03] py-2 text-left" aria-label="Optimization algorithm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SOLVERS.map((s) => (
              <SelectItem key={s.id} value={s.id} className="py-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{s.name}</span>
                  <span className="rounded border border-white/10 px-1.5 py-px text-[9px] font-medium uppercase tracking-wider text-muted-foreground">
                    {s.badge}
                  </span>
                </div>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs leading-relaxed text-muted-foreground">{solver.description}</p>
      </div>

      <ParamSlider
        label="Turbines to place"
        value={numTurbines}
        min={1}
        max={maxTurbines}
        step={1}
        format={(v) => `${v} / ${maxTurbines}`}
        onChange={onNumTurbinesChange}
      />

      <div className="flex items-center justify-between border-t border-white/[0.06] pt-3 text-xs">
        <span className="text-muted-foreground">Possible layouts</span>
        <span className="font-medium tabular-nums">{formatSearchSpace(maxTurbines, numTurbines)}</span>
      </div>

      {tooLarge && (
        <div className="flex gap-2.5 rounded-lg border border-warning/25 bg-warning/[0.07] p-3 text-xs leading-relaxed text-foreground/85">
          <AlertTriangle size={15} className="mt-px shrink-0 text-warning" />
          <div>
            Too many layouts for exhaustive search (limit{" "}
            {MAX_OPTIMAL_SOLVER_COMBINATIONS.toLocaleString()}). Reduce the grid or turbine count, or{" "}
            <button
              type="button"
              className="font-semibold text-foreground underline underline-offset-2"
              onClick={() => onSolverTypeChange("local_search")}
            >
              switch to Local search
            </button>
            .
          </div>
        </div>
      )}
    </>
  );
};
