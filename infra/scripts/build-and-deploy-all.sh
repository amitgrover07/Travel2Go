#!/usr/bin/env bash
# ==============================================================================
# Travel2Go - Full Stack Build & Deploy Automation Script (Bash)
# Builds shared Maven modules, microservices, container images, deploys to Cloud Run,
# binds invoker IAM, and deploys frontend to Firebase Hosting.
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

PROJECT_ID="${PROJECT_ID:-travel2go-495007}"
REGION="${REGION:-asia-south2}"
ENV_FILE="${1:-${SCRIPT_DIR}/../gcp-deploy.env}"

# 1. Load Environment Variables
if [ -f "${ENV_FILE}" ]; then
  echo "Loading configuration from ${ENV_FILE}..."
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
else
  echo "ERROR: ${ENV_FILE} not found. Copy infra/gcp-deploy-env.example.env to infra/gcp-deploy.env and fill in real values." >&2
  exit 1
fi

require_non_placeholder() {
  local name=$1
  local val="${!name:-}"
  if [ -z "$val" ] || [[ "$val" =~ (ChangeMe|YOUR_|placeholder|xxxxxxxx|your-) ]]; then
    echo "ERROR: Required env var ${name} is missing or still a placeholder in ${ENV_FILE}." >&2
    exit 1
  fi
}

require_non_placeholder "JWT_SECRET"
require_non_placeholder "QUOTE_TOKEN_SECRET"
require_non_placeholder "PAYMENT_DB_PASSWORD"
require_non_placeholder "RAZORPAY_KEY_ID"
require_non_placeholder "RAZORPAY_KEY_SECRET"
require_non_placeholder "RAZORPAY_WEBHOOK_SECRET"

GCS_MEDIA_BUCKET="${GCS_MEDIA_BUCKET:-travel2go-media}"
GCS_EMAIL_BUCKET="${GCS_EMAIL_BUCKET:-travel2go-email-templates}"
DB_INSTANCE_NAME="${DB_INSTANCE_NAME:-t2g-payments}"
DB_NAME="${DB_NAME:-t2g_payments}"
DB_USERNAME="${DB_USERNAME:-t2g_payment_app}"
DB_INSTANCE_CONNECTION_NAME="${DB_INSTANCE_CONNECTION_NAME:-${PROJECT_ID}:${REGION}:${DB_INSTANCE_NAME}}"
OAUTH2_REDIRECT_URI="${OAUTH2_REDIRECT_URI:-https://travel2go.in/oauth2/redirect}"

GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-}"
GOOGLE_CLIENT_SECRET="${GOOGLE_CLIENT_SECRET:-}"
MAIL_HOST="${MAIL_HOST:-smtp.gmail.com}"
MAIL_PORT="${MAIL_PORT:-587}"
MAIL_USERNAME="${MAIL_USERNAME:-}"
MAIL_PASSWORD="${MAIL_PASSWORD:-}"
TWILIO_ACCOUNT_SID="${TWILIO_ACCOUNT_SID:-}"
TWILIO_AUTH_TOKEN="${TWILIO_AUTH_TOKEN:-}"
TWILIO_PHONE_NUMBER="${TWILIO_PHONE_NUMBER:-}"

SPRING_RABBITMQ_HOST="${SPRING_RABBITMQ_HOST:-localhost}"
SPRING_RABBITMQ_PORT="${SPRING_RABBITMQ_PORT:-5672}"
SPRING_RABBITMQ_USERNAME="${SPRING_RABBITMQ_USERNAME:-guest}"
SPRING_RABBITMQ_PASSWORD="${SPRING_RABBITMQ_PASSWORD:-guest}"
SPRING_RABBITMQ_SSL_ENABLED="${SPRING_RABBITMQ_SSL_ENABLED:-false}"
SPRING_RABBITMQ_VIRTUAL_HOST="${SPRING_RABBITMQ_VIRTUAL_HOST:-/}"

SPRING_REDIS_HOST="${SPRING_REDIS_HOST:-localhost}"
SPRING_REDIS_PORT="${SPRING_REDIS_PORT:-6379}"
SPRING_REDIS_PASSWORD="${SPRING_REDIS_PASSWORD:-}"
SPRING_REDIS_SSL_ENABLED="${SPRING_REDIS_SSL_ENABLED:-false}"

echo "=========================================================="
echo " Building Travel2Go Shared Maven Libraries & Services"
echo "=========================================================="

SERVICES=(
  "identity-service"
  "package-service"
  "booking-service"
  "media-service"
  "notification-service"
  "trip-service"
  "payment-service"
  "reactive-booking-function"
  "api-gateway"
)

cd "${WORKSPACE_ROOT}/microservices"
./mvnw -pl common-models,platform-security clean install -DskipTests
./mvnw -pl "$(IFS=,; echo "${SERVICES[*]}")" clean package -DskipTests

gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet

for svc in "${SERVICES[@]}"; do
  echo ">>> Building & pushing ${svc}..."
  IMAGE_TAG="${REGION}-docker.pkg.dev/${PROJECT_ID}/cloud-run-source-deploy/${svc}:latest"
  docker build -t "${IMAGE_TAG}" "${WORKSPACE_ROOT}/microservices/${svc}"
  docker push "${IMAGE_TAG}"
done

echo "=========================================================="
echo " Deploying Services to Google Cloud Run"
echo "=========================================================="

READINESS_PROBE="--startup-probe=httpGet.path=/actuator/health/readiness,httpGet.port=8080,initialDelaySeconds=10,periodSeconds=5,failureThreshold=12,timeoutSeconds=3"

deploy_cloud_run() {
  local name=$1
  local sa=$2
  local allow_unauth=$3
  local extra_flags=$4
  local env_vars=$5

  local image="${REGION}-docker.pkg.dev/${PROJECT_ID}/cloud-run-source-deploy/${name}:latest"
  local sa_email="${sa}@${PROJECT_ID}.iam.gserviceaccount.com"
  local auth_flag="--no-allow-unauthenticated"
  if [ "${allow_unauth}" = "true" ]; then
    auth_flag="--allow-unauthenticated"
  fi

  echo "Deploying ${name} (SA: ${sa_email})..."
  if [ -n "${env_vars}" ]; then
    # shellcheck disable=SC2086
    gcloud run deploy "${name}" \
      --image="${image}" \
      --region="${REGION}" \
      --platform=managed \
      --service-account="${sa_email}" \
      ${auth_flag} \
      --port=8080 \
      ${extra_flags} \
      --set-env-vars="${env_vars}"
  else
    # shellcheck disable=SC2086
    gcloud run deploy "${name}" \
      --image="${image}" \
      --region="${REGION}" \
      --platform=managed \
      --service-account="${sa_email}" \
      ${auth_flag} \
      --port=8080 \
      ${extra_flags}
  fi
}

RMQ_VARS="SPRING_RABBITMQ_HOST=${SPRING_RABBITMQ_HOST},SPRING_RABBITMQ_PORT=${SPRING_RABBITMQ_PORT},SPRING_RABBITMQ_USERNAME=${SPRING_RABBITMQ_USERNAME},SPRING_RABBITMQ_PASSWORD=${SPRING_RABBITMQ_PASSWORD},SPRING_RABBITMQ_SSL_ENABLED=${SPRING_RABBITMQ_SSL_ENABLED},SPRING_RABBITMQ_VIRTUAL_HOST=${SPRING_RABBITMQ_VIRTUAL_HOST}"

# Deploy Supporting & Internal Services
deploy_cloud_run "notification-service" "t2g-notification" "false" \
  "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost" \
  "PROJECT_ID=${PROJECT_ID},GCP_BUCKET_NAME=${GCS_MEDIA_BUCKET},GCP_EMAIL_BUCKET_NAME=${GCS_EMAIL_BUCKET},MAIL_HOST=${MAIL_HOST},MAIL_PORT=${MAIL_PORT},MAIL_USERNAME=${MAIL_USERNAME},MAIL_PASSWORD=${MAIL_PASSWORD},TWILIO_ACCOUNT_SID=${TWILIO_ACCOUNT_SID},TWILIO_AUTH_TOKEN=${TWILIO_AUTH_TOKEN},TWILIO_PHONE_NUMBER=${TWILIO_PHONE_NUMBER},OAUTH2_REDIRECT_URI=${OAUTH2_REDIRECT_URI}"

deploy_cloud_run "payment-service" "t2g-payment" "false" \
  "--min-instances=1 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost --no-cpu-throttling --add-cloudsql-instances=${DB_INSTANCE_CONNECTION_NAME} ${READINESS_PROBE}" \
  "JWT_SECRET=${JWT_SECRET},QUOTE_TOKEN_SECRET=${QUOTE_TOKEN_SECRET},DB_URL=jdbc:postgresql:///${DB_NAME}?cloudSqlInstance=${DB_INSTANCE_CONNECTION_NAME}&socketFactory=com.google.cloud.sql.postgres.SocketFactory,DB_USERNAME=${DB_USERNAME},DB_PASSWORD=${PAYMENT_DB_PASSWORD},RAZORPAY_KEY_ID=${RAZORPAY_KEY_ID},RAZORPAY_KEY_SECRET=${RAZORPAY_KEY_SECRET},RAZORPAY_WEBHOOK_SECRET=${RAZORPAY_WEBHOOK_SECRET},${RMQ_VARS}"

deploy_cloud_run "trip-service" "t2g-trip" "false" \
  "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost ${READINESS_PROBE}" \
  "PROJECT_ID=${PROJECT_ID},JWT_SECRET=${JWT_SECRET},QUOTE_TOKEN_SECRET=${QUOTE_TOKEN_SECRET},${RMQ_VARS}"

deploy_cloud_run "booking-service" "t2g-booking" "false" \
  "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost ${READINESS_PROBE}" \
  "PROJECT_ID=${PROJECT_ID},GCP_BUCKET_NAME=${GCS_MEDIA_BUCKET},JWT_SECRET=${JWT_SECRET},QUOTE_TOKEN_SECRET=${QUOTE_TOKEN_SECRET},OAUTH2_REDIRECT_URI=${OAUTH2_REDIRECT_URI},MAIL_HOST=${MAIL_HOST},MAIL_PORT=${MAIL_PORT},MAIL_USERNAME=${MAIL_USERNAME},MAIL_PASSWORD=${MAIL_PASSWORD},TWILIO_ACCOUNT_SID=${TWILIO_ACCOUNT_SID},TWILIO_AUTH_TOKEN=${TWILIO_AUTH_TOKEN},TWILIO_PHONE_NUMBER=${TWILIO_PHONE_NUMBER},${RMQ_VARS}"

deploy_cloud_run "identity-service" "t2g-identity" "true" \
  "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost ${READINESS_PROBE}" \
  "PROJECT_ID=${PROJECT_ID},GCP_BUCKET_NAME=${GCS_MEDIA_BUCKET},JWT_SECRET=${JWT_SECRET},GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID},GOOGLE_CLIENT_SECRET=${GOOGLE_CLIENT_SECRET},OAUTH2_REDIRECT_URI=${OAUTH2_REDIRECT_URI},TWILIO_ACCOUNT_SID=${TWILIO_ACCOUNT_SID},TWILIO_AUTH_TOKEN=${TWILIO_AUTH_TOKEN},TWILIO_PHONE_NUMBER=${TWILIO_PHONE_NUMBER}"

deploy_cloud_run "package-service" "t2g-package" "true" \
  "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost" \
  "PROJECT_ID=${PROJECT_ID},GCP_BUCKET_NAME=${GCS_MEDIA_BUCKET},JWT_SECRET=${JWT_SECRET},OAUTH2_REDIRECT_URI=${OAUTH2_REDIRECT_URI}"

deploy_cloud_run "media-service" "t2g-media" "true" \
  "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost" \
  "PROJECT_ID=${PROJECT_ID},GCP_BUCKET_NAME=${GCS_MEDIA_BUCKET},JWT_SECRET=${JWT_SECRET},OAUTH2_REDIRECT_URI=${OAUTH2_REDIRECT_URI}"

deploy_cloud_run "reactive-booking-function" "t2g-reactive" "true" \
  "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost" \
  "SPRING_REDIS_HOST=${SPRING_REDIS_HOST},SPRING_REDIS_PORT=${SPRING_REDIS_PORT},SPRING_REDIS_PASSWORD=${SPRING_REDIS_PASSWORD},SPRING_REDIS_SSL_ENABLED=${SPRING_REDIS_SSL_ENABLED},${RMQ_VARS}"

# Resolve Deployed URLs
get_service_url() {
  gcloud run services describe "$1" --region="${REGION}" --format="value(status.url)"
}

IDENTITY_URL=$(get_service_url "identity-service")
PACKAGE_URL=$(get_service_url "package-service")
BOOKING_URL=$(get_service_url "booking-service")
MEDIA_URL=$(get_service_url "media-service")
TRIP_URL=$(get_service_url "trip-service")
PAYMENT_URL=$(get_service_url "payment-service")
NOTIF_URL=$(get_service_url "notification-service")

# Wire downstream service URLs
gcloud run services update identity-service --region="${REGION}" --update-env-vars="NOTIFICATION_SERVICE_URL=${NOTIF_URL}" --quiet
gcloud run services update trip-service --region="${REGION}" --update-env-vars="BOOKING_SERVICE_URL=${BOOKING_URL},NOTIFICATION_SERVICE_URL=${NOTIF_URL},PAYMENT_SERVICE_URL=${PAYMENT_URL}" --quiet
gcloud run services update booking-service --region="${REGION}" --update-env-vars="IDENTITY_SERVICE_URL=${IDENTITY_URL},PACKAGE_SERVICE_URL=${PACKAGE_URL},NOTIFICATION_SERVICE_URL=${NOTIF_URL}" --quiet

# Deploy API Gateway
deploy_cloud_run "api-gateway" "t2g-gateway" "true" \
  "--min-instances=1 --max-instances=3 --concurrency=80 --timeout=60 --cpu-boost ${READINESS_PROBE}" \
  "IDENTITY_SERVICE_URL=${IDENTITY_URL},PACKAGE_SERVICE_URL=${PACKAGE_URL},BOOKING_SERVICE_URL=${BOOKING_URL},MEDIA_SERVICE_URL=${MEDIA_URL},TRIP_SERVICE_URL=${TRIP_URL},PAYMENT_SERVICE_URL=${PAYMENT_URL}"

GATEWAY_URL=$(get_service_url "api-gateway")

echo "=========================================================="
echo " Applying Zero-Trust Service Invoker IAM Bindings"
echo "=========================================================="

bind_invoker() {
  local target=$1
  local caller_sa=$2
  gcloud run services add-iam-policy-binding "${target}" --region="${REGION}" \
    --member="serviceAccount:${caller_sa}@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role="roles/run.invoker" --quiet
}

bind_invoker "trip-service" "t2g-gateway"
bind_invoker "booking-service" "t2g-gateway"
bind_invoker "booking-service" "t2g-trip"
bind_invoker "payment-service" "t2g-gateway"
bind_invoker "payment-service" "t2g-trip"
bind_invoker "notification-service" "t2g-identity"
bind_invoker "notification-service" "t2g-booking"
bind_invoker "notification-service" "t2g-trip"

echo "=========================================================="
echo " Building & Deploying Frontend to Firebase Hosting"
echo "=========================================================="

cd "${WORKSPACE_ROOT}/frontend"
npm ci
# Empty VITE_API_URL uses same-origin "/api" via Firebase Hosting rewrites in frontend/firebase.json
VITE_RAZORPAY_KEY_ID="${RAZORPAY_KEY_ID}" npm run build

firebase use "${PROJECT_ID}"
firebase deploy --only hosting

echo "=========================================================="
echo " Travel2Go Production Deployment Succeeded!"
echo " API Gateway URL: ${GATEWAY_URL}"
echo "=========================================================="
