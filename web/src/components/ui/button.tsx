// shadcn/ui Button, adapted to the dashboard's theme tokens.
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  // Switch text and background together. Interpolating opposite themes loses contrast.
  "btn inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap font-medium transition-[border-color] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: { default: "solid", outline: "outline-btn", ghost: "ghost" },
      size: { default: "h-9 px-3", sm: "h-8 px-2", icon: "size-9" },
    },
    defaultVariants: { variant: "outline", size: "default" },
  },
);
function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}
export { Button, buttonVariants };
