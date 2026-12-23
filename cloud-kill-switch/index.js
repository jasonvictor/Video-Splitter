const functions = require('@google-cloud/functions-framework');

const PROJECT_ID = process.env.TARGET_PROJECT_ID || 'video-splitter-jmv';
const REGION = process.env.TARGET_REGION || 'us-central1';
const SERVICE_NAME = process.env.TARGET_SERVICE_NAME || 'video-splitter';

async function getAccessToken() {
  const res = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' } }
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch metadata token: HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.access_token;
}

async function disablePublicAccess(token) {
  const url = `https://run.googleapis.com/v2/projects/${encodeURIComponent(PROJECT_ID)}/locations/${encodeURIComponent(REGION)}/services/${encodeURIComponent(SERVICE_NAME)}:setIamPolicy`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ policy: { bindings: [] } }),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(`Failed to revoke Cloud Run public access (${res.status}): ${text}`);
  } else {
    console.log(`Revoked public access on Cloud Run service ${SERVICE_NAME}.`);
  }
}

async function disableProjectBilling(token) {
  const url = `https://cloudbilling.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/billingInfo`;
  const checkRes = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (checkRes.ok) {
    const info = await checkRes.json();
    if (!info.billingEnabled) {
      console.log(`Billing is already disabled on ${PROJECT_ID}.`);
      return;
    }
  }

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ billingAccountName: '' }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Failed to disable billing (${res.status}): ${text}`);
  }
  console.log(`HARD STOP COMPLETE: Billing disabled on project ${PROJECT_ID}.`);
}

functions.cloudEvent('stopBilling', async (cloudEvent) => {
  const base64Data = cloudEvent.data && cloudEvent.data.message && cloudEvent.data.message.data;
  if (!base64Data) {
    console.log('No Pub/Sub message data found; ignoring.');
    return;
  }

  const payload = JSON.parse(Buffer.from(base64Data, 'base64').toString('utf8'));
  const costAmount = Number(payload.costAmount || 0);
  const budgetAmount = Number(payload.budgetAmount || 0);

  console.log(
    `Budget notification received: costAmount=${costAmount}, budgetAmount=${budgetAmount}, alertThresholdExceeded=${payload.alertThresholdExceeded ?? 'none'}`
  );

  // Only hard-stop when actual spend meets or exceeds the configured budget
  if (!Number.isFinite(costAmount) || !Number.isFinite(budgetAmount) || budgetAmount <= 0) {
    console.log('Invalid budget payload; no action taken.');
    return;
  }

  if (costAmount < budgetAmount) {
    console.log(`Actual spend ($${costAmount}) is below budget ($${budgetAmount}). No action taken.`);
    return;
  }

  console.warn(`Budget exceeded ($${costAmount} >= $${budgetAmount})! Executing hard kill switch...`);
  const token = await getAccessToken();
  await disablePublicAccess(token);
  await disableProjectBilling(token);
});
