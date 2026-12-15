import { ParamSlider } from "@/components/ParamSlider";
import { sliderRange as range } from "@/lib/constants";
import type { WindParams } from "@/lib/optimizationUtils";
import { compassName } from "@/lib/windUtils";
import { useRef, useState } from "react";
import CONSTANTS_JSON from "../../../CONSTANTS.json";

// Extract wind parameter constraints
const WIND_CONSTRAINTS = CONSTANTS_JSON.uiControls.windParameters;

interface WindControlsProps {
  params: WindParams;
  onChange: (params: WindParams) => void;
}

const normalize = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

/**
 * Compass dial for the wind direction (meteorological convention: the direction the
 * wind comes FROM). Supports click, drag (mouse/touch/pen) and arrow keys.
 */
const CompassDial = ({ direction, onChange }: { direction: number; onChange: (deg: number) => void }) => {
  const dialRef = useRef<HTMLDivElement>(null);
  // Unwrapped angle so the needle takes the short way around across 0°/360°.
  const [displayAngle, setDisplayAngle] = useState(direction);
  const [lastDirection, setLastDirection] = useState(direction);
  if (lastDirection !== direction) {
    let delta = direction - lastDirection;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    setLastDirection(direction);
    setDisplayAngle(displayAngle + delta);
  }

  const angleFromPointer = (e: React.PointerEvent) => {
    const rect = dialRef.current!.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    // 0° at the top (North), increasing clockwise
    onChange(normalize((Math.atan2(dx, -dy) * 180) / Math.PI));
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 15 : 1;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange(normalize(direction + step));
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange(normalize(direction - step));
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={dialRef}
      role="slider"
      tabIndex={0}
      aria-label="Wind direction"
      aria-valuemin={0}
      aria-valuemax={359}
      aria-valuenow={direction}
      aria-valuetext={`From ${compassName(direction)}, ${direction} degrees`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        angleFromPointer(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) angleFromPointer(e);
      }}
      onKeyDown={handleKeyDown}
      className="relative h-28 w-28 shrink-0 cursor-pointer touch-none select-none rounded-full border border-white/[0.08] bg-[radial-gradient(circle,hsl(var(--muted))_0%,hsl(var(--card))_72%)] shadow-[inset_0_1px_8px_rgba(0,0,0,0.35)] outline-none transition-colors hover:border-white/20 focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* Tick marks */}
      {Array.from({ length: 24 }, (_, i) => (
        <div
          key={i}
          className="absolute left-1/2 top-1/2 h-full w-px -translate-x-1/2 -translate-y-1/2"
          style={{ transform: `translate(-50%, -50%) rotate(${i * 15}deg)` }}
        >
          <div className={`mx-auto w-px ${i % 6 === 0 ? "h-2 bg-foreground/50" : "h-1 bg-foreground/20"}`} />
        </div>
      ))}
      {(["N", "E", "S", "W"] as const).map((label, i) => (
        <span
          key={label}
          className={`absolute text-[10px] font-semibold ${label === "N" ? "text-foreground" : "text-muted-foreground"}`}
          style={{
            left: `${50 + 36 * Math.sin((i * Math.PI) / 2)}%`,
            top: `${50 - 36 * Math.cos((i * Math.PI) / 2)}%`,
            transform: "translate(-50%, -50%)",
          }}
        >
          {label}
        </span>
      ))}
      {/* Needle: tail at the source direction, arrowhead pointing where the wind blows */}
      <div
        className="absolute inset-0 transition-transform duration-150 ease-out"
        style={{ transform: `rotate(${displayAngle}deg)` }}
      >
        <div className="absolute left-1/2 top-[24%] h-1.5 w-1.5 -translate-x-1/2 rounded-full border-[1.5px] border-foreground/60 bg-card" />
        <div className="absolute left-1/2 top-[29%] h-[38%] w-[1.5px] -translate-x-1/2 rounded-full bg-gradient-to-b from-foreground/15 to-foreground" />
        <div className="absolute left-1/2 top-[66%] h-0 w-0 -translate-x-1/2 border-x-[4px] border-t-[7px] border-x-transparent border-t-foreground" />
      </div>
      <div className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/80" />
    </div>
  );
};

export const WindControls = ({ params, onChange }: WindControlsProps) => {
  const set = (field: keyof WindParams) => (value: number) => onChange({ ...params, [field]: value });

  return (
    <>
      <div className="flex items-center gap-4">
        <CompassDial direction={params.direction} onChange={set("direction")} />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="text-[13px] text-muted-foreground">Wind from</div>
          <div className="text-2xl font-semibold tabular-nums leading-none">
            {compassName(params.direction)}
            <span className="ml-2 text-base font-normal text-muted-foreground">{params.direction}°</span>
          </div>
          <div className="flex flex-wrap gap-1 pt-1">
            {[0, 90, 180, 270].map((deg) => (
              <button
                key={deg}
                type="button"
                onClick={() => set("direction")(deg)}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  params.direction === deg
                    ? "bg-foreground/10 text-foreground ring-1 ring-inset ring-foreground/15"
                    : "text-muted-foreground hover:bg-white/5 hover:text-foreground"
                }`}
              >
                {compassName(deg)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <ParamSlider
        label="Wind speed"
        unit=" m/s"
        value={params.speed}
        {...range(WIND_CONSTRAINTS.windSpeed)}
        onChange={set("speed")}
        hint="Free-stream wind speed u. Turbine power scales with u³."
      />
      <ParamSlider
        label="Rotor radius"
        unit=" m"
        value={params.rotorRadius}
        {...range(WIND_CONSTRAINTS.rotorRadius)}
        onChange={set("rotorRadius")}
        hint="Rotor radius r₀. Sets the initial wake width and the swept area (power ∝ r₀²)."
      />
      <ParamSlider
        label="Wake decay α"
        value={params.wakeDecay}
        {...range(WIND_CONSTRAINTS.wakeDecay)}
        format={(v) => v.toFixed(3)}
        onChange={set("wakeDecay")}
        hint="Wake expansion rate in the Jensen model: r(x) = r₀ + αx. Typical values are 0.04 (offshore) to 0.075 (onshore)."
      />
    </>
  );
};
