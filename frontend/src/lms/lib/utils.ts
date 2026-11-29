// @ts-nocheck -- ported unchanged from Documents/project (untyped there); add real types file by file later.
import { clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs) {
  return twMerge(clsx(inputs))
} 


export const isIframe = window.self !== window.top;
