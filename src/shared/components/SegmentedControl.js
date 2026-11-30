"use client";

import { cn } from "@/shared/utils/cn";

const SEGMENT_SIZES = {
  sm: "h-7 text-xs",
  md: "h-9 text-sm",
  lg: "h-11 text-base",
};

const EMPTY_OPTIONS = [];

export default function SegmentedControl({
  options = EMPTY_OPTIONS,
  value,
  onChange,
  size = "md",
  className,
}) {

  return (
    <div
      className={cn(
        "choice-group inline-flex items-center gap-1 overflow-x-auto",
        className
      )}
    >
      {options.map((option) => (
        <button type="button"
          key={option.value}
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={cn(
            "choice-button shrink-0 px-3 rounded-md font-medium transition-colors",
            SEGMENT_SIZES[size]
          )}
        >
          {option.icon && (
            <span className="material-symbols-outlined text-[16px] mr-1.5">
              {option.icon}
            </span>
          )}
          {option.label}
        </button>
      ))}
    </div>
  );
}
