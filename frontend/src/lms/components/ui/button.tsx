import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva } from "class-variance-authority";

import { cn } from "../../lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-lms-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-lms-primary text-lms-primary-foreground shadow hover:bg-lms-primary/90",
        destructive:
          "bg-lms-destructive text-lms-destructive-foreground shadow-sm hover:bg-lms-destructive/90",
        outline:
          "border border-lms-input bg-transparent shadow-sm hover:bg-lms-accent hover:text-lms-accent-foreground",
        secondary:
          "bg-lms-secondary text-lms-secondary-foreground shadow-sm hover:bg-lms-secondary/80",
        ghost: "hover:bg-lms-accent hover:text-lms-accent-foreground",
        link: "text-lms-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-10 rounded-md px-8",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

const Button = React.forwardRef<any, any>(({ className, variant, size, asChild = false, ...props }: any, ref: any) => {
  const Comp = asChild ? Slot : "button"
  return (
    (<Comp
      className={cn(buttonVariants({ variant, size, className }))}
      ref={ref}
      {...props} />)
  );
})
Button.displayName = "Button"

export { Button, buttonVariants }
