import Button from "@/shared/components/Button.js";
import Input from "@/shared/components/Input.js";
import Select from "@/shared/components/Select.js";

export const quickDays = ["1", "7", "28"];
export const defaultPeriod = { mode: "days", value: "28" };
export const unchangedPeriod = { mode: "unchanged", value: "" };

const periodModes = [
  { value: "days", label: "Number of days" },
  { value: "permanent", label: "Permanent" },
  { value: "date", label: "Ends on a date" },
];
const editPeriodModes = [{ value: "unchanged", label: "Keep current period" }, ...periodModes];

export function periodPatch({ mode, value }) {
  if (mode === "unchanged") return {};
  if (mode === "permanent") return { activeUntil: null };
  if (mode === "days" || mode === "custom") {
    const activeDays = Number(value);
    if (!Number.isSafeInteger(activeDays) || activeDays < 1) throw new Error("Enter at least one active day.");
    return { activeDays };
  }
  const end = new Date(`${value}T00:00:00`);
  end.setDate(end.getDate() + 1);
  if (!Number.isFinite(end.getTime()) || end.getTime() <= Date.now()) throw new Error("Choose a valid last active day.");
  return { activeUntil: end.toISOString() };
}

export default function PeriodFields({ period, onChange, label, edit = false, disabled = false }) {
  const byDate = period.mode === "date";
  const inputLabel = byDate ? "Last active day" : "Active days";
  return (
    <>
      <Select label={label} aria-label={label} options={edit ? editPeriodModes : periodModes} disabled={disabled}
        value={period.mode} onChange={(e) => onChange({ mode: e.target.value, value: "" })} />
      {(byDate || period.mode === "days") && (
        <Input label={inputLabel} aria-label={inputLabel} disabled={disabled}
          type={byDate ? "date" : "number"} min={byDate ? undefined : 1}
          step={byDate ? undefined : 1} value={period.value}
          hint={byDate ? "Ends at midnight after the selected date in your local time." : undefined}
          onChange={(e) => onChange({ ...period, value: e.target.value })} />
      )}
      {period.mode === "days" && (
        <div className="choice-group flex flex-wrap gap-2" role="group" aria-label="Quick active days">
          {quickDays.map((days) => (
            <Button key={days} size="sm" variant="ghost" className="choice-button" disabled={disabled}
              aria-pressed={period.value === days} onClick={() => onChange({ mode: "days", value: days })}>
              {days} {days === "1" ? "day" : "days"}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
