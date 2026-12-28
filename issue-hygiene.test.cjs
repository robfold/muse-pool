// Issue triage and stale-cleanup planning. Codes in fixtures are fictional.
'use strict';

const fs = require('node:fs');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const hygiene = require('./scripts/issue-hygiene.cjs');
const {nextLink, createClient} = require('./scripts/github-issues.cjs');

const parse = (title, body = '') => hygiene.codesFromIssue({title, body});

function issue(n, title, body, extra = {}) {
  return {
    number: n,
    title,
    body,
    state: 'open',
    created_at: extra.created_at || '2026-12-20T00:00:00Z',
    user: extra.user || {login: 'alice'},
    labels: extra.labels || [],
    ...extra,
  };
}

test('parser stays aligned with the site reader used by codes.test.cjs', () => {
  assert.deepEqual(parse('QWERTZ'), ['QWERTZ']);
  assert.deepEqual(parse('x', 'Invite code: ZXCVBN'), ['ZXCVBN']);
  assert.deepEqual(parse('x', '## Code / 코드\nPLMOKN\n'), ['PLMOKN']);
  assert.deepEqual(parse('📌 How this pool works', '- **Used up?** Close your issue and the code leaves the rotation.'), []);
  assert.deepEqual(parse('[WORKED] Z9Y8X7', 'ok'), []);
  assert.deepEqual(parse('W2E3R4', 'Title = the code only (for example `Z1X2C3`). 제목 (예: `Z1X2C3`)\n## Code / 코드\nW2E3R4'), ['W2E3R4']);
  const html = fs.readFileSync(__dirname + '/legacy/index.html.txt', 'utf8');
  const start = html.indexOf('  var CODE_LABEL_RE');
  const src = html.slice(start, html.indexOf('  function timeAgo('));
  const site = new Function(src + ';return {codesFromIssue};')();
  const samples = [
    {title: 'T3386S', body: '## Code / 코드\n\nT3386S'},
    {title: '[互助]邀请码 8EXDW9 — 还剩3次', body: '免费分享我本人的 Muse 邀请码：**8EXDW9**'},
    {title: 'Community code submission: 7K2Q9Z', body: 'Adding my code to the rotation pool: **7K2Q9Z**'},
  ];
  for (const sample of samples) {
    assert.deepEqual(hygiene.codesFromIssue(sample), site.codesFromIssue(sample));
  }
});

test('protected issues are skipped: PRs, owner, guide #391, reports, non-code labels', () => {
  const open = [issue(10, 'ABC123', 'ABC123')];
  assert.equal(hygiene.planTriage({...issue(11, 'ABC123', ''), pull_request: {url: 'x'}}, open, []).reason, 'pull_request');
  assert.equal(hygiene.planTriage(issue(391, '📌 코드 상태 확인·다른 코드 뽑기 | Check a code or draw another', 'Share a code'), open, []).reason, 'guide');
  assert.equal(hygiene.planTriage(issue(12, 'ABC123', '', {user: {login: 'robfold'}}), open, []).reason, 'owner');
  assert.equal(hygiene.planTriage(issue(13, '[WORKED] ABC123', 'ok', {labels: [{name: 'report'}]}), open, []).reason, 'non_code');
  assert.equal(hygiene.planTriage(issue(14, 'Pool is down', 'draw button fails', {labels: [{name: 'bug'}]}), open, []).reason, 'non_code');
  assert.equal(hygiene.planTriage(issue(15, 'How do I redeem?', 'question about settings', {labels: [{name: 'question'}]}), open, []).reason, 'non_code');
});

test('general discussion without a code is left alone', () => {
  const plan = hygiene.planTriage(issue(20, 'Thanks for the pool', 'This saved me a search.'), [], []);
  assert.equal(plan.skip, true);
  assert.equal(plan.reason, 'not_code_submission');
  assert.deepEqual(plan.actions, []);
});

test('a title that starts with a mixed code but does not parse is treated as an invalid share', () => {
  const plan = hygiene.planTriage(issue(22, 'H9JDCM还有三次', ''), [], []);
  assert.equal(plan.reason, 'invalid');
  assert.equal(plan.actions.some((a) => a.type === 'close'), false);
});

test('unparseable share-template submissions are labeled invalid and stay open', () => {
  const plan = hygiene.planTriage(issue(21, 'not-a-code', '## Code / 코드\n\nXXXXXX\n', {labels: [{name: 'code'}]}), [], []);
  assert.equal(plan.reason, 'invalid');
  assert.deepEqual(plan.actions.map((a) => a.type), ['comment', 'label']);
  assert.match(plan.actions[0].body, /6-character/);
  assert.match(plan.actions[0].body, /6자리/);
  assert.equal(plan.actions.some((a) => a.type === 'close'), false);
});

test('duplicate open codes comment, label, and close against the oldest issue', () => {
  const open = [
    issue(30, 'Q7RT2K', 'Invite code: Q7RT2K'),
    issue(44, 'Q7RT2K', 'again'),
  ];
  const plan = hygiene.planTriage(open[1], open, []);
  assert.equal(plan.reason, 'duplicate');
  assert.equal(plan.original, 30);
  assert.deepEqual(plan.actions.map((a) => a.type), ['comment', 'label', 'close']);
  assert.match(plan.actions[0].body, /#30/);
  assert.match(plan.actions[0].body, /중복/);
});

test('a later issue is not a duplicate of a newer copy of the same code', () => {
  const open = [
    issue(50, 'H3J5K7', 'H3J5K7'),
    issue(51, 'H3J5K7', 'H3J5K7'),
  ];
  const plan = hygiene.planTriage(open[0], open, []);
  assert.equal(plan.reason, 'confirmed');
});

test('multi-code issues stay open when at least one code is new', () => {
  const open = [
    issue(60, 'XZNC0N', '邀请码：XZNC0N'),
    issue(61, 'XZNC0N / 9O97HQ', '邀请码 1：**XZNC0N**\n邀请码 2：**9O97HQ**'),
  ];
  const plan = hygiene.planTriage(open[1], open, []);
  assert.equal(plan.reason, 'confirmed');
  assert.deepEqual(plan.codes, ['XZNC0N', '9O97HQ']);
});

test('valid new codes get one confirmation comment and stay idempotent on edit', () => {
  const current = issue(70, 'M4N8P2', '## Code / 코드\nM4N8P2', {labels: [{name: 'code'}]});
  const first = hygiene.planTriage(current, [current], []);
  assert.equal(first.reason, 'confirmed');
  assert.deepEqual(first.actions.map((a) => a.type), ['comment']);
  assert.match(first.actions[0].body, /https:\/\/muse\.robfold\.dev\//);
  assert.match(first.actions[0].body, /all 3 uses/);
  assert.match(first.actions[0].body, /robfold\/muse-pool/);
  assert.match(first.actions[0].body, /https:\/\/robfold\.dev/);
  assert.match(first.actions[0].body, /3회 사용/);
  assert.equal((first.actions[0].body.match(/⭐/g) || []).length, 1);

  const again = hygiene.planTriage(current, [current], [{body: first.actions[0].body}]);
  assert.equal(again.reason, 'confirmed');
  assert.deepEqual(again.actions, []);
});

test('stale planner skips owner, guide, reports, and recent codes', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const open = [
    issue(391, '📌 guide', 'ABC123', {created_at: '2026-12-01T00:00:00Z', user: {login: 'robfold'}}),
    issue(80, 'JFT6BL', 'JFT6BL', {created_at: '2026-12-01T00:00:00Z', user: {login: 'robfold'}}),
    issue(81, '[USED] Q7RT2K', 'gone', {created_at: '2026-12-01T00:00:00Z', labels: [{name: 'report'}]}),
    issue(82, 'Thanks', 'no code here', {created_at: '2026-12-01T00:00:00Z'}),
    issue(83, 'R5T6Y7', 'R5T6Y7', {created_at: '2026-12-27T12:00:00Z'}),
    issue(84, 'U8I9O1', 'U8I9O1', {created_at: '2026-12-20T00:00:00Z'}),
    issue(85, 'broken', '## Code / 코드\nXXXXXX', {created_at: '2026-12-20T00:00:00Z', labels: [{name: 'code'}]}),
  ];
  const planned = hygiene.planStale(open, {now, staleHours: 72});
  assert.deepEqual(planned.map((item) => item.number), [84, 85]);
  assert.match(planned[0].actions[0].body, /72 hours/);
  assert.deepEqual(planned[0].actions.map((a) => a.type), ['comment', 'label', 'close']);
});

test('workflow_dispatch defaults parse as preview mode', () => {
  assert.equal(hygiene.parseBool('true', false), true);
  assert.equal(hygiene.parseBool('false', true), false);
  assert.equal(hygiene.parseBool('', true), true);
  assert.equal(hygiene.parseStaleHours('72'), 72);
  assert.equal(hygiene.parseStaleHours('nope', 72), 72);
});

test('pagination helper reads GitHub Link headers', () => {
  assert.equal(nextLink('<https://api.github.com/resource?page=2>; rel="next", <https://api.github.com/resource?page=5>; rel="last"'), 'https://api.github.com/resource?page=2');
  assert.equal(nextLink('<https://api.github.com/resource?page=5>; rel="last"'), null);
});

test('GitHub client paginates, skips pull requests, and retries after rate limits', async () => {
  const calls = [];
  let limited = false;
  const fetchImpl = async (url) => {
    calls.push(url);
    if (!limited && String(url).includes('/issues?')) {
      limited = true;
      return {
        ok: false,
        status: 403,
        headers: {get: (name) => ({'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000)), 'retry-after': '0'}[name] || null)},
        text: async () => 'rate limited',
      };
    }
    if (String(url).includes('page=2')) {
      return {
        ok: true,
        status: 200,
        headers: {get: (name) => (name === 'link' ? '' : name.startsWith('x-ratelimit') ? '100' : null)},
        text: async () => JSON.stringify([{number: 2, title: 'B'}]),
      };
    }
    return {
      ok: true,
      status: 200,
      headers: {get: (name) => (name === 'link' ? '<https://api.github.com/repos/robfold/muse-pool/issues?state=open&per_page=100&page=2>; rel="next"' : name.startsWith('x-ratelimit') ? '99' : null)},
      text: async () => JSON.stringify([{number: 1, title: 'A'}, {number: 9, pull_request: {url: 'x'}}]),
    };
  };
  const waits = [];
  const client = createClient({
    token: 'test-token',
    repo: 'robfold/muse-pool',
    fetchImpl,
    sleeper: async (ms) => { waits.push(ms); },
    log: {warn() {}, log() {}},
  });
  const issues = await client.listOpenIssues();
  assert.deepEqual(issues.map((item) => item.number), [1, 2]);
  assert.ok(waits.length >= 1);
  assert.ok(calls.length >= 3);
});

test('workflow files keep least-privilege permissions and required triggers', () => {
  const triage = fs.readFileSync(__dirname + '/.github/workflows/issue-triage.yml', 'utf8');
  const stale = fs.readFileSync(__dirname + '/.github/workflows/stale-codes.yml', 'utf8');
  for (const yaml of [triage, stale]) {
    assert.match(yaml, /contents:\s*read/);
    assert.match(yaml, /issues:\s*write/);
    assert.doesNotMatch(yaml, /contents:\s*write/);
    assert.doesNotMatch(yaml, /pull-requests:\s*write/);
  }
  assert.match(triage, /issues:/);
  assert.match(triage, /opened/);
  assert.match(triage, /edited/);
  assert.match(stale, /schedule:/);
  assert.match(stale, /workflow_dispatch:/);
  assert.match(stale, /stale_hours:/);
  assert.match(stale, /dry_run:/);
  assert.match(stale, /default:\s*true/);
});
