#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const {
  REPO,
  evaluateEligibility,
  testCheckPassed,
  classifyMergeError,
} = require('./auto-merge-eligibility.cjs');

const API = 'https://api.github.com';
const GRAPHQL = 'https://api.github.com/graphql';
const USER_AGENT = 'robfold-muse-pool-auto-merge';

function requiredRepoSettingsMessage() {
  return [
    'Auto-merge is not enabled for this repository.',
    'One-time settings for robfold/muse-pool:',
    '1. Settings → General → Pull Requests → enable Allow auto-merge.',
    '2. Settings → General → Pull Requests → enable Automatically delete head branches.',
    '3. Settings → Rules → Rulesets → require the status check named test on main.',
  ].join('\n');
}

async function githubRequest({token, fetchImpl, url, method = 'GET', body, accept}) {
  const headers = {
    Accept: accept || 'application/vnd.github+json',
    Authorization: 'Bearer ' + token,
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetchImpl(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!res.ok) {
    const err = new Error('GitHub ' + method + ' ' + url + ' failed: ' + res.status + ' ' + String(text).slice(0, 400));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return {data, headers: res.headers, status: res.status};
}

function nextLink(header) {
  if (!header) return null;
  const match = String(header).match(/<([^>]+)>;\s*rel="next"/);
  return match ? match[1] : null;
}

async function paginate({token, fetchImpl, pathname}) {
  const items = [];
  let url = pathname.startsWith('http') ? pathname : API + pathname;
  while (url) {
    const {data, headers} = await githubRequest({token, fetchImpl, url});
    if (!Array.isArray(data)) throw new Error('Expected a list from ' + url);
    items.push(...data);
    url = nextLink(headers.get('link'));
  }
  return items;
}

async function graphql({token, fetchImpl, query, variables}) {
  const {data} = await githubRequest({
    token,
    fetchImpl,
    url: GRAPHQL,
    method: 'POST',
    body: {query, variables},
  });
  if (data && data.errors && data.errors.length) {
    const err = new Error(data.errors.map((item) => item.message).join('; '));
    err.data = data;
    throw err;
  }
  return data.data;
}

function pullRequestFromApi(pr) {
  return {
    number: pr.number,
    nodeId: pr.node_id,
    state: pr.state,
    isDraft: Boolean(pr.draft),
    baseRef: pr.base && pr.base.ref,
    authorLogin: pr.user && pr.user.login,
    headRepoFullName: pr.head && pr.head.repo && pr.head.repo.full_name,
    headRepoFork: Boolean(pr.head && pr.head.repo && pr.head.repo.fork),
    headSha: pr.head && pr.head.sha,
    autoMergeEnabled: Boolean(pr.auto_merge),
  };
}

async function enableAutoMerge({token, fetchImpl, nodeId}) {
  return graphql({
    token,
    fetchImpl,
    query: `
      mutation($id: ID!) {
        enablePullRequestAutoMerge(input: {pullRequestId: $id, mergeMethod: SQUASH}) {
          pullRequest { number autoMergeRequest { enabledAt mergeMethod } }
        }
      }
    `,
    variables: {id: nodeId},
  });
}

async function squashMerge({token, fetchImpl, repo, number, sha}) {
  return githubRequest({
    token,
    fetchImpl,
    url: API + '/repos/' + repo + '/pulls/' + number + '/merge',
    method: 'PUT',
    body: {
      merge_method: 'squash',
      sha,
    },
  });
}

async function processPullRequest({
  token,
  fetchImpl,
  repo,
  pull,
  expectedSha,
  log,
}) {
  const pr = await githubRequest({
    token,
    fetchImpl,
    url: API + '/repos/' + repo + '/pulls/' + pull.number,
  });
  const info = pullRequestFromApi(pr.data);
  const files = await paginate({
    token,
    fetchImpl,
    pathname: '/repos/' + repo + '/pulls/' + info.number + '/files?per_page=100',
  });
  const eligibility = evaluateEligibility({
    repoFullName: repo,
    headRepoFullName: info.headRepoFullName,
    headRepoFork: info.headRepoFork,
    authorLogin: info.authorLogin,
    isDraft: info.isDraft,
    baseRef: info.baseRef,
    state: info.state,
    changedFiles: files,
  });

  if (!eligibility.eligible) {
    log.log('Skipping auto-merge for #' + info.number + ': ' + eligibility.reason);
    return {number: info.number, action: 'skip', reason: eligibility.reason};
  }

  if (expectedSha && info.headSha !== expectedSha) {
    log.log('Skipping auto-merge for #' + info.number + ': head SHA changed');
    return {number: info.number, action: 'skip', reason: 'head_sha_changed'};
  }

  const checksPayload = await githubRequest({
    token,
    fetchImpl,
    url: API + '/repos/' + repo + '/commits/' + info.headSha + '/check-runs?per_page=100',
    accept: 'application/vnd.github+json',
  });
  const check = testCheckPassed(checksPayload.data.check_runs || [], info.headSha);
  if (!check.passed) {
    log.log('Skipping auto-merge for #' + info.number + ': ' + check.reason);
    return {number: info.number, action: 'skip', reason: check.reason};
  }

  if (info.autoMergeEnabled) {
    log.log('Auto-merge already enabled for #' + info.number);
    return {number: info.number, action: 'already_enabled', reason: 'ok'};
  }

  try {
    await enableAutoMerge({token, fetchImpl, nodeId: info.nodeId});
    log.log('Enabled squash auto-merge for #' + info.number);
    return {number: info.number, action: 'auto_merge_enabled', reason: 'ok'};
  } catch (error) {
    const kind = classifyMergeError(error);
    if (kind === 'already_enabled') {
      log.log('Auto-merge already enabled for #' + info.number);
      return {number: info.number, action: 'already_enabled', reason: 'ok'};
    }
    if (kind === 'auto_merge_disabled') {
      log.error(requiredRepoSettingsMessage());
      const err = new Error('allow_auto_merge is disabled');
      err.code = 'auto_merge_disabled';
      throw err;
    }
    if (kind === 'already_mergeable') {
      await squashMerge({token, fetchImpl, repo, number: info.number, sha: info.headSha});
      log.log('Squash-merged #' + info.number + ' after the test check passed');
      return {number: info.number, action: 'merged', reason: 'already_mergeable'};
    }
    throw error;
  }
}

async function findPullRequests({token, fetchImpl, repo, workflowRun}) {
  const listed = Array.isArray(workflowRun.pull_requests) ? workflowRun.pull_requests : [];
  if (listed.length) return listed;
  const associated = await paginate({
    token,
    fetchImpl,
    pathname: '/repos/' + repo + '/commits/' + workflowRun.head_sha + '/pulls?per_page=100',
  });
  return associated.filter((pr) => pr.head && pr.head.sha === workflowRun.head_sha);
}

async function runAutoMerge({
  event,
  token = process.env.GITHUB_TOKEN,
  repo = process.env.GITHUB_REPOSITORY || REPO,
  fetchImpl = globalThis.fetch,
  log = console,
} = {}) {
  if (!token) throw new Error('GITHUB_TOKEN is required');
  const workflowRun = event && event.workflow_run;
  if (!workflowRun) {
    log.log('No workflow_run in event; skipping.');
    return [];
  }
  if (workflowRun.conclusion !== 'success' || workflowRun.event !== 'pull_request') {
    log.log('Skipping auto-merge: CI did not succeed for a pull request.');
    return [];
  }
  const headRepo = workflowRun.head_repository && workflowRun.head_repository.full_name;
  if (headRepo !== REPO || repo !== REPO) {
    log.log('Skipping auto-merge: pull request is not from ' + REPO + '.');
    return [];
  }

  const pulls = await findPullRequests({token, fetchImpl, repo, workflowRun});
  if (!pulls.length) {
    log.log('Skipping auto-merge: no open pull request found for ' + workflowRun.head_sha);
    return [];
  }

  const results = [];
  for (const pull of pulls) {
    results.push(await processPullRequest({
      token,
      fetchImpl,
      repo,
      pull,
      expectedSha: workflowRun.head_sha,
      log,
    }));
  }
  return results;
}

async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error('GITHUB_EVENT_PATH is required');
  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  await runAutoMerge({event});
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  runAutoMerge,
  processPullRequest,
  requiredRepoSettingsMessage,
  pullRequestFromApi,
};
