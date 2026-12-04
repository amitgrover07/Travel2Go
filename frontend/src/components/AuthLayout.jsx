import React from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';

/**
 * Split-screen shell for the auth pages: an ink brand panel that states what the
 * product promises (the same guarantees the backend enforces — fixed pricing,
 * GST invoicing, tracked refund SLA) beside the form itself. The panel collapses
 * on small screens so the form leads on mobile.
 */
const PROMISES = [
  'Fixed, all-in pricing — no surprises at checkout',
  'A proper GST invoice on every booking',
  'A refund promise, tracked to the hour',
];

const AuthLayout = ({ title, subtitle, children, footer }) => {
  return (
    <div className="min-h-screen bg-paper lg:grid lg:grid-cols-2">
      <aside className="hidden lg:flex flex-col justify-between bg-ink text-paper p-12">
        <div className="h-1.5 w-24 rounded-full bg-marigold" />

        <div>
          <h1 className="font-display text-5xl font-medium leading-[1.06]">
            Holidays planned
            <br />down to the last rupee.
          </h1>
          <p className="mt-6 max-w-sm text-lg text-paper/70">
            Curated trips across India and beyond — booked with the receipts to
            prove it.
          </p>
          <ul className="mt-10 space-y-3">
            {PROMISES.map((p) => (
              <li key={p} className="flex items-start gap-3 text-paper/85">
                <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-marigold" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>

        <Link to="/" className="text-sm text-paper/60 transition-colors hover:text-paper">
          Back to travel2go.in
        </Link>
      </aside>

      <main className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-md">
          <h2 className="font-display text-3xl font-medium text-ink">{title}</h2>
          {subtitle && <p className="mt-2 text-muted">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-8 text-center text-sm text-muted">{footer}</div>}
        </div>
      </main>
    </div>
  );
};

/** Shared control styles so every auth form matches. */
export const authField =
  'block w-full px-3.5 py-2.5 text-ink placeholder-muted/60 rounded-lg bg-surface sm:text-sm';
export const authLabel = 'block text-sm font-medium text-ink mb-1.5';
export const btnPrimary =
  'w-full inline-flex justify-center items-center rounded-full bg-ink text-paper px-4 py-2.5 text-sm font-medium transition-colors hover:bg-ink-soft disabled:opacity-60';
export const btnOutline =
  'inline-flex justify-center items-center rounded-full border border-line bg-surface text-ink px-4 py-2.5 text-sm font-medium transition-colors hover:border-ink';

export default AuthLayout;
