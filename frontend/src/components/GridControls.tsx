import { ParamSlider } from "@/components/ParamSlider";
import { sliderRange as range } from "@/lib/constants";
import type { GridConfig } from "@/lib/optimizationUtils";
import { AlertTriangle } from "lucide-react";
import CONSTANTS_JSON from "../../../CONSTANTS.json";

// Extract grid configuration constraints
const GRID_CONSTRAINTS = CONSTANTS_JSON.uiControls.gridConfiguration;

interface GridControlsProps {
  config: GridConfig;
  /** Rotor radius (m), used to warn when neighbouring rotors would overlap */
  rotorRadius: number;
  onChange: (config: GridConfig) => void;
}

export const GridControls = ({ config, rotorRadius, onChange }: GridControlsProps) => {
  const set = (field: keyof GridConfig) => (value: number) => onChange({ ...config, [field]: value });
  const diameter = 2 * rotorRadius;
  const minSpacing = Math.min(config.rowSpacing, config.colSpacing);

  return (
    <>
      <div className="grid grid-cols-2 gap-x-4 gap-y-5">
        <ParamSlider
          label="Rows"
          value={config.rows}
          {...range(GRID_CONSTRAINTS.rows)}
          onChange={set("rows")}
        />
        <ParamSlider
          label="Columns"
          value={config.cols}
          {...range(GRID_CONSTRAINTS.cols)}
          onChange={set("cols")}
        />
      </div>
      <ParamSlider
        label="Row spacing"
        unit=" m"
        hint={`North–south distance between rows (${(config.rowSpacing / diameter).toFixed(1)} rotor diameters).`}
        value={config.rowSpacing}
        {...range(GRID_CONSTRAINTS.rowSpacing)}
        onChange={set("rowSpacing")}
      />
      <ParamSlider
        label="Column spacing"
        unit=" m"
        hint={`East–west distance between columns (${(config.colSpacing / diameter).toFixed(1)} rotor diameters).`}
        value={config.colSpacing}
        {...range(GRID_CONSTRAINTS.colSpacing)}
        onChange={set("colSpacing")}
      />
      {minSpacing < diameter && (
        <div className="flex gap-2 text-[11px] leading-relaxed text-warning/90">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>
            Spacing is below the rotor diameter ({diameter} m), so neighbouring rotors would physically overlap.
            Real farms use roughly 3–10 diameters.
          </span>
        </div>
      )}
    </>
  );
};
