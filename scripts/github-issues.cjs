// Minimal GitHub Issues client with pagination and rate-limit backoff.
'use strict';

const API = 'https://api.github.com';
const USER_AGENT = 'robfold-muse-pool-issue-hygiene';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextLink(header) {
  if (!header) return null;
  const match = String(header).match(/<([^>]+)>;\s*rel="next"/);
  return match ? match[1] : null;
}

function createClient({
  token = process.env.GITHUB_TOKEN,
  repo = process.env.GITHUB_REPOSITORY,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  sleeper = sleep,
  log = console,
} = {}) {
  if (!token) throw new Error('GITHUB_TOKEN is required');
  if (!repo || !repo.includes('/')) throw new Error('GITHUB_REPOSITORY must be owner/name');

  async function request(url, {method = 'GET', body, retry = 0} = {}) {
    const headers = {
      Accept: 'application/vnd.github+json',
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

    const remainingHeader = res.headers.get('x-ratelimit-remaining');
    const resetHeader = res.headers.get('x-ratelimit-reset');
    const retryAfterHeader = res.headers.get('retry-after');
    const remaining = remainingHeader == null || remainingHeader === '' ? NaN : Number(remainingHeader);
    const reset = resetHeader == null || resetHeader === '' ? NaN : Number(resetHeader);
    const retryAfter = retryAfterHeader == null || retryAfterHeader === '' ? NaN : Number(retryAfterHeader);
    const text = await res.text();
    const rateLimited = res.status === 429 || (
      res.status === 403 && (remaining === 0 || /rate limit|secondary rate|abuse/i.test(text))
    );

    if (rateLimited && retry < 6) {
      let waitMs = 1000 * 2 ** retry;
      if (Number.isFinite(retryAfter) && retryAfter > 0) waitMs = retryAfter * 1000;
      else if (remaining === 0 && Number.isFinite(reset) && reset > 0) {
        waitMs = Math.max(1000, reset * 1000 - now() + 500);
      }
      log.warn('GitHub rate limit or abuse detection on ' + method + ' ' + url + '; waiting ' + waitMs + 'ms');
      await sleeper(Math.min(waitMs, 15 * 60 * 1000));
      return request(url, {method, body, retry: retry + 1});
    }

    if (Number.isFinite(remaining) && remaining >= 0 && remaining < 25) {
      const waitMs = Number.isFinite(reset) ? Math.max(250, reset * 1000 - now() + 250) : 1000;
      log.warn('GitHub rate limit remaining ' + remaining + '; pausing ' + Math.min(waitMs, 60000) + 'ms');
      await sleeper(Math.min(waitMs, 60000));
    }

    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    if (!res.ok) {
      const err = new Error('GitHub ' + method + ' ' + url + ' failed: ' + res.status + ' ' + text.slice(0, 300));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return {data, headers: res.headers, status: res.status};
  }

  async function paginate(pathname) {
    const items = [];
    let url = pathname.startsWith('http') ? pathname : API + pathname;
    while (url) {
      const {data, headers} = await request(url);
      if (!Array.isArray(data)) throw new Error('Expected a list from ' + url);
      items.push(...data);
      url = nextLink(headers.get('link'));
    }
    return items;
  }

  async function listOpenIssues() {
    const items = await paginate('/repos/' + repo + '/issues?state=open&per_page=100');
    return items.filter((issue) => !issue.pull_request);
  }

  async function listComments(number) {
    return paginate('/repos/' + repo + '/issues/' + number + '/comments?per_page=100');
  }

  async function addComment(number, body) {
    return request(API + '/repos/' + repo + '/issues/' + number + '/comments', {
      method: 'POST',
      body: {body},
    });
  }

  async function addLabels(number, labels) {
    return request(API + '/repos/' + repo + '/issues/' + number + '/labels', {
      method: 'POST',
      body: {labels},
    });
  }

  async function closeIssue(number, stateReason = 'not_planned') {
    return request(API + '/repos/' + repo + '/issues/' + number, {
      method: 'PATCH',
      body: {state: 'closed', state_reason: stateReason},
    });
  }

  async function applyActions(number, actions, {dryRun = false, pauseMs = 350} = {}) {
    for (const action of actions) {
      if (dryRun) {
        log.log('[dry-run] #' + number + ' ' + action.type + (action.labels ? ' ' + action.labels.join(',') : ''));
        continue;
      }
      if (action.type === 'comment') await addComment(number, action.body);
      else if (action.type === 'label') await addLabels(number, action.labels);
      else if (action.type === 'close') await closeIssue(number, action.state_reason);
      else throw new Error('Unknown action ' + action.type);
      if (pauseMs) await sleeper(pauseMs);
    }
  }

  return {
    repo,
    request,
    paginate,
    listOpenIssues,
    listComments,
    addComment,
    addLabels,
    closeIssue,
    applyActions,
  };
}

module.exports = {createClient, nextLink, sleep};
