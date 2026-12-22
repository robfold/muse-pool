// Generate public, static files for a branch-based GitHub Pages deployment.
// No OAuth tokens, account IDs, or server credentials belong in this directory.
const fs = require('node:fs');
const path = require('node:path');
const { GA4_MEASUREMENT_ID: id, GOOGLE_VERIFICATION_FILE: file } = process.env;
if (!/^G-[A-Z0-9]{6,16}$/.test(id || '') || !/^google[a-zA-Z0-9_-]{6,100}\.html$/.test(file || '')) {
  throw new Error('Set GA4_MEASUREMENT_ID and GOOGLE_VERIFICATION_FILE to the public values provided by Google.');
}
const root = path.resolve(__dirname, '..');
const verification = 'google-site-verification: ' + file + '\n';
const target = path.join(root, file);
if (fs.existsSync(target)) {
  if (fs.readFileSync(target, 'utf8').trim() !== verification.trim()) throw new Error('Unexpected verification file contents.');
} else {
  fs.writeFileSync(target, verification, {flag:'wx'});
}
fs.writeFileSync(path.join(root, 'ga4.json'), JSON.stringify({measurementId:id}) + '\n');
