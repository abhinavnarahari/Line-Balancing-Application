/**
 * Building blocks of the monthly-planning screens (Monthly Planning, Day-End Output, Job Orders). They sit on the
 * dashboard kit (features/dashboards/DashboardUI.tsx) so every screen reads as one product: same header, KPI card,
 * section card and status vocabulary. Layout rules:
 * - Page: <PageShell> (same padding and width as the dashboards), header, then KPI grid, then sections.
 * - KPIs: always in <KpiGrid> so cards share one height; 4 per row on desktop, 2 on tablets.
 * - Filters and actions live in the section header (<Section actions>), never floating above a table.
 * - Inputs carry their label inside the control (<FilterSelect>, <SearchBox>), so toolbars stay on one line.
 */
import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, Loader2, Search, XCircle } from "lucide-react";
import { cn } from "../../utils/cn";
import { TONE, type Tone } from "../dashboards/dashboardTheme";

export { DashboardHeader, MetaChip, KpiCard, Section, StatusPill, EmptyHint, Meter, CountBadge } from "../dashboards/DashboardUI";

export function PageShell({ children }: { children: ReactNode }) {
  return <div className="min-h-full bg-[#F6F1E8] p-4 sm:p-6 lg:p-8"><div className="w-full max-w-[1600px] mx-auto space-y-5">{children}</div></div>;
}

export function KpiGrid({ children, cols = 4 }: { children: ReactNode; cols?: 3 | 4 | 5 }) {
  const c = cols === 5
    ? "lg:grid-cols-6 lg:[&>*]:col-span-2 lg:[&>*:nth-child(n+4)]:col-span-3 2xl:grid-cols-5 2xl:[&>*]:col-span-1 2xl:[&>*:nth-child(n+4)]:col-span-1"
    : cols === 3 ? "lg:grid-cols-3" : "xl:grid-cols-4";
  return <div className={cn("grid grid-cols-1 sm:grid-cols-2 gap-4", c)}>{children}</div>;
}

/* ─── Buttons ──────────────────────────────────────────────────────────────────────────────────────── */

export function ActionButton({
  children, icon, onClick, variant = "secondary", disabled, loading, title, type = "button", size = "md", ariaLabel,
}: {
  children: ReactNode; icon?: ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean; loading?: boolean; title?: string; type?: "button" | "submit"; size?: "sm" | "md"; ariaLabel?: string;
}) {
  const styles = {
    primary: "bg-[#9C5B3C] hover:bg-[#854B30] text-white border border-[#9C5B3C] shadow-sm shadow-[#9C5B3C]/20",
    secondary: "bg-white border border-[#E6DDCE] text-[#5C4D3E] hover:bg-[#FAF7F2] hover:text-[#221912]",
    danger: "bg-white border border-rose-200 text-rose-700 hover:bg-rose-50",
    ghost: "border border-transparent text-[#8C7E6E] hover:text-[#221912] hover:bg-[#FAF7F2]",
  };
  return (
    <button
      type={type}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      disabled={disabled || loading}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-semibold whitespace-nowrap transition-colors cursor-pointer",
        size === "sm" ? "h-8 px-2.5" : "h-9 px-3.5",
        "disabled:opacity-50 disabled:cursor-not-allowed [&>svg]:w-4 [&>svg]:h-4",
        styles[variant]
      )}
    >
      {loading ? <Loader2 className="animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ label, onClick, children, tone = "neutral" }: { label: string; onClick: () => void; children: ReactNode; tone?: "neutral" | "danger" }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "inline-flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer [&>svg]:w-4 [&>svg]:h-4",
        tone === "danger" ? "text-[#B5A897] hover:text-rose-700 hover:bg-rose-50" : "text-[#B5A897] hover:text-[#221912] hover:bg-[#FAF7F2]"
      )}
    >
      {children}
    </button>
  );
}

/* ─── Toolbar inputs (label inside the control) ────────────────────────────────────────────────────── */

export function FilterSelect({
  label, value, onChange, options, ariaLabel, minWidth = 120,
}: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; ariaLabel?: string; minWidth?: number;
}) {
  return (
    <label className="inline-flex items-center h-9 rounded-lg border border-[#E6DDCE] bg-white pl-3 pr-1 hover:border-[#D6C7B3] focus-within:border-[#9C5B3C] focus-within:ring-2 focus-within:ring-[#9C5B3C]/15 transition-colors">
      <span className="text-[12px] text-[#8C7E6E] whitespace-nowrap">{label}</span>
      <select
        aria-label={ariaLabel ?? label}
        value={value}
        onChange={e => onChange(e.target.value)}
        style={{ minWidth }}
        className="select-bare h-full pl-1.5 text-[13px] font-semibold text-[#221912]"
      >
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function DateFilter({ label, value, onChange, min, max }: { label: string; value: string; onChange: (v: string) => void; min?: string; max?: string }) {
  return (
    <label className="inline-flex items-center h-9 rounded-lg border border-[#E6DDCE] bg-white pl-3 pr-2 hover:border-[#D6C7B3] focus-within:border-[#9C5B3C] focus-within:ring-2 focus-within:ring-[#9C5B3C]/15 transition-colors">
      <span className="text-[12px] text-[#8C7E6E] whitespace-nowrap">{label}</span>
      <input type="date" aria-label={label} value={value} min={min} max={max} onChange={e => onChange(e.target.value)}
        className="h-full bg-transparent pl-1.5 text-[13px] font-semibold text-[#221912] focus:outline-none tabular-nums" />
    </label>
  );
}

/** Date picker with previous / next day buttons */
export function DayStepper({ value, onChange, max }: { value: string; onChange: (v: string) => void; max?: string }) {
  const shift = (days: number) => {
    const d = new Date(`${value}T00:00:00`);
    d.setDate(d.getDate() + days);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!max || iso <= max) onChange(iso);
  };
  return (
    <div className="inline-flex items-center h-9 rounded-lg border border-[#E6DDCE] bg-white overflow-hidden">
      <button type="button" aria-label="Previous day" onClick={() => shift(-1)} className="h-full px-2 text-[#8C7E6E] hover:bg-[#FAF7F2] hover:text-[#221912] cursor-pointer"><ChevronLeft className="w-4 h-4" /></button>
      <input type="date" aria-label="Date" value={value} max={max} onChange={e => e.target.value && onChange(e.target.value)}
        className="h-full px-2 border-x border-[#E6DDCE] text-[13px] font-semibold text-[#221912] focus:outline-none tabular-nums" />
      <button type="button" aria-label="Next day" onClick={() => shift(1)} disabled={!!max && value >= max}
        className="h-full px-2 text-[#8C7E6E] hover:bg-[#FAF7F2] hover:text-[#221912] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><ChevronRight className="w-4 h-4" /></button>
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, width = 240 }: { value: string; onChange: (v: string) => void; placeholder: string; width?: number }) {
  return (
    <label className="relative inline-flex items-center" style={{ width }}>
      <Search className="absolute left-3 w-4 h-4 text-[#B5A897] pointer-events-none" />
      <input type="search" aria-label={placeholder} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className="w-full h-9 pl-9 pr-3 rounded-lg border border-[#E6DDCE] bg-white text-[13px] text-[#221912] placeholder:text-[#B5A897] hover:border-[#D6C7B3] focus:outline-none focus:border-[#9C5B3C] focus:ring-2 focus:ring-[#9C5B3C]/15" />
    </label>
  );
}

export function ToolbarDivider() {
  return <span className="hidden sm:block w-px h-6 bg-[#E6DDCE]" aria-hidden />;
}

/* ─── Form field ───────────────────────────────────────────────────────────────────────────────────── */

export function Field({ label, hint, children, className, required }: { label: string; hint?: ReactNode; children: ReactNode; className?: string; required?: boolean }) {
  return (
    <label className={cn("flex flex-col gap-1.5 min-w-0", className)}>
      <span className="text-[12.5px] font-semibold text-[#5C4D3E]">{label}{required && <span className="text-[#9C5B3C]"> *</span>}</span>
      {children}
      {hint && <span className="text-[11.5px] text-[#8C7E6E] leading-snug">{hint}</span>}
    </label>
  );
}

export function FormSection({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[13.5px] font-bold text-[#221912]">{title}</div>
        {description && <div className="text-[12px] text-[#8C7E6E] mt-0.5">{description}</div>}
      </div>
      {children}
    </div>
  );
}

/* ─── Callouts ─────────────────────────────────────────────────────────────────────────────────────── */

const CALLOUT: Record<"info" | "warn" | "error" | "ok", { tone: Tone; icon: ReactNode }> = {
  info: { tone: "info", icon: <Info className="w-4 h-4" /> },
  warn: { tone: "warn", icon: <AlertTriangle className="w-4 h-4" /> },
  error: { tone: "critical", icon: <XCircle className="w-4 h-4" /> },
  ok: { tone: "good", icon: <CheckCircle2 className="w-4 h-4" /> },
};

/** Inline message with an icon; title optional. Errors are announced (role=alert). */
export function Notice({ tone = "info", title, children, action, onDismiss }: {
  tone?: "info" | "warn" | "error" | "ok"; title?: ReactNode; children?: ReactNode; action?: ReactNode; onDismiss?: () => void;
}) {
  const c = CALLOUT[tone];
  const t = TONE[c.tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-xl border px-4 py-3", t.bg, t.border)}>
      <span className={cn("shrink-0 mt-0.5", t.text)}>{c.icon}</span>
      <div className="flex-1 min-w-0 text-[13px] leading-relaxed text-[#3F342A]">
        {title && <div className={cn("font-semibold", t.text)}>{title}</div>}
        {children}
      </div>
      {action && <div className="shrink-0">{action}</div>}
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss" className="shrink-0 text-[#B5A897] hover:text-[#221912] cursor-pointer">
          <XCircle className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

/* ─── Workflow step tabs ───────────────────────────────────────────────────────────────────────────── */

export interface StepTab<T extends string> {
  id: T;
  label: string;
  /** e.g. "3 styles" or "99,696 pcs" */
  detail?: string;
  icon: ReactNode;
  done?: boolean;
}

/** Tabs that read as the planning workflow: numbered steps, a check when a step is complete */
export function StepTabs<T extends string>({ steps, value, onChange }: { steps: StepTab<T>[]; value: T; onChange: (t: T) => void }) {
  return (
    <nav role="tablist" aria-label="Planning steps" className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2 bg-white rounded-2xl border border-[#E6DDCE] p-2 shadow-[0_1px_2px_rgba(34,25,18,0.04)]">
      {steps.map((s, i) => {
        const active = s.id === value;
        return (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(s.id)}
            className={cn(
              "flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer min-w-0",
              active ? "bg-[#FBF5EF] ring-1 ring-[#EBD9C8]" : "hover:bg-[#FAF7F2]"
            )}
          >
            <span className={cn(
              "shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-[12px] font-bold [&>svg]:w-4 [&>svg]:h-4",
              active ? "bg-[#9C5B3C] text-white" : s.done ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-[#F6F1E8] text-[#8C7E6E] border border-[#E6DDCE]"
            )}>
              {s.done && !active ? <CheckCircle2 /> : s.icon}
            </span>
            <span className="min-w-0">
              <span className="block text-[11px] font-semibold text-[#B5A897]">Step {i + 1}</span>
              <span className={cn("block text-[13px] font-bold truncate", active ? "text-[#7A452D]" : "text-[#221912]")}>{s.label}</span>
              {s.detail && <span className="block text-[11.5px] text-[#8C7E6E] truncate tabular-nums">{s.detail}</span>}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/* ─── Tables ───────────────────────────────────────────────────────────────────────────────────────── */

/** Scroll container for wide tables inside a flush <Section>; header rows should be sticky */
export function TableScroll({ children, maxHeight = "65vh" }: { children: ReactNode; maxHeight?: string }) {
  return <div className="overflow-auto page-scrollbar" style={{ maxHeight }}>{children}</div>;
}

export function LoadingRows({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-14 text-[13px] text-[#8C7E6E]" role="status">
      <Loader2 className="w-4 h-4 animate-spin" /> {label}
    </div>
  );
}

/** Small legend swatch + text */
export function LegendItem({ swatch, children }: { swatch: string; children: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5 text-[12px] text-[#8C7E6E]"><span className={cn("w-3 h-3 rounded-[4px]", swatch)} />{children}</span>;
}
