import type { ButtonHTMLAttributes } from "react";

import { cn } from "../../lib/cn";

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost" | "outline" | "dangerOutline" | "tonal";
type ButtonSize = "sm" | "md" | "lg" | "icon";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

const variants: Record<ButtonVariant, string> = {
  tonal: "bg-[var(--nav-selected)] text-primary hover:bg-primary/15 focus-visible:outline-primary disabled:bg-surface-container-high disabled:text-on-surface-variant",
  primary:
    "bg-primary text-on-primary hover:bg-primary-container focus-visible:outline-outline",
  secondary:
    "bg-secondary text-on-secondary hover:bg-secondary-container hover:text-on-secondary-container focus-visible:outline-outline",
  danger:
    "bg-error text-on-error hover:bg-error-container hover:text-on-error-container focus-visible:outline-error",
  outline: "border border-outline-variant bg-surface text-on-surface hover:bg-surface-container focus-visible:outline-outline",
  dangerOutline: "border border-outline-variant bg-surface text-error hover:bg-error/10 focus-visible:outline-error",
  ghost:
    "bg-surface-container text-on-surface hover:bg-surface-container-high focus-visible:outline-outline",
};

const sizes: Record<ButtonSize, string> = {
  icon: "size-11 p-0",
  sm: "h-9 px-3 text-sm",
  md: "h-touch px-4 text-sm",
  lg: "h-12 px-5 text-base",
};

export function Button({
  className,
  variant = "primary",
  size = "md",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center rounded-md font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}
