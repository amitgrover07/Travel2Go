# Travel2Go — GCP Deployment Guide

This guide covers deploying the Travel2Go microservices platform and React/Vite frontend to Google Cloud Platform (project `travel2go-495007`, region `asia-south2`). It accounts for the **actual state of this repository** as of the December 2026 audit, including the 4 newer modules (`waitlist-service`, `agent-api`, `subscription-service`, `invoice-service`) and the known blockers that must be resolved before traffic goes live.

> [!IMPORTANT]
> Several **P0 blockers** in the current codebase will prevent a successful production deployment even if all GCP resources exist. Complete **Section 1 (Pre-Deployment Checklist)** before running Sections 3–12.

---

## Architecture Overview

```mermaid
flowchart LR
    U[Browser / Mobile] --> FH["Firebase Hosting\n(React/Vite dist)"]
    FH -->|"/api/**, /oauth2/**, /login/oauth2/**"| GW["api-gateway\n(Cloud Run, public, min=1)"]

    subgraph CR["Google Cloud Run (asia-south2)"]
        GW --> ID["identity-service"]
        GW --> PKG["package-service"]
        GW --> MED["media-service"]
        GW --> BK["booking-service\n(internal)"]
        GW --> TRIP["trip-service\n(internal)"]
        GW --> PAY["payment-service\n(internal, min=1)"]

        BK --> NOTIF["notification-service\n(should be internal!)"]
        BK --> PKG
        BK --> ID
        ID --> NOTIF
        TRIP --> BK
        TRIP --> NOTIF
        TRIP --> PAY

        subgraph NEW["Phase F1-F7 Services (optional for v1)"]
            WL["waitlist-service"]
            AGT["agent-api"]
            SUB["subscription-service"]
            INV["invoice-service"]
        end
    end

    ID & PKG & BK & MED & NOTIF & TRIP & WL --> FS[("Firestore\nnamed DB: travel2go-db")]
    MED & NOTIF & ID & PKG & BK --> GCS[("Cloud Storage\nmedia + email buckets")]
    PAY --> SQL_P[("Cloud SQL PG15\nt2g_payments")]
    SUB --> SQL_S[("Cloud SQL PG15\nt2g_subscriptions")]
    INV --> SQL_I[("Cloud SQL PG15\nt2g_invoices")]
    BK & TRIP & PAY --> RMQ[("RabbitMQ\n(CloudAMQP / GCE)")]
    RBF["reactive-booking-function"] -.-> RMQ
    RBF -.-> RDS[("Redis\n(Upstash / Memorystore)")]
    PAY --> RZP["Razorpay API / Webhooks"]
    NOTIF --> SMTP["SMTP / Twilio"]
```

---

## 1. Pre-Deployment Checklist (P0 Blockers — Fix Before Deploy)

Do **not** push straight to Cloud Run before addressing these items from the repo audit:

| # | Issue | Where | Required Fix |
|---|---|---|---|
| 1 | **4-way Java version mismatch** (`pom.xml` = Java **25**, Spring Boot `4.1.1`; CI/Deploy = JDK **17**; 9 Dockerfiles = `temurin:17-jdk-jammy`; 4 Dockerfiles = `temurin:25-jdk-jammy`) | `microservices/pom.xml`, `.github/workflows/backend-*.yml`, 9 Dockerfiles | Standardize **all** CI workflows, deploy scripts, and Dockerfiles on **Java 25** (e.g., `eclipse-temurin:25-jre-jammy` at runtime) **or** downgrade parent POM + Spring Boot to Java 21 LTS. |
| 2 | **No Cloud Run OIDC auth header for internal services** | `api-gateway`, `trip-service`, `booking-service`, `agent-api` | When `trip-service`, `booking-service`, and `payment-service` use `--no-allow-unauthenticated`, Cloud Run rejects any call without a Google ID token (`Authorization` or `X-Serverless-Authorization: Bearer <ID_TOKEN>`). Because `Authorization` carries the user JWT, add a filter/Feign interceptor that mints an ID token for the target URL and sets **`X-Serverless-Authorization`**. (Alternative for initial launch only: use `--ingress=internal` with VPC or keep internal services temporarily authenticated via app-level JWT + API key until OIDC is wired — **never** leave `notification-service` open.) |
| 3 | **Startup probes blocked by Spring Security** | `identity-service`, `booking-service`, `trip-service`, `payment-service`, `invoice-service`, `subscription-service`, `media-service`, `notification-service`, `package-service` | Only `agent-api` and `waitlist-service` permit `/actuator/health/**`. Add `.requestMatchers("/actuator/health", "/actuator/health/**").permitAll()` to every service's `SecurityConfig` — otherwise Cloud Run startup probes fail with 401/403 and revisions never become healthy. |
| 4 | **`RazorpayProvider` rejects secrets < 32 bytes** | `microservices/payment-service/.../RazorpayProvider.java` | Real Razorpay `key_secret` values are typically ~24 chars. Relax `MIN_SECRET_BYTES` for `razorpay.key-secret` (keep 32+ bytes for `webhook-secret` if you generate it yourself), otherwise the service refuses to start. |
| 5 | **`notification-service` is unauthenticated and public** | `notification-service` `SecurityConfig.java` + deploy flags | `.requestMatchers("/api/notifications/**").permitAll()` + `--allow-unauthenticated` lets anyone send emails/SMS OTPs via your Twilio/SMTP bill. Change deploy flag to `--no-allow-unauthenticated` and restrict `roles/run.invoker` to `t2g-identity`, `t2g-booking`, and `t2g-trip`. |
| 6 | **Named Firestore DB `travel2go-db` not created** | `infra/scripts/setup-gcp-resources.*` | Scripts only enable `firestore.googleapis.com`; they never create the named database `travel2go-db`. Create it explicitly in Section 3. |
| 7 | **GCS bucket name mismatch** | `application.properties` vs `infra/` | Services default to `travel2go-media-bucket` and `travel2go-email-archives`, while `infra/` creates `travel2go-media` and `travel2go-email-templates`. Pass `GCP_BUCKET_NAME` and `GCP_EMAIL_BUCKET_NAME` explicitly to every service that needs them. |
| 8 | **Missing `postgres-socket-factory` in 2 services** | `invoice-service/pom.xml`, `subscription-service/pom.xml` | Add `com.google.cloud.sql:postgres-socket-factory` (matching `payment-service/pom.xml`) if connecting to Cloud SQL via `--add-cloudsql-instances`. Also create separate databases (`t2g_invoices`, `t2g_subscriptions`) so Flyway tables do not collide. |
| 9 | **`payment-service` scheduled jobs stop at `min-instances=0`** | `OutboxRelay.java` (1.5s), `RefundSlaMonitor.java` (60s) | Deploy `payment-service` with **`--min-instances=1`** (already using `--no-cpu-throttling`). |
| 10 | **`preserve-host-header=true` on `api-gateway`** | `microservices/api-gateway/.../application.properties` | Remove or set `false` when routing to Cloud Run `*.run.app` backends — forwarding the external `Host` header can cause Google Frontend to return HTTP 404. |
| 11 | **Missing `VITE_RAZORPAY_KEY_ID` in deploy scripts** | `infra/scripts/build-and-deploy-all.*` | Pass `VITE_RAZORPAY_KEY_ID` (public key ID only, never the secret) during `npm run build` so Razorpay Checkout initializes. |
| 12 | **Secret placeholders / weak passwords** | `backend-deploy.yml`, `build-and-deploy-all.*`, `infra/gcp-deploy.env` | Replace all placeholder Razorpay/OAuth/SMTP/Twilio/RabbitMQ/Redis values, strengthen `PAYMENT_DB_PASSWORD` (16+ random chars), remove silent `placeholder_*` fallbacks, and use **Secret Manager**. |
| 13 | **Localhost/port bugs in `trip-service` & `agent-api`** | `trip-service/application.properties`, `PaymentRefundClient.java`, `agent-api/application.properties` | Set `PAYMENT_SERVICE_URL` and `NOTIFICATION_SERVICE_URL` explicitly on `trip-service` (default `PAYMENT_SERVICE_URL` mistakenly points to `8083`, which is `booking-service`). Fix `agent-api` defaults if deploying it. |

> [!WARNING]
> **Business/Security caveat on `TripService.addLeg`**: Currently `POST /api/trips/{id}/legs` accepts a client-supplied `pricePaise` and signs a quote token for it. Do **not** launch live paid bookings until prices are sourced server-side from an inventory/supplier adapter or curated catalog.

---

## 2. Prerequisites & Environment Variables

### Tools required locally (or in Cloud Shell)
- `gcloud` CLI (authenticated: `gcloud auth login`)
- Docker Desktop (or Cloud Build)
- Java **25** JDK (after resolving P0 #1) — Note: Windows `mvnw.cmd` works from `microservices/` root for modules without their own wrapper (`waitlist-service`, `agent-api`, `subscription-service`, `invoice-service`)
- Node.js 20+ & `npm`
- `firebase-tools` (`npm i -g firebase-tools` && `firebase login`)
- `terraform` >= 1.5 (optional, if using `infra/terraform/`)

### Set shell variables

```bash
export PROJECT_ID="travel2go-495007"
export REGION="asia-south2"
export AR_REPO="cloud-run-source-deploy"
export MEDIA_BUCKET="travel2go-media-${PROJECT_ID}"
export EMAIL_BUCKET="travel2go-email-${PROJECT_ID}"
export SQL_INSTANCE="t2g-payments"
export INSTANCE_CONN="${PROJECT_ID}:${REGION}:${SQL_INSTANCE}"
export CUSTOM_DOMAIN="travel2go.in"

gcloud config set project "${PROJECT_ID}"
gcloud config set run/region "${REGION}"
```

*(PowerShell users: use `$env:PROJECT_ID = "travel2go-495007"` etc. and replace `\` line continuations with backticks `` ` ``.)*

---

## 3. Enable APIs & Create Core GCP Resources

### 3.1 Enable required APIs

```bash
gcloud services enable \
  run.googleapis.com \
  sqladmin.googleapis.com \
  firestore.googleapis.com \
  storage.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  cloudresourcemanager.googleapis.com \
  iam.googleapis.com \
  cloudbuild.googleapis.com \
  firebase.googleapis.com \
  firebasehosting.googleapis.com \
  logging.googleapis.com \
  monitoring.googleapis.com
```

### 3.2 Create Artifact Registry Docker repository

```bash
gcloud artifacts repositories create "${AR_REPO}" \
  --repository-format=docker \
  --location="${REGION}" \
  --description="Travel2Go microservices container images"
```

### 3.3 Create Firestore **named** database (`travel2go-db`)

```bash
gcloud firestore databases create \
  --database=travel2go-db \
  --location="${REGION}" \
  --type=firestore-native
```

*(Verify `asia-south2` availability for Firestore Native; if unavailable in your billing tier/region, choose `asia-south1` and update nothing in code since `spring.cloud.gcp.firestore.database-id=travel2go-db` is location-independent.)*

### 3.4 Create Cloud Storage buckets

```bash
gcloud storage buckets create "gs://${MEDIA_BUCKET}" \
  --location="${REGION}" \
  --uniform-bucket-level-access

gcloud storage buckets create "gs://${EMAIL_BUCKET}" \
  --location="${REGION}" \
  --uniform-bucket-level-access
```

---

## 4. Provision Cloud SQL PostgreSQL 15

Create **one** Cloud SQL instance and **three separate databases/users** (so Flyway `flyway_schema_history` tables never collide between `payment-service`, `invoice-service`, and `subscription-service`).

```bash
# 1. Create instance (~4-7 minutes)
gcloud sql instances create "${SQL_INSTANCE}" \
  --database-version=POSTGRES_15 \
  --tier=db-f1-micro \
  --region="${REGION}" \
  --storage-type=SSD \
  --storage-size=10GB \
  --backup \
  --backup-start-time=21:00 \
  --deletion-protection

# 2. Create databases
gcloud sql databases create t2g_payments --instance="${SQL_INSTANCE}"
# Optional F5-F7 services:
gcloud sql databases create t2g_invoices --instance="${SQL_INSTANCE}"
gcloud sql databases create t2g_subscriptions --instance="${SQL_INSTANCE}"

# 3. Generate strong passwords and create users
export PAYMENT_DB_PASS="$(openssl rand -base64 24)"
export INVOICE_DB_PASS="$(openssl rand -base64 24)"
export SUB_DB_PASS="$(openssl rand -base64 24)"

gcloud sql users create t2g_payment_app --instance="${SQL_INSTANCE}" --password="${PAYMENT_DB_PASS}"
gcloud sql users create t2g_invoice_app --instance="${SQL_INSTANCE}" --password="${INVOICE_DB_PASS}"
gcloud sql users create t2g_sub_app --instance="${SQL_INSTANCE}" --password="${SUB_DB_PASS}"
```

> [!TIP]
> `db-f1-micro` is fine for staging/MVP (~USD \$9–12/mo). Before production traffic, upgrade to `db-custom-1-3840` (or `db-g1-small` minimum) with HA (`--availability-type=REGIONAL`) and point-in-time recovery (`--enable-point-in-time-recovery`).

JDBC URL format for Cloud Run socket factory (no VPC connector required):
```text
jdbc:postgresql:///t2g_payments?cloudSqlInstance=travel2go-495007:asia-south2:t2g-payments&socketFactory=com.google.cloud.sql.postgres.SocketFactory
```

---

## 5. External Managed Dependencies

> [!CAUTION]
> **Do not deploy `microservices/rabbitmq/Dockerfile` or `microservices/redis/Dockerfile` to Cloud Run.** Cloud Run only supports HTTP/gRPC/WebSocket on `PORT`, not raw AMQP (`5672`) or Redis RESP (`6379`) TCP traffic.

| Dependency | Recommended Managed Option | Env Vars Needed |
|---|---|---|
| **RabbitMQ** | [CloudAMQP](https://www.cloudamqp.com/) (free/shared tier works for staging) or a small GCE VM with TLS | `SPRING_RABBITMQ_HOST`, `PORT` (`5671` for TLS / `5672`), `USERNAME`, `PASSWORD`, `VIRTUAL_HOST`, `SSL_ENABLED` (`true`) |
| **Redis** *(only if deploying `reactive-booking-function`)* | [Upstash Redis](https://upstash.com/) (TLS serverless) or GCP Memorystore (requires Direct VPC Egress / VPC Connector) | `SPRING_REDIS_HOST`, `PORT`, `PASSWORD`, `SSL_ENABLED` (`true`) |
| **Razorpay** | Dashboard → API Keys (Live/Test) + Webhook pointing to `https://<domain>/api/payments/webhook` | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| **Google OAuth 2.0** | Cloud Console → Credentials → OAuth 2.0 Client ID. Add authorized redirect URI: `https://<domain>/login/oauth2/code/google` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OAUTH2_REDIRECT_URI` |
| **Email (SMTP)** | SendGrid / Brevo / Gmail App Password | `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD` |
| **SMS (Twilio)** | Twilio Console (Account SID, Auth Token, Phone Number) | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` |

---

## 6. Store Secrets in Google Secret Manager

Never pass raw secrets as plain `--set-env-vars` in production. Store them in Secret Manager and bind them per service via `--set-secrets`.

```bash
create_secret() {
  local name="$1"
  local value="$2"
  printf '%s' "${value}" | gcloud secrets create "${name}" --data-file=- --replication-policy="automatic" 2>/dev/null \
    || printf '%s' "${value}" | gcloud secrets versions add "${name}" --data-file=-
}

# Core crypto (MUST be identical across services sharing them; >= 32 bytes)
create_secret "t2g-jwt-secret" "$(openssl rand -hex 32)"
create_secret "t2g-quote-token-secret" "$(openssl rand -hex 32)"

# Cloud SQL passwords
create_secret "t2g-payment-db-password" "${PAYMENT_DB_PASS}"
create_secret "t2g-invoice-db-password" "${INVOICE_DB_PASS}"
create_secret "t2g-sub-db-password" "${SUB_DB_PASS}"

# Third-party credentials (replace placeholders!)
create_secret "t2g-razorpay-key-id" "rzp_live_REPLACE"
create_secret "t2g-razorpay-key-secret" "REPLACE_REAL_SECRET"
create_secret "t2g-razorpay-webhook-secret" "$(openssl rand -hex 32)"
create_secret "t2g-google-client-secret" "GOCSPX-REPLACE"
create_secret "t2g-mail-password" "REPLACE"
create_secret "t2g-twilio-auth-token" "REPLACE"
create_secret "t2g-rabbitmq-password" "REPLACE"

# Optional F1 / agent-api secrets
create_secret "t2g-waitlist-ip-hash-secret" "$(openssl rand -hex 32)"
create_secret "t2g-agent-key0" "$(openssl rand -hex 24)"
create_secret "t2g-agent-key1" "$(openssl rand -hex 24)"
```

---

## 7. Service Accounts & Least-Privilege IAM

You can either use `infra/terraform/` (after updating it to add `secretmanager.secretAccessor`, `t2g-invoice`, `t2g-subscription`, `t2g-waitlist`, `t2g-agent`, and the extra Cloud SQL databases) **or** run the commands below.

```bash
# Core 9 SAs + 4 F1-F7 SAs
SAS=(
  t2g-gateway t2g-identity t2g-package t2g-booking t2g-media
  t2g-notification t2g-trip t2g-payment t2g-reactive
  t2g-waitlist t2g-agent t2g-subscription t2g-invoice
)

for sa in "${SAS[@]}"; do
  gcloud iam service-accounts create "${sa}" --display-name="Travel2Go ${sa}" 2>/dev/null || true
  SA_EMAIL="${sa}@${PROJECT_ID}.iam.gserviceaccount.com"
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" --member="serviceAccount:${SA_EMAIL}" --role="roles/logging.logWriter" --condition=None --quiet
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" --member="serviceAccount:${SA_EMAIL}" --role="roles/monitoring.metricWriter" --condition=None --quiet
done

# Firestore access (exclude gateway, agent, SQL-only services)
for sa in t2g-identity t2g-package t2g-booking t2g-media t2g-notification t2g-trip t2g-waitlist t2g-reactive; do
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${sa}@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role="roles/datastore.user" --condition=None --quiet
done

# Cloud SQL access
for sa in t2g-payment t2g-invoice t2g-subscription; do
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${sa}@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role="roles/cloudsql.client" --condition=None --quiet
done

# Storage bucket IAM
for sa in t2g-identity t2g-package t2g-booking t2g-notification; do
  gcloud storage buckets add-iam-policy-binding "gs://${MEDIA_BUCKET}" \
    --member="serviceAccount:${sa}@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role="roles/storage.objectViewer" --quiet
done
gcloud storage buckets add-iam-policy-binding "gs://${MEDIA_BUCKET}" \
  --member="serviceAccount:t2g-media@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role="roles/storage.objectAdmin" --quiet
gcloud storage buckets add-iam-policy-binding "gs://${EMAIL_BUCKET}" \
  --member="serviceAccount:t2g-notification@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role="roles/storage.objectAdmin" --quiet  # uploads .eml archives!

# Grant secretAccessor ONLY on secrets each SA actually reads
grant_secret() {
  local secret="$1" sa="$2"
  gcloud secrets add-iam-policy-binding "${secret}" \
    --member="serviceAccount:${sa}@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role="roles/secretmanager.secretAccessor" --quiet
}

for sa in t2g-identity t2g-package t2g-booking t2g-media t2g-trip t2g-payment t2g-invoice t2g-subscription; do
  grant_secret t2g-jwt-secret "${sa}"
done
for sa in t2g-trip t2g-booking t2g-payment; do
  grant_secret t2g-quote-token-secret "${sa}"
done
grant_secret t2g-payment-db-password t2g-payment
grant_secret t2g-razorpay-key-id t2g-payment
grant_secret t2g-razorpay-key-secret t2g-payment
grant_secret t2g-razorpay-webhook-secret t2g-payment
grant_secret t2g-google-client-secret t2g-identity
grant_secret t2g-mail-password t2g-notification
grant_secret t2g-twilio-auth-token t2g-notification
for sa in t2g-booking t2g-trip t2g-payment t2g-reactive; do
  grant_secret t2g-rabbitmq-password "${sa}"
done
grant_secret t2g-invoice-db-password t2g-invoice
grant_secret t2g-sub-db-password t2g-subscription
grant_secret t2g-waitlist-ip-hash-secret t2g-waitlist
grant_secret t2g-agent-key0 t2g-agent
grant_secret t2g-agent-key1 t2g-agent
```

*(Note: `notification-service` uploads `.eml` archives in `EmailService.java`, so it needs `roles/storage.objectAdmin` or `roles/storage.objectCreator` on `EMAIL_BUCKET`, not just `objectViewer`!)*

For GitHub Actions CI deployer SA, also grant `roles/iam.serviceAccountUser` on every runtime SA above so it can deploy `--service-account=...`.

---

## 8. Build & Push Docker Images

After fixing the Java version mismatch (P0 #1), build from the **`microservices/` root** using the reactor Maven wrapper (this handles `common-models`, `platform-security`, and all 4 newer services that don't carry their own `mvnw`):

```bash
cd microservices
./mvnw clean package -DskipTests -T 1C

gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet

SERVICES=(
  identity-service package-service booking-service media-service
  notification-service trip-service payment-service api-gateway
  reactive-booking-function waitlist-service agent-api
  subscription-service invoice-service
)

TAG="$(git rev-parse --short HEAD)"
for svc in "${SERVICES[@]}"; do
  IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/${svc}:${TAG}"
  docker build -t "${IMAGE}" "./${svc}"
  docker push "${IMAGE}"
done
```

---

## 9. Deploy Microservices to Cloud Run

Set your non-secret integration vars first:
```bash
export RMQ_HOST="your-host.cloudamqp.com"
export RMQ_PORT="5671"
export RMQ_USER="your-user"
export RMQ_VHOST="your-vhost"
export GOOGLE_CLIENT_ID="YOUR_CLIENT_ID.apps.googleusercontent.com"
export MAIL_HOST="smtp.sendgrid.net"
export MAIL_PORT="587"
export MAIL_USER="apikey"
export TWILIO_SID="ACxxxxxxxxxxxxxxxx"
export TWILIO_PHONE="+1xxxxxxxxxx"
export PROBE="--startup-probe=httpGet.path=/actuator/health/readiness,httpGet.port=8080,initialDelaySeconds=15,periodSeconds=5,failureThreshold=12,timeoutSeconds=3"
export IMG_BASE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}"
```

### 9.1 Deploy Core Supporting Services

```bash
# notification-service (INTERNAL ONLY — prevents email/SMS abuse!)
gcloud run deploy notification-service \
  --image="${IMG_BASE}/notification-service:${TAG}" \
  --service-account="t2g-notification@${PROJECT_ID}.iam.gserviceaccount.com" \
  --no-allow-unauthenticated --port=8080 --cpu-boost --min-instances=0 --max-instances=3 \
  --set-env-vars="PROJECT_ID=${PROJECT_ID},GCP_BUCKET_NAME=${MEDIA_BUCKET},GCP_EMAIL_BUCKET_NAME=${EMAIL_BUCKET},MAIL_HOST=${MAIL_HOST},MAIL_PORT=${MAIL_PORT},MAIL_USERNAME=${MAIL_USER},TWILIO_ACCOUNT_SID=${TWILIO_SID},TWILIO_PHONE_NUMBER=${TWILIO_PHONE}" \
  --set-secrets="MAIL_PASSWORD=t2g-mail-password:latest,TWILIO_AUTH_TOKEN=t2g-twilio-auth-token:latest"

# package-service
gcloud run deploy package-service \
  --image="${IMG_BASE}/package-service:${TAG}" \
  --service-account="t2g-package@${PROJECT_ID}.iam.gserviceaccount.com" \
  --allow-unauthenticated --port=8080 --cpu-boost --min-instances=0 --max-instances=3 \
  --set-env-vars="PROJECT_ID=${PROJECT_ID},GCP_BUCKET_NAME=${MEDIA_BUCKET}" \
  --set-secrets="JWT_SECRET=t2g-jwt-secret:latest"

# media-service
gcloud run deploy media-service \
  --image="${IMG_BASE}/media-service:${TAG}" \
  --service-account="t2g-media@${PROJECT_ID}.iam.gserviceaccount.com" \
  --allow-unauthenticated --port=8080 --cpu-boost --min-instances=0 --max-instances=3 \
  --set-env-vars="PROJECT_ID=${PROJECT_ID},GCP_BUCKET_NAME=${MEDIA_BUCKET}" \
  --set-secrets="JWT_SECRET=t2g-jwt-secret:latest"

NOTIF_URL="$(gcloud run services describe notification-service --format='value(status.url)')"
PACKAGE_URL="$(gcloud run services describe package-service --format='value(status.url)')"
MEDIA_URL="$(gcloud run services describe media-service --format='value(status.url)')"

# identity-service
gcloud run deploy identity-service \
  --image="${IMG_BASE}/identity-service:${TAG}" \
  --service-account="t2g-identity@${PROJECT_ID}.iam.gserviceaccount.com" \
  --allow-unauthenticated --port=8080 --cpu-boost --min-instances=0 --max-instances=3 \
  ${PROBE} \
  --set-env-vars="PROJECT_ID=${PROJECT_ID},GCP_BUCKET_NAME=${MEDIA_BUCKET},GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID},OAUTH2_REDIRECT_URI=https://${CUSTOM_DOMAIN}/oauth2/redirect,NOTIFICATION_SERVICE_URL=${NOTIF_URL}" \
  --set-secrets="JWT_SECRET=t2g-jwt-secret:latest,GOOGLE_CLIENT_SECRET=t2g-google-client-secret:latest"

IDENTITY_URL="$(gcloud run services describe identity-service --format='value(status.url)')"
```

### 9.2 Deploy Internal Money & Booking Services

```bash
# payment-service (min-instances=1 for OutboxRelay + RefundSlaMonitor @Scheduled!)
gcloud run deploy payment-service \
  --image="${IMG_BASE}/payment-service:${TAG}" \
  --service-account="t2g-payment@${PROJECT_ID}.iam.gserviceaccount.com" \
  --no-allow-unauthenticated --port=8080 --cpu-boost --no-cpu-throttling \
  --min-instances=1 --max-instances=3 --timeout=300 \
  --add-cloudsql-instances="${INSTANCE_CONN}" \
  --set-env-vars="DB_URL=jdbc:postgresql:///t2g_payments?cloudSqlInstance=${INSTANCE_CONN}&socketFactory=com.google.cloud.sql.postgres.SocketFactory,DB_USERNAME=t2g_payment_app,SPRING_RABBITMQ_HOST=${RMQ_HOST},SPRING_RABBITMQ_PORT=${RMQ_PORT},SPRING_RABBITMQ_USERNAME=${RMQ_USER},SPRING_RABBITMQ_VIRTUAL_HOST=${RMQ_VHOST},SPRING_RABBITMQ_SSL_ENABLED=true" \
  --set-secrets="JWT_SECRET=t2g-jwt-secret:latest,QUOTE_TOKEN_SECRET=t2g-quote-token-secret:latest,DB_PASSWORD=t2g-payment-db-password:latest,RAZORPAY_KEY_ID=t2g-razorpay-key-id:latest,RAZORPAY_KEY_SECRET=t2g-razorpay-key-secret:latest,RAZORPAY_WEBHOOK_SECRET=t2g-razorpay-webhook-secret:latest,SPRING_RABBITMQ_PASSWORD=t2g-rabbitmq-password:latest"

PAYMENT_URL="$(gcloud run services describe payment-service --format='value(status.url)')"

# booking-service
gcloud run deploy booking-service \
  --image="${IMG_BASE}/booking-service:${TAG}" \
  --service-account="t2g-booking@${PROJECT_ID}.iam.gserviceaccount.com" \
  --no-allow-unauthenticated --port=8080 --cpu-boost --min-instances=0 --max-instances=3 --timeout=300 \
  ${PROBE} \
  --set-env-vars="PROJECT_ID=${PROJECT_ID},IDENTITY_SERVICE_URL=${IDENTITY_URL},PACKAGE_SERVICE_URL=${PACKAGE_URL},NOTIFICATION_SERVICE_URL=${NOTIF_URL},SPRING_RABBITMQ_HOST=${RMQ_HOST},SPRING_RABBITMQ_PORT=${RMQ_PORT},SPRING_RABBITMQ_USERNAME=${RMQ_USER},SPRING_RABBITMQ_VIRTUAL_HOST=${RMQ_VHOST},SPRING_RABBITMQ_SSL_ENABLED=true" \
  --set-secrets="JWT_SECRET=t2g-jwt-secret:latest,QUOTE_TOKEN_SECRET=t2g-quote-token-secret:latest,SPRING_RABBITMQ_PASSWORD=t2g-rabbitmq-password:latest"

BOOKING_URL="$(gcloud run services describe booking-service --format='value(status.url)')"

# trip-service
gcloud run deploy trip-service \
  --image="${IMG_BASE}/trip-service:${TAG}" \
  --service-account="t2g-trip@${PROJECT_ID}.iam.gserviceaccount.com" \
  --no-allow-unauthenticated --port=8080 --cpu-boost --min-instances=0 --max-instances=3 --timeout=300 \
  ${PROBE} \
  --set-env-vars="PROJECT_ID=${PROJECT_ID},BOOKING_SERVICE_URL=${BOOKING_URL},NOTIFICATION_SERVICE_URL=${NOTIF_URL},PAYMENT_SERVICE_URL=${PAYMENT_URL},SPRING_RABBITMQ_HOST=${RMQ_HOST},SPRING_RABBITMQ_PORT=${RMQ_PORT},SPRING_RABBITMQ_USERNAME=${RMQ_USER},SPRING_RABBITMQ_VIRTUAL_HOST=${RMQ_VHOST},SPRING_RABBITMQ_SSL_ENABLED=true" \
  --set-secrets="JWT_SECRET=t2g-jwt-secret:latest,QUOTE_TOKEN_SECRET=t2g-quote-token-secret:latest,SPRING_RABBITMQ_PASSWORD=t2g-rabbitmq-password:latest"

TRIP_URL="$(gcloud run services describe trip-service --format='value(status.url)')"
```

### 9.3 Deploy `api-gateway` (Public Entry Point)

```bash
gcloud run deploy api-gateway \
  --image="${IMG_BASE}/api-gateway:${TAG}" \
  --service-account="t2g-gateway@${PROJECT_ID}.iam.gserviceaccount.com" \
  --allow-unauthenticated --port=8080 --cpu-boost --min-instances=1 --max-instances=3 --timeout=60 \
  ${PROBE} \
  --set-env-vars="IDENTITY_SERVICE_URL=${IDENTITY_URL},PACKAGE_SERVICE_URL=${PACKAGE_URL},BOOKING_SERVICE_URL=${BOOKING_URL},MEDIA_SERVICE_URL=${MEDIA_URL},TRIP_SERVICE_URL=${TRIP_URL},PAYMENT_SERVICE_URL=${PAYMENT_URL}"

GATEWAY_URL="$(gcloud run services describe api-gateway --format='value(status.url)')"
echo "API Gateway URL: ${GATEWAY_URL}"
```

*(Note: Once `waitlist-service`, `agent-api`, `subscription-service`, and `invoice-service` are wired into `api-gateway` routes and frontend, deploy them similarly with their Cloud SQL DBs `t2g_invoices` / `t2g_subscriptions` and secrets `t2g-waitlist-ip-hash-secret`, `t2g-agent-key0/1`, plus `INVOICE_SELLER_GSTIN` / `INVOICE_SELLER_STATE_CODE`.)*

### 9.4 Bind Least-Privilege `roles/run.invoker` IAM

```bash
bind_invoker() {
  local target="$1" caller_sa="$2"
  gcloud run services add-iam-policy-binding "${target}" \
    --member="serviceAccount:${caller_sa}@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role="roles/run.invoker" --quiet
}

bind_invoker trip-service t2g-gateway
bind_invoker booking-service t2g-gateway
bind_invoker booking-service t2g-trip
bind_invoker payment-service t2g-gateway
bind_invoker payment-service t2g-trip
bind_invoker notification-service t2g-identity
bind_invoker notification-service t2g-booking
bind_invoker notification-service t2g-trip
```

---

## 10. Build & Deploy Frontend to Firebase Hosting

`frontend/firebase.json` already rewrites `/api/**`, `/oauth2/authorization/**`, and `/login/oauth2/**` to `api-gateway` in `asia-south2` (same-origin architecture — avoids CORS and third-party cookie issues).

```bash
cd frontend
npm ci
# Leave VITE_API_URL empty so production uses same-origin "/api" via Firebase rewrites,
# OR set it to "${GATEWAY_URL}" if you prefer direct Cloud Run calls.
VITE_RAZORPAY_KEY_ID="rzp_live_REPLACE" npm run build

firebase use "${PROJECT_ID}"
firebase deploy --only hosting
```

---

## 11. Post-Deployment Verification

```bash
# 1. Gateway health (expect 200)
curl -i "${GATEWAY_URL}/actuator/health/readiness"

# 2. Same-origin rewrite via Firebase Hosting (expect 200)
curl -i "https://${CUSTOM_DOMAIN}/api/packages"

# 3. Zero-trust check on internal services (expect 401 or 403)
curl -i "${BOOKING_URL}/api/bookings/my"
curl -i "${PAYMENT_URL}/api/payments/reconciliation"
curl -i "${NOTIFICATION_URL}/api/notifications/email/otp?email=x@y.com&code=1234"

# 4. Razorpay webhook path reachable through gateway (expect 400/401 invalid signature, NOT 404/403 from Cloud Run IAM)
curl -i -X POST "https://${CUSTOM_DOMAIN}/api/payments/webhook" -H "Content-Type: application/json" -d '{}'
```

Also verify in GCP Console:
- **Cloud Logging**: No startup errors, Flyway applied `V1`–`V3` cleanly on `t2g_payments`, RabbitMQ connected without vhost errors.
- **Razorpay Dashboard**: Webhook URL set to `https://travel2go.in/api/payments/webhook` subscribed to `payment.captured` and `payment.failed`.
- **Google OAuth Consent Screen**: Authorized origin `https://travel2go.in`, redirect URI `https://travel2go.in/login/oauth2/code/google`.
- **Firebase Hosting**: Connect custom domain `travel2go.in` and verify TLS certificate is active.

---

## 12. Issues That Can Be Fixed After Initial Launch

These are real issues from the audit that are **not** hard deploy blockers for an initial staging/MVP deploy, and can be knocked out in follow-up PRs:

- **CI/CD modernization**: Add the 4 missing services (`waitlist-service`, `agent-api`, `subscription-service`, `invoice-service`) to `backend-ci.yml`, `backend-deploy.yml`, and `infra/terraform/`; upgrade pinned actions (`checkout@v4`, `setup-java@v4`, `auth@v2`, `deploy-cloudrun@v2`); switch from JSON key `GCP_CREDENTIALS` to **Workload Identity Federation**.
- **Production logging & Actuator hardening**: Change `TRACE`/`DEBUG` logging on `api-gateway` and services to `INFO`; change `management.endpoint.health.show-details=always` to `when-authorized`; remove `prometheus` from public exposure (or restrict it).
- **Docker image hardening**: Switch from `eclipse-temurin:*-jdk-jammy` to JRE slim/distroless images with a non-root `USER`, and replace `EXPOSE ${PORT}` with `EXPOSE 8080`.
- **Duplicate `application.properties` keys**: Clean up duplicated `management.endpoints.web.exposure.include` and `show-details` lines in `trip-service`, `booking-service`, and `identity-service`, and strip unused OAuth/Mail/Twilio/GCS boilerplate from services that don't use them.
- **Code hygiene**: Replace `System.out.println` and `e.printStackTrace()` with SLF4J; stop returning raw `e.getMessage()` in `BookingController` 500 responses; remove `Booking-Service`'s automatic CloudAMQP vhost override or make it opt-in.
- **Service-to-service app auth (`PRD-OPEN`)**: Implement dedicated service credentials for `trip-service` → `payment-service` refund, `agent-api` → `booking-service` / `trip-service`, and `invoice-service` org claim verification.
- **Frontend polish**: Fix ESLint errors (unused imports, React hook ordering), add route-level code splitting (`React.lazy` — bundle is currently ~1 MB), add role check in `ProtectedRoute` for `/admin`, and wire UI routes for F1/F5/F6/F7 features.
- **Repository cleanup**: Remove tracked junk from git (`scratch/`, `.DS_Store`, `Test*.class`, `test.pdf`, `firestore-debug.log`, and the compiled `NumberToWordsConverter.class` inside `src/main/java`), expand `.gitignore`, and update `docker-compose-microservices.yml` (add Postgres, missing services, and `frontend/Dockerfile`).
- **Observability & cost**: Set GCP billing budget alerts, uptime checks on `/actuator/health/readiness`, and consider HA Cloud SQL + Cloud Armor WAF before scaling traffic.
