import React from "react";
import { Check } from "lucide-react";

interface CheckboxProps {
  checked: boolean;
  onChange: () => void;
  ariaLabel?: string;
  id?: string;
}

/**
 * Clean Light Mode checkbox:
 * - Unchecked: pure white box with subtle gray border.
 * - Checked: solid emerald (#059669) with a crisp white checkmark.
 */
export const Checkbox: React.FC<CheckboxProps> = ({
  checked,
  onChange,
  ariaLabel,
  id,
}) => (
  <button
    id={id}
    type="button"
    role="checkbox"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={onChange}
    className={`inline-flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px] transition-[background-color,border-color,transform] duration-150 active:scale-90 ${
      checked
        ? "border-accent bg-accent text-white"
        : "border-[color:var(--zf-check-border)] bg-white text-transparent hover:border-accent"
    }`}
  >
    <Check
      className={`h-3 w-3 transition-[opacity,transform] duration-150 ${
        checked ? "scale-100 opacity-100" : "scale-75 opacity-0"
      }`}
      strokeWidth={3}
    />
  </button>
);
