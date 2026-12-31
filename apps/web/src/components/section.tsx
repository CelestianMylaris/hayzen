import type { ReactNode } from "react";
import { cx } from "~/lib/format";

// Apart from bits.tsx, which pulls in the desktop store: the phone app uses these too.

export function Section(props: {
  readonly title: string;
  readonly icon?: ReactNode;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <section className={cx("mb-7", props.className)}>
      <div className="mb-2 flex items-center justify-between gap-4">
        <h2 className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-fg">
          {props.icon && <span className="text-fg-subtle">{props.icon}</span>}
          {props.title}
        </h2>
        {props.aside && <div className="text-xs text-fg-muted">{props.aside}</div>}
      </div>
      {props.children}
    </section>
  );
}

export function Progress({
  value,
  tone = "accent",
  className,
}: {
  readonly value: number;
  readonly tone?: "accent" | "ok" | "warn";
  readonly className?: string;
}) {
  const pctValue = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div
      className={cx("h-1.5 overflow-hidden rounded-full bg-surface-3", className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pctValue)}
    >
      <div
        className={cx(
          "h-full rounded-full transition-[width] duration-300",
          tone === "accent" && "bg-brand",
          tone === "ok" && "bg-ok",
          tone === "warn" && "bg-warn",
        )}
        style={{ width: `${pctValue}%` }}
      />
    </div>
  );
}
