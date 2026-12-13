import { cn } from "@/lib/ui/utils";

interface InlineCodeProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Inline code was brand blue, and so is every link in docs prose. In a
 * paragraph that mentions `scanners` and links to the API reference in the
 * same sentence, the two were the same colour with no underline on either,
 * so the only way to tell a clickable thing from a literal was to point at
 * it. The chip already reads as code from the mono face and the tinted
 * background; --foreground makes it the more legible of the two as well.
 *
 * Sized in em rather than a fixed text-xs so it scales with whatever it sits
 * in: 12px was correct in a 14px paragraph and undersized in a heading.
 *
 * Its own module, with no state and no highlighter, so a client component can
 * use it without reaching the code block that imports the highlighter.
 */
export function InlineCode({ children, className }: InlineCodeProps) {
  return (
    <code
      className={cn(
        "rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.875em] text-foreground wrap-break-word",
        className,
      )}
    >
      {children}
    </code>
  );
}
