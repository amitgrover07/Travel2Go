# Frontend Redesign — Home & Global Identity

**Date:** 2026-12-02
**Goal:** Move the UI off the generic, "vibe-coded" SaaS look toward a
distinctive visual identity for a premium **Indian holiday-package** brand.
Verified live in the browser (dev server + screenshots).

## The problem (before)

The Home page hit nearly every tell of a generated page:

- An unused shadcn default-blue token system, with `blue-600` hardcoded
  everywhere instead.
- A centered hero with a single phrase colored blue ("With Premium Packages").
- `View Package →` / `Explore →` CTAs with appended arrows.
- Identical `rounded-2xl` cards, all with the same soft grey shadow, each
  lifting + blooming a blue shadow on hover (generic motion on every card).
- Clichéd copy: "Explore the World", "handpicked holiday packages", "your next
  unforgettable adventure".
- Hover behaviour wired through inline `ref` `addEventListener` callbacks, which
  also re-attach listeners on every ref call.

## Design direction (after)

An **Indian travel-atelier / editorial** identity, grounded in what the product
actually promises (fixed all-in pricing, GST invoice, tracked refund SLA).

**Color tokens** (`src/index.css`, exposed to Tailwind v4 via `@theme`):

| Token | Hex | Role |
|-------|-----|------|
| `ink` | `#17283F` | deep indigo — text, headings, dark UI |
| `paper` | `#FAF7F1` | warm page background |
| `marigold` | `#D98A0B` | saffron-gold accent, focus rings, CTAs |
| `peacock` | `#0E7A6B` | jewel secondary — trust, links, hovers |
| `line` | `#E6DDCE` | hairline borders |
| `muted` | `#6E6757` | warm grey secondary text |

Deliberately **not** the generic SaaS blue, and **not** the AI-default
cream + terracotta + serif combo — the accents are a festive Indian
marigold/peacock jewel pairing.

**Type:** Fraunces (optical serif) for display headlines; Hanken Grotesk for
body/UI. Two families, clearly distinct roles. Replaces Inter + Outfit.

**Layout & principles:**
- Asymmetric, left-aligned editorial hero: a large Fraunces headline paired with
  a postcard-framed photograph (marigold boarding-pass stub detail).
- Boldness spent in one place — the hero headline. Everything else stays quiet.
- Region switch is an underlined filter bar with live counts, not a pill in a
  grey box.
- Cards are quiet: a hairline border, no drop shadow, and on hover only the
  image zooms slightly and the title shifts to peacock — no card lift, no shadow
  bloom, no `→`. Motion respects `prefers-reduced-motion`.
- Copy rewritten in plain, active, user-facing language, grounded in the
  product's real guarantees.

## Files changed

| File | Change |
|------|--------|
| `frontend/index.html` | Swapped Google Fonts to Fraunces + Hanken Grotesk. |
| `frontend/src/index.css` | New `@theme` token system (color + fonts), body/heading defaults, brand-accent focus ring, re-themed form fields off blue onto the brand line + marigold, reduced-motion handling. |
| `frontend/src/components/MainLayout.jsx` | Page background `bg-gray-50` → `bg-paper`. |
| `frontend/src/components/Navbar.jsx` | Paper bar with hairline + sticky; ink/peacock links; outlined ink "Sign in" (no blue); "Log out" wording. |
| `frontend/src/pages/Home.jsx` | Full view rebuild: editorial hero with India photo (local `hero.png` as `onError` fallback), product-grounded copy, underline region filter with counts, restrained editorial package cards, directional empty state linking to the waitlist. Removed the inline `ref`/`addEventListener` hover hacks in favour of Tailwind `group-hover`. Prices shown with `₹`. All data-fetching/auth logic preserved unchanged. |

## Scope & follow-ups

- Redesigned: global identity (tokens, fonts, form fields), `MainLayout`,
  `Navbar`, and the `Home` page. Other pages (`Login`, `Register`, `Checkout`,
  `PackageDetails`, `Admin`, `TrustPortal`) inherit the new fonts and form
  theming so they don't clash, but their layouts are **not** yet redesigned to
  the new system — recommended as the next pass.
- The package cards could not be screenshot live (the dev server had no backend,
  so no packages load); they are build-validated and use the same tokens.
- The logo (`/logo.svg`) is still the brand's blue mark; it reads acceptably
  against ink + marigold (blue/gold are complementary), but a palette-matched
  mark would tighten the identity further.

## Validation

- `npm run build` succeeds (Tailwind `@theme` tokens, fonts, and JSX all compile).
- Rendered and screenshotted at 1280px: hero, nav, trust row, filter bar, and
  empty state all display correctly with the new identity.
