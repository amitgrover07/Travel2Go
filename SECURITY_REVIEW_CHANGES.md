# Security & Correctness Review — Change Log

**Date:** 2026-12-02
**Scope:** Security + correctness review across all 15 backend microservices
(`microservices/*`), focus chosen by the maintainer. Changes were applied
directly to the working tree; nothing was committed.

**Method:** Static review of every controller and its `SecurityConfig`, plus
targeted scans for the vulnerability classes this project has been hardening in
recent commits (IDOR, header-spoof auth, injection, weak crypto, overflow). The
codebase is already well-hardened — most endpoints enforce ownership/role both
at the Spring filter chain *and* in-handler (the "defense in depth" pattern from
commit `49640c2`). The items below are the gaps that remained.

---

## Changes applied (3)

### 1. Predictable one-time codes → CSPRNG — **HIGH**
**File:** `microservices/identity-service/.../controller/AuthController.java`

Password-reset codes (`/api/auth/forgot-password`) and phone-login OTPs
(`/api/auth/send-login-otp`) were generated with `new java.util.Random()`.
`java.util.Random` is a time-seeded linear-congruential generator: its output is
predictable, so an attacker who can estimate the seed (or observe a few codes)
can predict the next code and take over an account. OTPs and reset codes must
come from a CSPRNG.

A secondary bug: `nextInt(999999)` yields `0..999998` — the code `999999` could
never be issued, and the formatting biased the distribution.

**Fix:**
- Added a shared `private static final SecureRandom OTP_RANDOM`.
- Added `generateOtp()` → `String.format("%06d", OTP_RANDOM.nextInt(1_000_000))`,
  giving a uniform `000000..999999`.
- Both call sites now use `generateOtp()`; the `java.util.Random` import is gone.

### 2. OTP verification endpoint was not rate-limited — **HIGH**
**File:** `microservices/identity-service/.../security/RateLimitingFilter.java`

`RateLimitingFilter` throttled `login`, `send-login-otp`, `forgot-password` and
`reset-password`, but **not** `/api/auth/verify-login-otp` — the exact endpoint
an attacker hits to brute-force a 6-digit phone OTP (10^6 space, 5-minute
window). Without a limit, unlimited guesses were allowed.

**Fix:** Added `path.startsWith("/api/auth/verify-login-otp")` to the throttled
set. With the existing 10 req/min/IP cap, brute-forcing a 6-digit OTP now takes
~10^5 minutes — infeasible within the code's validity window.

### 3. Manual-refund endpoint missing in-handler authorization — **MEDIUM (defense in depth)**
**File:** `microservices/payment-service/.../controller/PaymentController.java`

`POST /api/payments/{bookingRef}/refund` is gated to `ROLE_ADMIN` in
`SecurityConfig`, but it was the only admin endpoint in `PaymentController`
*without* the in-handler `currentUserIsAdmin()` check that `settleRefund`,
`floatBalance` and `floatTopUp` all have. The service method
`refund(bookingRef, trigger)` runs privileged — internally it calls
`getStatus(ref, ref, /*isAdmin*/ true)`, bypassing ownership — so if the filter
chain were ever misconfigured, any authenticated caller could refund any
booking.

**Fix:** Added the `currentUserIsAdmin()` → `403` guard, matching the sibling
endpoints and the project's established defense-in-depth pattern.

---

## Recommendations (reviewed, not changed)

These are real but were left alone because the fix needs environment/config
knowledge or a product decision, and a blind change could regress behaviour.

| # | Where | Issue | Suggested fix |
|---|-------|-------|---------------|
| R1 | `RateLimitingFilter.getClientIp()` | Trusts the raw `X-Forwarded-For` leftmost value, which the client controls → the per-IP rate limit is trivially bypassed by forging/rotating `XFF`. `WaitlistController` already documents the opposite, correct approach. | Use `request.getRemoteAddr()` and configure Tomcat's `RemoteIp` valve (`server.tomcat.remoteip.*`) with an internal-proxy allow-list, exactly as `waitlist-service` does. Requires confirming the api-gateway proxy topology first, else all users collapse to the gateway IP and self-throttle. |
| R2 | `AuthController.forgotPassword()` | Response distinguishes "user not found / social login" from success → account enumeration. | Return a generic "if the account exists, a code was sent" for both cases. (Product trade-off vs. UX.) |
| R3 | `BookingController:179`, `NotificationController`, `EmailService:94` | `e.printStackTrace()` / `System.out`/`System.err` in production paths → unstructured logs, possible info leak. | Replace with SLF4J logger at the right level; don't log request bodies/PII. |
| R4 | Repo root | Tracked build/scratch cruft: `TestFormat.class`, `TestFormat2.class`, `TestPdf.class`, `TestRichText.class`, and scratch sources `TestFormat*.java`, `TestPdf.java`, `TestRichText.java`, `check_str.js`, `test_strip.js`. | `git rm` them and add `*.class` to `.gitignore`. Not a security issue, but `.class` files should never be committed. |

---

## Items verified clean (no change needed)

- **Webhook signatures** — `SandboxPaymentProvider` uses `MessageDigest.isEqual`
  (constant-time); `RazorpayProvider` delegates to the SDK's verifier. Good.
- **Agent API keys** — `ApiKeyRegistry` resolves via `HashMap` lookup on
  high-entropy keys; no meaningful timing side-channel.
- **Share tokens** — `WaitlistService` uses `UUID.randomUUID()` (CSPRNG-backed,
  122 bits). Good.
- **IDOR / ownership** — payment, invoice, subscription, trip/disruption and
  group controllers consistently pass the authenticated principal to the service
  and enforce ownership/role; admin-only routes are gated in both `SecurityConfig`
  and the handler.
- **SQL** — the one native query (`InvoiceNumberService`) is fully parameterised
  (`:fy`); no string-built SQL from user input found.
- **Security configs** — all 15 services gate admin paths; `waitlist-service`
  `permitAll` is intentional (public, login-free F1 API); CSRF-disabled is correct
  for these stateless JWT APIs.

---

## Validation

- IDE (Eclipse JDT) reports **no errors** on the three edited files.
- Edits are minimal and local; no API signatures or behaviour changed except the
  intended authorization/throttle/randomness hardening.
- A full `mvn verify` was **not** run (multi-module reactor needs RabbitMQ/Redis/
  DB and network); recommend running it before commit.
