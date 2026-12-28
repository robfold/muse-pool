// node --test redirect.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = __dirname;
const NEW = 'https://muse.robfold.dev/';
const ENTRIES = ['gh_readme', 'gh_guide', 'gh_new_issue', 'gh_about', 'gh_issue_share', 'gh_issue_report'];

function redirectOf(file, url, globals = { URLSearchParams }) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1);
  const u = new URL(url);
  let to = null;
  const location = { search: u.search, hash: u.hash, replace: (x) => { to = x; } };
  vm.runInNewContext(scripts[0], { window: { location }, ...globals });
  return to;
}

const OLD = [
  '?from=gh_readme&lang=ko#draw', '?from=gh_readme&lang=en#draw', '?from=gh_readme#submit',
  '?from=gh_new_issue#draw', '?from=gh_guide&lang=ko#draw', '?from=gh_guide&lang=en#draw',
  '?from=gh_about#draw', '?from=gh_issue_share#draw', '?from=gh_issue_report#draw',
  '', '#draw', '?lang=en', '?from=gh_readme&qa=1',
];

for (const file of ['index.html', '404.html']) {
  test(`${file} sends every old entry to the same query and anchor`, () => {
    for (const tail of OLD) {
      for (const base of ['https://robfold.github.io/muse-pool/', 'https://robfold.github.io/muse-pool/index.html', 'https://robfold.github.io/muse-pool/other']) {
        assert.equal(redirectOf(file, base + tail), NEW + tail, base + tail);
      }
    }
  });
  test(`${file} drops every query key, value and anchor outside the allowlist`, () => {
    const B = 'https://robfold.github.io/muse-pool/';
    const cases = [
      ['?q=my+secret+search', ''],
      ['?email=a%40b.com&token=abc&from=gh_readme', '?from=gh_readme'],
      ['?from=evil&lang=fr', ''],
      ['?from=gh_readme%26email%3Dx', ''],
      ['?from=other&lang=en', '?lang=en'],
      ['?from=evil&from=gh_guide', '?from=gh_guide'],
      ['?qa=0', ''],
      ['?qa=1&muse_pool_test=1&muse_pool_verification=1&utm_source=x', '?qa=1&muse_pool_test=1&muse_pool_verification=1'],
      ['?lang=en&from=gh_about#faq', '?from=gh_about&lang=en#faq'],
      ['?fbclid=abc&gclid=def#access_token=xyz', ''],
      ['#draw?code=ABCDEF', ''],
      ['#submit', '#submit'], ['#how', '#how'], ['#pool', '#pool'], ['#verified', '#verified'], ['#top', '#top'],
      ['#%3Cscript%3E', ''],
      ['?%66rom=gh_about&qa=%31', '?from=gh_about&qa=1'],
      ['?from=GH_README&lang=EN&from=gh_readme+&qa=01', ''],
      ['?qa=0&qa=1&lang=ko&lang=en', '?lang=ko&qa=1'],
      ['?from=javascript:alert(1)', ''],
      ['#DRAW', ''], ['#dra%77', ''], ['#draw&x=1', ''], ['#', ''],
    ];
    for (const [tail, want] of cases) assert.equal(redirectOf(file, B + tail), NEW + want, tail);
    assert.equal(redirectOf(file, B + '?from=gh_readme#draw', {}), NEW, 'no URLSearchParams still redirects');
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(html, /<meta name="referrer" content="strict-origin-when-cross-origin">/);
    assert.match(html, /<meta http-equiv="refresh" content="0; url=https:\/\/muse\.robfold\.dev\/">/);
    assert.doesNotMatch(html, /<noscript>/);
    assert.ok(html.indexOf('<script>') < html.indexOf('http-equiv="refresh"'), 'query forwarding runs before meta refresh');
    assert.match(html, /<a href="https:\/\/muse\.robfold\.dev\/">/);
  });
  test(`${file} loads no measurement or outside script`, () => {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(html, /<script[^>]+src=|posthog|gtag|googletagmanager/i);
    assert.match(html, /<link rel="canonical" href="https:\/\/muse\.robfold\.dev\/">/);
  });
}

test('Pages sitemap and robots stop advertising the old GitHub URL', () => {
  const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
  assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.doesNotMatch(sitemap, /robfold\.github\.io\/muse-pool/);
  assert.doesNotMatch(sitemap, /<loc>/);
  const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
  assert.doesNotMatch(robots, /Sitemap: https:\/\/robfold\.github\.io\/muse-pool\/sitemap\.xml/);
  assert.match(robots, /Sitemap: https:\/\/muse\.robfold\.dev\/sitemap\.xml/);
  assert.match(fs.readFileSync(path.join(root, 'google81897dff6331bbb6.html'), 'utf8'), /google-site-verification: google81897dff6331bbb6\.html/);
});

test('GitHub entry links point at the new site and keep all six entries', () => {
  const files = ['README.md', 'llms.txt', '.github/ISSUE_TEMPLATE/config.yml', '.github/ISSUE_TEMPLATE/share-code.md', '.github/ISSUE_TEMPLATE/report-code.md'];
  const seen = new Set();
  for (const f of files) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    assert.doesNotMatch(text, /https:\/\/robfold\.github\.io\/muse-pool\/[?#\w]/, f + ' still links the old page');
    for (const m of text.matchAll(/https:\/\/muse\.robfold\.dev\/\?from=([a-z_]+)/g)) {
      assert.ok(ENTRIES.includes(m[1]), f + ': ' + m[1]);
      seen.add(m[1]);
    }
  }
  // gh_guide lives in the pinned guide issue and gh_about in the repo website field, not in files.
  for (const e of ['gh_readme', 'gh_new_issue', 'gh_issue_share', 'gh_issue_report']) assert.ok(seen.has(e), e);
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes(NEW + '?from=gh_readme&lang=ko#draw') && readme.includes(NEW + '?from=gh_readme&lang=en#draw') && readme.includes(NEW + '?from=gh_readme#submit'));
  assert.match(fs.readFileSync(path.join(root, '.github/ISSUE_TEMPLATE/config.yml'), 'utf8'), /blank_issues_enabled: true/);
});
