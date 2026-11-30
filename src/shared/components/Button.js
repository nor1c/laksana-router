"use client";

import { cn } from "@/shared/utils/cn";

const variants = {
  primary: "border-primary-fill-hover bg-primary-fill text-on-primary hover:bg-primary-fill-hover",
  secondary: "bg-(--control-bg-emphasis) hover:bg-(--control-bg-hover)",
  outline: "",
  ghost: "",
  danger: "border-red-800 bg-red-700 text-white hover:bg-red-800",
  success: "border-green-800 bg-green-700 text-white hover:bg-green-800",
};

const sizes = {
  xs: "h-6 px-2.5 text-[11px] rounded-[6px] gap-1.5",
  sm: "h-7 px-3 text-xs rounded-[8px]",
  md: "h-9 px-4 text-sm rounded-[10px]",
  lg: "h-11 px-6 text-sm rounded-[10px]",
};

export default function Button({
  children,
  variant = "primary",
  size = "md",
  icon,
  iconRight,
  disabled = false,
  loading = false,
  fullWidth = false,
  className,
  ...props
}) {
  const isAction = Boolean(children) && props["aria-pressed"] === undefined && props["aria-expanded"] === undefined;
  return (
    <button type="button"
      className={cn(
        "inline-flex items-center justify-center gap-2 font-semibold transition-all duration-150 ease-out cursor-pointer",
        "active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100",
        isAction ? "action-button" : "text-text-muted hover:bg-surface-2 hover:text-text-main",
        isAction && variants[variant],
        sizes[size],
        fullWidth && "w-full",
        className
      )}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? (
        <span className={cn("material-symbols-outlined animate-spin", size === "xs" ? "text-[14px]" : "text-[18px]")}>progress_activity</span>
      ) : icon ? (
        <span className={cn("material-symbols-outlined", size === "xs" ? "text-[14px]" : "text-[18px]")}>{icon}</span>
      ) : null}
      {children}
      {iconRight && !loading && (
        <span className={cn("material-symbols-outlined", size === "xs" ? "text-[14px]" : "text-[18px]")}>{iconRight}</span>
      )}
    </button>
  );
}
