# ==============================================================================
# Travel2Go - Full Stack Build & Deploy Automation Script (PowerShell)
# Builds shared Maven modules, microservices, container images, deploys to Cloud Run,
# binds invoker IAM, and deploys frontend to Firebase Hosting.
# ==============================================================================

param (
    [string]$ProjectId = "travel2go-495007",
    [string]$Region = "asia-south2",
    [string]$EnvFile = "..\gcp-deploy.env"
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$WorkspaceRoot = (Resolve-Path "$ScriptDir\..\..").Path
$EnvFilePath = Join-Path $ScriptDir $EnvFile

# 1. Load Environment Variables
if (Test-Path $EnvFilePath) {
    Write-Host "Loading configuration from $EnvFilePath..." -ForegroundColor Green
    Get-Content $EnvFilePath | Where-Object { $_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$' } | ForEach-Object {
        $key = $matches[1]
        $val = $matches[2].Trim('"').Trim("'")
        [System.Environment]::SetEnvironmentVariable($key, $val, [System.EnvironmentVariableTarget]::Process)
    }
} else {
    throw "ERROR: $EnvFilePath not found. Copy infra/gcp-deploy-env.example.env to infra/gcp-deploy.env and fill in real values."
}

function Require-NonPlaceholder([string]$Name) {
    $val = [System.Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($val) -or $val -match '(ChangeMe|YOUR_|placeholder|xxxxxxxx|your-)') {
        throw "ERROR: Required env var $Name is missing or still a placeholder in $EnvFilePath."
    }
    return $val
}

$JWT_SECRET = Require-NonPlaceholder "JWT_SECRET"
$QUOTE_TOKEN_SECRET = Require-NonPlaceholder "QUOTE_TOKEN_SECRET"
$PAYMENT_DB_PASSWORD = Require-NonPlaceholder "PAYMENT_DB_PASSWORD"
$RAZORPAY_KEY_ID = Require-NonPlaceholder "RAZORPAY_KEY_ID"
$RAZORPAY_KEY_SECRET = Require-NonPlaceholder "RAZORPAY_KEY_SECRET"
$RAZORPAY_WEBHOOK_SECRET = Require-NonPlaceholder "RAZORPAY_WEBHOOK_SECRET"

function Get-EnvOrDefault([string]$Name, [string]$Default) {
    $val = [System.Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($val)) { return $Default }
    return $val
}

$GCS_MEDIA_BUCKET = Get-EnvOrDefault "GCS_MEDIA_BUCKET" "travel2go-media"
$GCS_EMAIL_BUCKET = Get-EnvOrDefault "GCS_EMAIL_BUCKET" "travel2go-email-templates"
$DB_INSTANCE_NAME = Get-EnvOrDefault "DB_INSTANCE_NAME" "t2g-payments"
$DB_NAME = Get-EnvOrDefault "DB_NAME" "t2g_payments"
$DB_USERNAME = Get-EnvOrDefault "DB_USERNAME" "t2g_payment_app"
$DB_INSTANCE_CONNECTION_NAME = Get-EnvOrDefault "DB_INSTANCE_CONNECTION_NAME" "${ProjectId}:${Region}:${DB_INSTANCE_NAME}"
$OAUTH2_REDIRECT_URI = Get-EnvOrDefault "OAUTH2_REDIRECT_URI" "https://travel2go.in/oauth2/redirect"

$GOOGLE_CLIENT_ID = Get-EnvOrDefault "GOOGLE_CLIENT_ID" ""
$GOOGLE_CLIENT_SECRET = Get-EnvOrDefault "GOOGLE_CLIENT_SECRET" ""
$MAIL_HOST = Get-EnvOrDefault "MAIL_HOST" "smtp.gmail.com"
$MAIL_PORT = Get-EnvOrDefault "MAIL_PORT" "587"
$MAIL_USERNAME = Get-EnvOrDefault "MAIL_USERNAME" ""
$MAIL_PASSWORD = Get-EnvOrDefault "MAIL_PASSWORD" ""
$TWILIO_ACCOUNT_SID = Get-EnvOrDefault "TWILIO_ACCOUNT_SID" ""
$TWILIO_AUTH_TOKEN = Get-EnvOrDefault "TWILIO_AUTH_TOKEN" ""
$TWILIO_PHONE_NUMBER = Get-EnvOrDefault "TWILIO_PHONE_NUMBER" ""

$SPRING_RABBITMQ_HOST = Get-EnvOrDefault "SPRING_RABBITMQ_HOST" "localhost"
$SPRING_RABBITMQ_PORT = Get-EnvOrDefault "SPRING_RABBITMQ_PORT" "5672"
$SPRING_RABBITMQ_USERNAME = Get-EnvOrDefault "SPRING_RABBITMQ_USERNAME" "guest"
$SPRING_RABBITMQ_PASSWORD = Get-EnvOrDefault "SPRING_RABBITMQ_PASSWORD" "guest"
$SPRING_RABBITMQ_SSL_ENABLED = Get-EnvOrDefault "SPRING_RABBITMQ_SSL_ENABLED" "false"
$SPRING_RABBITMQ_VIRTUAL_HOST = Get-EnvOrDefault "SPRING_RABBITMQ_VIRTUAL_HOST" "/"

$SPRING_REDIS_HOST = Get-EnvOrDefault "SPRING_REDIS_HOST" "localhost"
$SPRING_REDIS_PORT = Get-EnvOrDefault "SPRING_REDIS_PORT" "6379"
$SPRING_REDIS_PASSWORD = Get-EnvOrDefault "SPRING_REDIS_PASSWORD" ""
$SPRING_REDIS_SSL_ENABLED = Get-EnvOrDefault "SPRING_REDIS_SSL_ENABLED" "false"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Building Travel2Go Shared Maven Libraries & Services" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

$services = @(
    "identity-service",
    "package-service",
    "booking-service",
    "media-service",
    "notification-service",
    "trip-service",
    "payment-service",
    "reactive-booking-function",
    "api-gateway"
)

Push-Location (Join-Path $WorkspaceRoot "microservices")
cmd /c "mvnw.cmd -pl common-models,platform-security clean install -DskipTests"
if ($LASTEXITCODE -ne 0) { throw "Shared module build failed." }
$serviceCsv = $services -join ","
cmd /c "mvnw.cmd -pl $serviceCsv clean package -DskipTests"
if ($LASTEXITCODE -ne 0) { throw "Microservice build failed." }
Pop-Location

gcloud auth configure-docker "${Region}-docker.pkg.dev" --quiet

foreach ($svc in $services) {
    Write-Host "`n>>> Building & pushing $svc..." -ForegroundColor Cyan
    $svcPath = Join-Path $WorkspaceRoot "microservices\$svc"
    $imageTag = "${Region}-docker.pkg.dev/${ProjectId}/cloud-run-source-deploy/${svc}:latest"
    docker build -t $imageTag $svcPath
    if ($LASTEXITCODE -ne 0) { throw "Docker build failed for $svc." }
    docker push $imageTag
    if ($LASTEXITCODE -ne 0) { throw "Docker push failed for $svc." }
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Deploying Services to Google Cloud Run" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

$READINESS_PROBE = "--startup-probe=httpGet.path=/actuator/health/readiness,httpGet.port=8080,initialDelaySeconds=10,periodSeconds=5,failureThreshold=12,timeoutSeconds=3"

function Deploy-CloudRunService {
    param(
        [string]$Name,
        [string]$SaName,
        [bool]$AllowUnauth,
        [string]$ExtraArgs,
        [string]$EnvVars
    )

    $image = "${Region}-docker.pkg.dev/${ProjectId}/cloud-run-source-deploy/${Name}:latest"
    $saEmail = "${SaName}@${ProjectId}.iam.gserviceaccount.com"
    $authFlag = if ($AllowUnauth) { "--allow-unauthenticated" } else { "--no-allow-unauthenticated" }

    Write-Host "Deploying $Name (SA: $saEmail)..." -ForegroundColor Yellow
    $argList = @(
        "run", "deploy", $Name,
        "--image=$image",
        "--region=$Region",
        "--platform=managed",
        "--service-account=$saEmail",
        $authFlag,
        "--port=8080"
    )
    if ($ExtraArgs) { $argList += ($ExtraArgs -split '\s+' | Where-Object { $_ }) }
    if ($EnvVars) { $argList += "--set-env-vars=$EnvVars" }
    & gcloud @argList
    if ($LASTEXITCODE -ne 0) { throw "Cloud Run deploy failed for $Name." }
}

$RMQ_VARS = "SPRING_RABBITMQ_HOST=$SPRING_RABBITMQ_HOST,SPRING_RABBITMQ_PORT=$SPRING_RABBITMQ_PORT,SPRING_RABBITMQ_USERNAME=$SPRING_RABBITMQ_USERNAME,SPRING_RABBITMQ_PASSWORD=$SPRING_RABBITMQ_PASSWORD,SPRING_RABBITMQ_SSL_ENABLED=$SPRING_RABBITMQ_SSL_ENABLED,SPRING_RABBITMQ_VIRTUAL_HOST=$SPRING_RABBITMQ_VIRTUAL_HOST"

# Deploy Supporting & Internal Services
Deploy-CloudRunService -Name "notification-service" -SaName "t2g-notification" -AllowUnauth $false `
    -ExtraArgs "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost" `
    -EnvVars "PROJECT_ID=$ProjectId,GCP_BUCKET_NAME=$GCS_MEDIA_BUCKET,GCP_EMAIL_BUCKET_NAME=$GCS_EMAIL_BUCKET,MAIL_HOST=$MAIL_HOST,MAIL_PORT=$MAIL_PORT,MAIL_USERNAME=$MAIL_USERNAME,MAIL_PASSWORD=$MAIL_PASSWORD,TWILIO_ACCOUNT_SID=$TWILIO_ACCOUNT_SID,TWILIO_AUTH_TOKEN=$TWILIO_AUTH_TOKEN,TWILIO_PHONE_NUMBER=$TWILIO_PHONE_NUMBER,OAUTH2_REDIRECT_URI=$OAUTH2_REDIRECT_URI"

Deploy-CloudRunService -Name "payment-service" -SaName "t2g-payment" -AllowUnauth $false `
    -ExtraArgs "--min-instances=1 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost --no-cpu-throttling --add-cloudsql-instances=$DB_INSTANCE_CONNECTION_NAME $READINESS_PROBE" `
    -EnvVars "JWT_SECRET=$JWT_SECRET,QUOTE_TOKEN_SECRET=$QUOTE_TOKEN_SECRET,DB_URL=jdbc:postgresql:///${DB_NAME}?cloudSqlInstance=${DB_INSTANCE_CONNECTION_NAME}&socketFactory=com.google.cloud.sql.postgres.SocketFactory,DB_USERNAME=$DB_USERNAME,DB_PASSWORD=$PAYMENT_DB_PASSWORD,RAZORPAY_KEY_ID=$RAZORPAY_KEY_ID,RAZORPAY_KEY_SECRET=$RAZORPAY_KEY_SECRET,RAZORPAY_WEBHOOK_SECRET=$RAZORPAY_WEBHOOK_SECRET,$RMQ_VARS"

Deploy-CloudRunService -Name "trip-service" -SaName "t2g-trip" -AllowUnauth $false `
    -ExtraArgs "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost $READINESS_PROBE" `
    -EnvVars "PROJECT_ID=$ProjectId,JWT_SECRET=$JWT_SECRET,QUOTE_TOKEN_SECRET=$QUOTE_TOKEN_SECRET,$RMQ_VARS"

Deploy-CloudRunService -Name "booking-service" -SaName "t2g-booking" -AllowUnauth $false `
    -ExtraArgs "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost $READINESS_PROBE" `
    -EnvVars "PROJECT_ID=$ProjectId,GCP_BUCKET_NAME=$GCS_MEDIA_BUCKET,JWT_SECRET=$JWT_SECRET,QUOTE_TOKEN_SECRET=$QUOTE_TOKEN_SECRET,OAUTH2_REDIRECT_URI=$OAUTH2_REDIRECT_URI,MAIL_HOST=$MAIL_HOST,MAIL_PORT=$MAIL_PORT,MAIL_USERNAME=$MAIL_USERNAME,MAIL_PASSWORD=$MAIL_PASSWORD,TWILIO_ACCOUNT_SID=$TWILIO_ACCOUNT_SID,TWILIO_AUTH_TOKEN=$TWILIO_AUTH_TOKEN,TWILIO_PHONE_NUMBER=$TWILIO_PHONE_NUMBER,$RMQ_VARS"

Deploy-CloudRunService -Name "identity-service" -SaName "t2g-identity" -AllowUnauth $true `
    -ExtraArgs "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost $READINESS_PROBE" `
    -EnvVars "PROJECT_ID=$ProjectId,GCP_BUCKET_NAME=$GCS_MEDIA_BUCKET,JWT_SECRET=$JWT_SECRET,GOOGLE_CLIENT_ID=$GOOGLE_CLIENT_ID,GOOGLE_CLIENT_SECRET=$GOOGLE_CLIENT_SECRET,OAUTH2_REDIRECT_URI=$OAUTH2_REDIRECT_URI,TWILIO_ACCOUNT_SID=$TWILIO_ACCOUNT_SID,TWILIO_AUTH_TOKEN=$TWILIO_AUTH_TOKEN,TWILIO_PHONE_NUMBER=$TWILIO_PHONE_NUMBER"

Deploy-CloudRunService -Name "package-service" -SaName "t2g-package" -AllowUnauth $true `
    -ExtraArgs "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost" `
    -EnvVars "PROJECT_ID=$ProjectId,GCP_BUCKET_NAME=$GCS_MEDIA_BUCKET,JWT_SECRET=$JWT_SECRET,OAUTH2_REDIRECT_URI=$OAUTH2_REDIRECT_URI"

Deploy-CloudRunService -Name "media-service" -SaName "t2g-media" -AllowUnauth $true `
    -ExtraArgs "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost" `
    -EnvVars "PROJECT_ID=$ProjectId,GCP_BUCKET_NAME=$GCS_MEDIA_BUCKET,JWT_SECRET=$JWT_SECRET,OAUTH2_REDIRECT_URI=$OAUTH2_REDIRECT_URI"

Deploy-CloudRunService -Name "reactive-booking-function" -SaName "t2g-reactive" -AllowUnauth $true `
    -ExtraArgs "--min-instances=0 --max-instances=3 --concurrency=80 --timeout=300 --cpu-boost" `
    -EnvVars "SPRING_REDIS_HOST=$SPRING_REDIS_HOST,SPRING_REDIS_PORT=$SPRING_REDIS_PORT,SPRING_REDIS_PASSWORD=$SPRING_REDIS_PASSWORD,SPRING_REDIS_SSL_ENABLED=$SPRING_REDIS_SSL_ENABLED,$RMQ_VARS"

function Get-ServiceUrl([string]$name) {
    return (gcloud run services describe $name --region=$Region --format="value(status.url)").Trim()
}

$IdentityUrl = Get-ServiceUrl "identity-service"
$PackageUrl = Get-ServiceUrl "package-service"
$BookingUrl = Get-ServiceUrl "booking-service"
$MediaUrl = Get-ServiceUrl "media-service"
$TripUrl = Get-ServiceUrl "trip-service"
$PaymentUrl = Get-ServiceUrl "payment-service"
$NotifUrl = Get-ServiceUrl "notification-service"

# Wire downstream service URLs
gcloud run services update identity-service --region=$Region --update-env-vars="NOTIFICATION_SERVICE_URL=$NotifUrl" --quiet
gcloud run services update trip-service --region=$Region --update-env-vars="BOOKING_SERVICE_URL=$BookingUrl,NOTIFICATION_SERVICE_URL=$NotifUrl,PAYMENT_SERVICE_URL=$PaymentUrl" --quiet
gcloud run services update booking-service --region=$Region --update-env-vars="IDENTITY_SERVICE_URL=$IdentityUrl,PACKAGE_SERVICE_URL=$PackageUrl,NOTIFICATION_SERVICE_URL=$NotifUrl" --quiet

# Deploy API Gateway (Public Frontend Ingress)
Deploy-CloudRunService -Name "api-gateway" -SaName "t2g-gateway" -AllowUnauth $true `
    -ExtraArgs "--min-instances=1 --max-instances=3 --concurrency=80 --timeout=60 --cpu-boost $READINESS_PROBE" `
    -EnvVars "IDENTITY_SERVICE_URL=$IdentityUrl,PACKAGE_SERVICE_URL=$PackageUrl,BOOKING_SERVICE_URL=$BookingUrl,MEDIA_SERVICE_URL=$MediaUrl,TRIP_SERVICE_URL=$TripUrl,PAYMENT_SERVICE_URL=$PaymentUrl"

$GatewayUrl = Get-ServiceUrl "api-gateway"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Applying Zero-Trust Service Invoker IAM Bindings" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

function Bind-Invoker([string]$Target, [string]$CallerSa) {
    gcloud run services add-iam-policy-binding $Target --region=$Region `
        --member="serviceAccount:${CallerSa}@${ProjectId}.iam.gserviceaccount.com" `
        --role="roles/run.invoker" --quiet
}

Bind-Invoker "trip-service" "t2g-gateway"
Bind-Invoker "booking-service" "t2g-gateway"
Bind-Invoker "booking-service" "t2g-trip"
Bind-Invoker "payment-service" "t2g-gateway"
Bind-Invoker "payment-service" "t2g-trip"
Bind-Invoker "notification-service" "t2g-identity"
Bind-Invoker "notification-service" "t2g-booking"
Bind-Invoker "notification-service" "t2g-trip"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Building & Deploying Frontend to Firebase Hosting" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

$frontendPath = Join-Path $WorkspaceRoot "frontend"
Push-Location $frontendPath

Write-Host "Installing dependencies & building Vite bundle..." -ForegroundColor Yellow
npm ci
# Empty VITE_API_URL uses same-origin "/api" via Firebase Hosting rewrites in frontend/firebase.json
Remove-Item Env:VITE_API_URL -ErrorAction SilentlyContinue
$env:VITE_RAZORPAY_KEY_ID = $RAZORPAY_KEY_ID
npm run build

Write-Host "Deploying to Firebase Hosting with Gateway reverse-proxy..." -ForegroundColor Yellow
firebase use $ProjectId
firebase deploy --only hosting

Pop-Location

Write-Host "`n==========================================================" -ForegroundColor Green
Write-Host " Travel2Go Production Deployment Succeeded!" -ForegroundColor Green
Write-Host " API Gateway URL: $GatewayUrl" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Green
