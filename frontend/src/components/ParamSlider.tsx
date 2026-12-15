import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AlertTriangle, ChevronDown, Info } from "lucide-react";
import { useId, useState } from "react";

interface ParamSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  hint?: string;
  format?: (value: number) => string;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
}

export const ParamSlider = ({
  label,
  value,
  min,
  max,
  step,
  unit,
  hint,
  format,
  onChange,
  onCommit,
}: ParamSliderProps) => {
  const id = useId();
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
          {label}
          {hint && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="text-muted-foreground/60 hover:text-foreground" aria-label={`About ${label}`}>
                  <Info size={12} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" className="max-w-[240px] text-xs leading-relaxed">
                {hint}
              </TooltipContent>
            </Tooltip>
          )}
        </label>
        <span className="text-xs font-medium tabular-nums text-foreground">
          {format ? format(value) : value}
          {unit && <span className="ml-0.5 text-muted-foreground">{unit}</span>}
        </span>
      </div>
      <Slider
        id={id}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([v]) => onChange(v)}
        onValueCommit={onCommit ? ([v]) => onCommit(v) : undefined}
        aria-label={label}
      />
    </div>
  );
};

interface SectionProps {
  icon: React.ReactNode;
  title: string;
  /** One-line summary of the current values, shown in the header */
  summary?: React.ReactNode;
  /** Shows a warning marker in the header (useful while the section is collapsed) */
  warning?: string | null;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

/** Collapsible sidebar section; the header summarizes the values while collapsed. */
export const Section = ({ icon, title, summary, warning, defaultOpen = false, children }: SectionProps) => {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="border-b border-white/[0.05]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="group flex w-full items-center gap-2.5 px-5 py-4 text-left outline-none transition-colors hover:bg-white/[0.025] focus-visible:bg-white/[0.04]"
      >
        <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground transition-colors group-hover:text-foreground">
          {icon}
        </span>
        <h2 className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.14em] text-foreground/85">{title}</h2>
        <span className="ml-auto min-w-0 truncate text-right text-xs tabular-nums text-muted-foreground">{summary}</span>
        {warning && (
          <span title={warning} className="shrink-0 text-warning">
            <AlertTriangle size={12} />
          </span>
        )}
        <ChevronDown
          size={14}
          className={`shrink-0 text-muted-foreground/70 transition-transform duration-300 ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div
        id={id}
        className={`grid transition-all duration-300 ease-out ${open ? "visible grid-rows-[1fr] opacity-100" : "invisible grid-rows-[0fr] opacity-0"}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="space-y-5 px-5 pb-6 pt-1">{children}</div>
        </div>
      </div>
    </section>
  );
};
