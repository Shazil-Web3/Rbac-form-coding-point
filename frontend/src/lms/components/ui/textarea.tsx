import * as React from "react"

import { cn } from "../../lib/utils"

const Textarea = React.forwardRef<any, any>(({ className, ...props }: any, ref: any) => {
  return (
    (<textarea
      className={cn(
        "flex min-h-[60px] w-full rounded-md border border-lms-input bg-transparent px-3 py-2 text-base shadow-sm placeholder:text-lms-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-lms-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className
      )}
      ref={ref}
      {...props} />)
  );
})
Textarea.displayName = "Textarea"

export { Textarea }
