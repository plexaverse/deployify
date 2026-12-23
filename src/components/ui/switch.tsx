import * as React from "react"
import { cn } from "@/lib/utils"

interface SwitchProps extends React.InputHTMLAttributes<HTMLInputElement> {
    onCheckedChange?: (checked: boolean) => void
}

const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, checked, onCheckedChange, ...props }, ref) => (
    <label className="relative inline-flex items-center cursor-pointer group">
      <input
        type="checkbox"
        className="sr-only peer"
        checked={checked}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
        ref={ref}
        {...props}
      />
      <div className={cn(
        "h-7 w-12 rounded-full bg-[var(--border-hover)] transition-colors peer-checked:bg-[#7c6ff0] peer-disabled:opacity-50 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--primary)] after:absolute after:start-[3px] after:top-[3px] after:h-[22px] after:w-[22px] after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:after:translate-x-5 rtl:peer-checked:after:-translate-x-5",
        className
      )}></div>
    </label>
  )
)
Switch.displayName = "Switch"

export { Switch }
