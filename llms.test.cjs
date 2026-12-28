// node --test llms.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const llms = fs.readFileSync(path.join(root, 'llms.txt'), 'utf8');

test('llms.txt follows the llmstxt.org shape', () => {
  const lines = llms.split('\n');
  assert.match(lines[0], /^# \S/, 'first line is a single H1 title');
  assert.strictEqual(lines.filter((l) => /^# /.test(l)).length, 1, 'only one H1');
  assert.ok(lines.some((l) => /^> \S/.test(l)), 'has a blockquote summary');
  assert.ok(lines.some((l) => /^## /.test(l)), 'has at least one H2 section');
});

test('llms.txt links are absolute https URLs to this site or repo', () => {
  const links = [...llms.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
  assert.ok(links.length > 0);
  for (const url of links) {
    assert.match(url, /^https:\/\/(muse\.robfold\.dev\/|github\.com\/robfold\/muse-pool)/, url);
  }
  assert.ok(links.includes('https://muse.robfold.dev/'), 'links the canonical page');
  assert.doesNotMatch(llms, /robfold\.github\.io\/muse-pool/);
});

test('issue template links point at templates that exist', () => {
  for (const [, name] of llms.matchAll(/[?&]template=([\w.-]+)/g)) {
    assert.ok(fs.existsSync(path.join(root, '.github', 'ISSUE_TEMPLATE', name)), name);
  }
});

test('no placeholder Search Console verification value is committed', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const m = html.match(/<meta name="google-site-verification" content="([^"]*)"/);
  if (m) assert.match(m[1], /^[\w-]{20,}$/, 'verification content must be a real token');
});
