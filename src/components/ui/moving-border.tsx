import React from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The main call to action: a solid pill. `containerClassName` sizes the pill and `className`
 * lays out what is inside it. The pill is as wide as its label unless it is told to be w-full.
 */
export function Button({
  children,
  as: Component = "button",
  containerClassName,
  className,
  loading,
  disabled,
  ...otherProps
}: {
  children: React.ReactNode;
  as?: React.ElementType;
  containerClassName?: string;
  className?: string;
  loading?: boolean;
  disabled?: boolean;
  [key: string]: unknown;
}) {
  const fullWidth = /(^|\s)w-full(\s|$)/.test(containerClassName ?? "");

  return (
    <Component
      className={cn(
        "inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-[var(--cta)] px-6 text-[var(--cta-foreground)] transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-50",
        containerClassName,
        !fullWidth && "w-auto"
      )}
      {...(Component === "button" ? { disabled: disabled || loading } : {})}
      {...otherProps}
    >
      <span className={cn("flex w-full items-center justify-center whitespace-nowrap", className, "text-[0.9375rem] font-semibold")}>
        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {children}
      </span>
    </Component>
  );
}
