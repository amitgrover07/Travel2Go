# Frontend Redesign — All Pages (Phase 2)

**Date:** 2026-12-04
**Goal:** Extend the Indian travel-atelier design system (established on Home in
`FRONTEND_REDESIGN.md`) across every remaining page, with each screen's UI
reflecting the backend capability it serves. Verified live in the browser.

Depth was tiered by how public the surface is: **bespoke redesigns** for the
public auth/booking/trust pages; a **systematic brand pass** for the large
internal Admin tooling (so it is cohesive and off generic blue without a risky
per-screen rebuild of complex logic). No screen was left on the old palette.

All page logic, handlers, and API calls were preserved — changes are presentation
only, except one latent bug fix (noted below).

---

## New shared component

**`src/components/AuthLayout.jsx`** — a split-screen auth shell: an ink brand
panel stating the product's real guarantees (fixed pricing, GST invoice, tracked
refund SLA) beside the form, collapsing to form-only on mobile. Exports shared
control styles (`authField`, `authLabel`, `btnPrimary`, `btnOutline`) so every
auth form matches.

## Bespoke redesigns (public)

| Page | Backend it serves | What changed |
|------|-------------------|--------------|
| `Login.jsx` | email/password, phone OTP, Google OAuth | Rebuilt on `AuthLayout`. Email/phone method switch is now an underline, not a boxed pill; brand buttons; OTP step shows where the code went and that it expires in 5 min. All auth flows and the dev bypass untouched. |
| `Register.jsx` | `/auth/register` | Rebuilt on `AuthLayout`; password hint; brand controls. |
| `ForgotPassword.jsx` | `/auth/forgot-password`, `/auth/reset-password` | Rebuilt on `AuthLayout` with a clear 2-step indicator (verify email → new password). |
| `Checkout.jsx` | trip/leg creation, Razorpay order, webhook-driven status poll | Real 3-step stepper; leg type chosen from icon tiles (rail/flight/hotel/cab); amount shown in **₹** alongside the paise field; distinct processing / confirmed / failed states; copy explains we confirm only once the bank does. Razorpay + polling logic unchanged. |
| `TrustPortal.jsx` | F1 waitlist predictor, F3 refund SLA, G2 price-signing | Converted from a dark glassmorphic + single-blue-accent dashboard (every generated-page tell: ALL-CAPS tracked labels, pulse, `→` suffixes) to an editorial paper layout with underline tabs. All three tools and their logic (PNR heuristic, live 72h countdown, fee calculator) preserved; status colors mapped to peacock/marigold/red. |
| `PackageDetails.jsx` | packages, allocation rules, live quote engine, booking | Full brand color pass (blue/indigo/purple → ink/peacock/marigold); `animate-pulse` tell removed; headings pick up Fraunces via the global rule. The intricate room-allocation / fleet / pricing logic was **not** touched. **Bug fix:** `AlertCircle` was used (the "no adults" warning) but never imported — it would crash the page when travellers dropped to zero adults; now imported. |

## Systematic brand pass (internal Admin tooling)

`Admin.jsx`, `AdminAllocationRules.jsx`, `AdminConfigurator.jsx`,
`AdminConfiguratorCategories.jsx`, `AdminLeads.jsx`, `AdminPMPlayground.jsx`,
`AdminUsers.jsx`, `ImageGallery.jsx`, `OAuth2RedirectHandler.jsx`,
`SkeletonLoader.jsx`:

- Every generic accent color (blue / indigo / purple, and the stray pink / teal
  theming in the PM Playground) remapped to the brand tokens — dark solids to
  `ink` (so button text stays legible), lighter fills/borders into the peacock
  family, rings/accents to `marigold`. Decorative gradients dropped.
- `animate-pulse` decorations removed.
- Headings adopt Fraunces automatically via the global `h1,h2,h3` rule.
- Red / amber / green kept as universal status colors.

These screens are now visually consistent with the brand but keep their existing
layouts; a bespoke per-screen redesign of the Admin suite remains a future pass.

## Global fix

`src/index.css` — the base `h1,h2,h3` rule no longer forces `color: ink`. It was
overriding inherited colour and rendering headings invisibly dark-on-dark on the
new ink panels (e.g. the `AuthLayout` headline). Headings now inherit, staying
ink on paper and light on dark panels.

## Validation

- `npm run build` passes after every step.
- `grep` confirms **zero** remaining generic `blue/indigo/purple/pink/teal/…`
  accent classes anywhere in `src/`.
- Rendered and screenshotted at 1280px: Login (split-screen brand panel),
  TrustPortal (editorial tools), and the Admin shell all display correctly on the
  brand palette. (Package cards / PackageDetails / data-driven admin views need
  the backend to populate, so were build-validated rather than shot live.)

## Known follow-ups

- The logo (`/logo.svg`) is still the brand's blue mark.
- Admin screens got the brand pass, not a bespoke redesign.
- `PackageDetails` and data-heavy admin views weren't screenshot live (no backend).
