// Auto-merge eligibility and workflow guards. No live GitHub calls.
'use strict';

const fs = require('node:fs');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {
  evaluateEligibility,
  pathTouchesWorkflows,
  testCheckPassed,
  classifyMergeError,
} = require('./scripts/auto-merge-eligibility.cjs');
const {runAutoMerge, requiredRepoSettingsMessage} = require('./scripts/run-auto-merge.cjs');

function eligibleInput(overrides = {}) {
  return {
    repoFullName: 'robfold/muse-pool',
    headRepoFullName: 'robfold/muse-pool',
    headRepoFork: false,
    authorLogin: 'robfold',
    isDraft: false,
    baseRef: 'main',
    state: 'open',
    changedFiles: [{filename: 'README.md'}],
    ...overrides,
  };
}

test('same-repository robfold pull requests that leave workflows alone are eligible', () => {
  assert.deepEqual(evaluateEligibility(eligibleInput()), {eligible: true, reason: 'ok'});
});

test('fork pull requests are never eligible', () => {
  assert.equal(evaluateEligibility(eligibleInput({
    headRepoFullName: 'contributor/muse-pool',
    headRepoFork: true,
  })).reason, 'fork');
  assert.equal(evaluateEligibility(eligibleInput({
    headRepoFullName: 'robfold/muse-pool',
    headRepoFork: true,
  })).reason, 'fork');
});

test('pull requests from other authors are not eligible', () => {
  assert.equal(evaluateEligibility(eligibleInput({authorLogin: 'alice'})).reason, 'untrusted_author');
});

test('draft pull requests and non-main bases are not eligible', () => {
  assert.equal(evaluateEligibility(eligibleInput({isDraft: true})).reason, 'draft');
  assert.equal(evaluateEligibility(eligibleInput({baseRef: 'develop'})).reason, 'wrong_base');
});

test('workflow path changes block auto-merge, including renames', () => {
  assert.equal(pathTouchesWorkflows('.github/workflows/ci.yml'), true);
  assert.equal(pathTouchesWorkflows('.github/workflows'), true);
  assert.equal(pathTouchesWorkflows('scripts/run-auto-merge.cjs'), false);
  assert.equal(evaluateEligibility(eligibleInput({
    changedFiles: [{filename: '.github/workflows/auto-merge.yml'}],
  })).reason, 'touches_workflows');
  assert.equal(evaluateEligibility(eligibleInput({
    changedFiles: [{filename: 'docs/old.yml', previous_filename: '.github/workflows/ci.yml'}],
  })).reason, 'touches_workflows');
});

test('missing changed-file data fails closed', () => {
  assert.equal(evaluateEligibility(eligibleInput({changedFiles: null})).reason, 'changed_files_unavailable');
});

test('the latest completed test check must succeed on the pull request head', () => {
  assert.equal(testCheckPassed([], 'abc').reason, 'missing_test_check');
  assert.equal(testCheckPassed([{
    name: 'test',
    status: 'completed',
    conclusion: 'failure',
    head_sha: 'abc',
    completed_at: '2026-12-28T00:00:00Z',
  }], 'abc').reason, 'test_check_not_successful');
  assert.equal(testCheckPassed([{
    name: 'test',
    status: 'completed',
    conclusion: 'success',
    head_sha: 'abc',
    completed_at: '2026-12-28T00:00:00Z',
  }], 'abc').passed, true);
});

test('merge errors distinguish disabled auto-merge from an already mergeable pull request', () => {
  assert.equal(classifyMergeError(new Error('Auto merge is not allowed for this repository')), 'auto_merge_disabled');
  assert.equal(classifyMergeError(new Error('Pull request is in clean status')), 'already_mergeable');
  assert.match(requiredRepoSettingsMessage(), /Allow auto-merge/);
  assert.match(requiredRepoSettingsMessage(), /Automatically delete head branches/);
  assert.match(requiredRepoSettingsMessage(), /test/);
});

test('CI and auto-merge workflows keep least privilege and public-repo guards', () => {
  const ci = fs.readFileSync(__dirname + '/.github/workflows/ci.yml', 'utf8');
  const autoMerge = fs.readFileSync(__dirname + '/.github/workflows/auto-merge.yml', 'utf8');

  assert.match(ci, /pull_request:/);
  assert.match(ci, /branches:\s*\[main\]/);
  assert.match(ci, /push:/);
  assert.match(ci, /contents:\s*read/);
  assert.doesNotMatch(ci, /contents:\s*write/);
  assert.match(ci, /cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request'\s*\}\}/);
  assert.match(ci, /name:\s*test/);
  assert.match(ci, /npm ci/);
  assert.match(ci, /node --test \*\.test\.cjs/);
  assert.match(ci, /node-version:\s*'24'/);

  assert.match(autoMerge, /workflow_run:/);
  assert.match(autoMerge, /workflows:\s*\[CI\]/);
  assert.doesNotMatch(autoMerge, /pull_request_target/);
  assert.match(autoMerge, /head_repository\.full_name == github\.repository/);
  assert.match(autoMerge, /contents:\s*write/);
  assert.match(autoMerge, /pull-requests:\s*write/);
  assert.match(autoMerge, /node scripts\/run-auto-merge\.cjs/);
  assert.doesNotMatch(autoMerge, /ref:\s*\$\{\{\s*github\.event\.workflow_run\.head/);
});

function jsonResponse(status, body, link) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {get: (name) => (name === 'link' ? (link || '') : null)},
    text: async () => JSON.stringify(body),
  };
}

test('runner enables squash auto-merge only after eligibility and a passing test check', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({url: String(url), method: options.method || 'GET', body: options.body || null});
    if (String(url).includes('/pulls/12/files')) {
      return jsonResponse(200, [{filename: 'index.html'}]);
    }
    if (String(url).includes('/pulls/12') && !String(url).includes('/files') && !String(url).includes('/merge')) {
      return jsonResponse(200, {
        number: 12,
        node_id: 'PR_12',
        state: 'open',
        draft: false,
        auto_merge: null,
        user: {login: 'robfold'},
        base: {ref: 'main'},
        head: {sha: 'abc123', repo: {full_name: 'robfold/muse-pool', fork: false}},
      });
    }
    if (String(url).includes('/commits/abc123/check-runs')) {
      return jsonResponse(200, {
        check_runs: [{
          name: 'test',
          status: 'completed',
          conclusion: 'success',
          head_sha: 'abc123',
          completed_at: '2026-12-28T01:00:00Z',
        }],
      });
    }
    if (String(url).endsWith('/graphql')) {
      return jsonResponse(200, {
        data: {enablePullRequestAutoMerge: {pullRequest: {number: 12}}},
      });
    }
    throw new Error('unexpected request ' + url);
  };

  const logs = [];
  const results = await runAutoMerge({
    token: 'test-token',
    repo: 'robfold/muse-pool',
    fetchImpl,
    log: {log: (line) => logs.push(String(line)), error: (line) => logs.push(String(line))},
    event: {
      workflow_run: {
        conclusion: 'success',
        event: 'pull_request',
        head_sha: 'abc123',
        head_repository: {full_name: 'robfold/muse-pool'},
        pull_requests: [{number: 12}],
      },
    },
  });

  assert.deepEqual(results, [{number: 12, action: 'auto_merge_enabled', reason: 'ok'}]);
  assert.equal(calls.some((call) => String(call.url).endsWith('/graphql')), true);
  assert.match(logs.join('\n'), /Enabled squash auto-merge for #12/);
});

test('runner skips workflow-file pull requests and never calls merge', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes('/pulls/15/files')) {
      return jsonResponse(200, [{filename: '.github/workflows/ci.yml'}]);
    }
    if (String(url).includes('/pulls/15')) {
      return jsonResponse(200, {
        number: 15,
        node_id: 'PR_15',
        state: 'open',
        draft: false,
        auto_merge: null,
        user: {login: 'robfold'},
        base: {ref: 'main'},
        head: {sha: 'def456', repo: {full_name: 'robfold/muse-pool', fork: false}},
      });
    }
    throw new Error('unexpected request ' + url);
  };

  const logs = [];
  const results = await runAutoMerge({
    token: 'test-token',
    repo: 'robfold/muse-pool',
    fetchImpl,
    log: {log: (line) => logs.push(String(line)), error() {}},
    event: {
      workflow_run: {
        conclusion: 'success',
        event: 'pull_request',
        head_sha: 'def456',
        head_repository: {full_name: 'robfold/muse-pool'},
        pull_requests: [{number: 15}],
      },
    },
  });

  assert.deepEqual(results, [{number: 15, action: 'skip', reason: 'touches_workflows'}]);
  assert.equal(calls.some((url) => url.endsWith('/graphql') || url.includes('/merge')), false);
  assert.match(logs.join('\n'), /touches_workflows/);
});

test('runner skips fork workflow runs before looking up pull requests', async () => {
  const calls = [];
  const results = await runAutoMerge({
    token: 'test-token',
    repo: 'robfold/muse-pool',
    fetchImpl: async (url) => {
      calls.push(String(url));
      throw new Error('fork runs must not call the API');
    },
    log: {log() {}, error() {}},
    event: {
      workflow_run: {
        conclusion: 'success',
        event: 'pull_request',
        head_sha: 'fff',
        head_repository: {full_name: 'contributor/muse-pool'},
        pull_requests: [{number: 99}],
      },
    },
  });
  assert.deepEqual(results, []);
  assert.deepEqual(calls, []);
});
