// Copy this file to config.js and paste the shared secret.
// config.js is gitignored and must never be committed.
//
// FACTPILOT_URL is the public address of the FactPilot Worker (not a secret).
// FACTPILOT_SECRET is sent to the Worker in the X-FactPilot-Key header. It ends up inside
// the packaged extension, so anyone who unpacks the extension can read it: it only slows
// down casual abuse and is not truly secret.
const FACTPILOT_URL = "https://factpilot-proxy.factpilot.workers.dev";
const FACTPILOT_SECRET = "paste-the-shared-secret-here";
