import { useState } from "react";
import Button from "@/shared/components/Button.js";
import Input from "@/shared/components/Input.js";
import TokenAmountInput from "./TokenAmountInput.js";
import { defaultPeriod, quickDays, unchangedPeriod } from "./PeriodFields.js";

const validityOptions = [
  ...quickDays.map((value) => ({ mode: "days", value, label: value === "1" ? "1 day" : `${value} days` })),
  { mode: "custom", value: defaultPeriod.value, label: "Custom days" },
  { mode: "date", value: "", label: "End date" },
  { mode: "permanent", value: "", label: "No expiry" },
];

const fieldStyle = "h-9 rounded-lg bg-surface py-0 shadow-none ring-1 ring-inset ring-border-subtle";

export default function TokenPackFields({ title, amount, onAmountChange, period, onPeriodChange, disabled = false }) {
  return (
    <section className="space-y-3 rounded-xl bg-surface-2/55 p-3.5 ring-1 ring-inset ring-border-subtle">
      <h3 className="text-sm font-semibold text-text-main">{title}</h3>
      <TokenAmountInput
        label="Tokens" value={amount} onChange={onAmountChange} disabled={disabled}
        inputClassName={`${fieldStyle} tabular-nums`} placeholder="0"
      />
      <ValidityFields label="Pack validity" period={period} onPeriodChange={onPeriodChange} disabled={disabled} />
    </section>
  );
}

export function ValidityFields({ label, period, onPeriodChange, disabled = false, allowUnchanged = false }) {
  const [editing, setEditing] = useState(false);
  const byDate = period.mode === "date";
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      {allowUnchanged && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-surface-2/55 px-3 py-1">
          <span className="text-xs text-text-muted">{period.mode === "unchanged" ? "Current period" : "New period"}</span>
          <Button size="sm" variant="ghost" aria-expanded={editing} onClick={() => {
            if (editing) onPeriodChange(unchangedPeriod);
            setEditing(!editing);
          }}>
            {editing ? "Keep current" : "Change period"}
          </Button>
        </div>
      )}
      {(!allowUnchanged || editing) && <div className="grid grid-cols-3 gap-1.5">
        {validityOptions.map(({ mode, value, label }) => {
          const selected = period.mode === mode && (mode !== "days" || period.value === value);
          return (
            <Button key={label} size="sm" variant="ghost" aria-pressed={selected} disabled={disabled}
              className="h-8 min-w-0 rounded-md bg-surface px-1.5! leading-tight text-text-muted ring-1 ring-inset ring-border-subtle hover:bg-surface-3/60 hover:text-text-main focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary aria-pressed:bg-primary/12 aria-pressed:text-text-main aria-pressed:ring-primary/50"
              onClick={() => {
                if (!selected) onPeriodChange({ mode, value });
              }}>
              {label}
            </Button>
          );
        })}
      </div>}
      {(byDate || period.mode === "custom") && (
        <Input className="mt-3" inputClassName={fieldStyle} disabled={disabled}
          label={byDate ? "Last active day" : "Active days"}
          aria-label={byDate ? "Last active day" : "Active days"}
          type={byDate ? "date" : "number"} min={byDate ? undefined : 1} step={byDate ? undefined : 1}
          value={period.value} onChange={(event) => onPeriodChange({ ...period, value: event.target.value })}
          hint={byDate ? "Ends at midnight after this date in your local time." : undefined}
        />
      )}
    </fieldset>
  );
}
