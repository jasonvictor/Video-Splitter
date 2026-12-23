#!/usr/bin/env bash
set -euo pipefail

# One-command Google Cloud Run deployment for Video Splitter
# Sets up:
#   - Cloud Storage bucket with 1-day auto-delete lifecycle + CORS for multi-GB direct uploads
#   - Cloud Run service with FFmpeg, GCS FUSE volume mount, scale-to-zero, and passphrase protection

if ! command -v gcloud >/dev/null 2>&1; then
  echo "Error: gcloud CLI is not installed."
  echo "Install it from https://cloud.google.com/sdk/docs/install or via: brew install --cask google-cloud-sdk"
  exit 1
fi

PROJECT_ID="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
REGION="${REGION:-us-central1}"
SERVICE_NAME="${SERVICE_NAME:-video-splitter}"
SESSION_TTL_HOURS="${SESSION_TTL_HOURS:-6}"

if [[ -z "$PROJECT_ID" ]]; then
  read -r -p "Google Cloud Project ID: " PROJECT_ID
fi
if [[ -z "$PROJECT_ID" ]]; then
  echo "Error: PROJECT_ID is required."
  exit 1
fi

BUCKET_NAME="${BUCKET_NAME:-${PROJECT_ID}-${SERVICE_NAME}-media}"

if [[ -z "${ACCESS_PASSPHRASE:-}" ]]; then
  read -r -s -p "Shared passphrase for your friends (leave blank for public access): " ACCESS_PASSPHRASE
  echo ""
fi

echo ""
echo "Deploying Video Splitter to Google Cloud Run..."
echo "  Project:    $PROJECT_ID"
echo "  Region:     $REGION"
echo "  Service:    $SERVICE_NAME"
echo "  GCS Bucket: gs://$BUCKET_NAME (auto-deletes files after 1 day)"
echo "  Passphrase: $( [[ -n "$ACCESS_PASSPHRASE" ]] && echo "ENABLED" || echo "disabled" )"
echo ""

gcloud config set project "$PROJECT_ID" >/dev/null

echo "1/4 Enabling required Google Cloud APIs..."
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  storage.googleapis.com \
  --project="$PROJECT_ID"

echo "2/4 Preparing Cloud Storage bucket (lifecycle auto-delete + CORS)..."
if ! gcloud storage buckets describe "gs://$BUCKET_NAME" --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://$BUCKET_NAME" \
    --project="$PROJECT_ID" \
    --location="$REGION" \
    --uniform-bucket-level-access
fi

LIFECYCLE_FILE="$(mktemp)"
CORS_FILE="$(mktemp)"
trap 'rm -f "$LIFECYCLE_FILE" "$CORS_FILE"' EXIT

cat > "$LIFECYCLE_FILE" <<'EOF'
{
  "rule": [
    {
      "action": { "type": "Delete" },
      "condition": { "age": 1 }
    }
  ]
}
EOF

cat > "$CORS_FILE" <<'EOF'
[
  {
    "origin": ["*"],
    "method": ["GET", "PUT", "POST", "HEAD", "OPTIONS"],
    "responseHeader": [
      "Content-Type",
      "Content-Range",
      "Range",
      "X-Upload-Content-Type",
      "X-Upload-Content-Length",
      "Location"
    ],
    "maxAgeSeconds": 3600
  }
]
EOF

gcloud storage buckets update "gs://$BUCKET_NAME" \
  --lifecycle-file="$LIFECYCLE_FILE" \
  --cors-file="$CORS_FILE"

echo "3/4 Granting Cloud Run service account access to gs://$BUCKET_NAME..."
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET_NAME" \
  --member="serviceAccount:${RUNTIME_SA}" \
  --role="roles/storage.objectAdmin" >/dev/null

echo "4/4 Building and deploying to Cloud Run..."
ENV_VARS="CLOUD_MODE=1,CLOUD_WORK_DIR=/mnt/gcs,GCS_BUCKET=${BUCKET_NAME},SESSION_TTL_HOURS=${SESSION_TTL_HOURS}"
if [[ -n "$ACCESS_PASSPHRASE" ]]; then
  ENV_VARS="${ENV_VARS},ACCESS_PASSPHRASE=${ACCESS_PASSPHRASE}"
fi

gcloud run deploy "$SERVICE_NAME" \
  --quiet \
  --project="$PROJECT_ID" \
  --region="$REGION" \
  --source=. \
  --allow-unauthenticated \
  --cpu=1 \
  --memory=1Gi \
  --timeout=3600 \
  --min-instances=0 \
  --max-instances=1 \
  --session-affinity \
  --add-volume="name=media-bucket,type=cloud-storage,bucket=${BUCKET_NAME}" \
  --add-volume-mount="volume=media-bucket,mount-path=/mnt/gcs" \
  --set-env-vars="$ENV_VARS"

SERVICE_URL="$(gcloud run services describe "$SERVICE_NAME" --project="$PROJECT_ID" --region="$REGION" --format='value(status.url)')"
echo ""
echo "=========================================================="
echo "  Video Splitter is live!"
echo "  Shareable link: $SERVICE_URL"
echo "=========================================================="
