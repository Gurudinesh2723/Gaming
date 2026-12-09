/** Wrapper position: keep caller's absolute/fixed/sticky classes; otherwise relative so the canvas can fill it. */
export function wrapPos(className?: string): 'relative' | undefined {
  return /\b(absolute|fixed|sticky)\b/.test(className ?? '') ? undefined : 'relative';
}
