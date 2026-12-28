// Eligibility rules for same-repository auto-merge. Fail closed.
'use strict';

const REPO = 'robfold/muse-pool';
const TRUSTED_AUTHOR = 'robfold';
const BASE_BRANCH = 'main';
const WORKFLOW_DIR = '.github/workflows';

function normalizePath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function pathTouchesWorkflows(filePath) {
  const normalized = normalizePath(filePath);
  return normalized === WORKFLOW_DIR || normalized.startsWith(WORKFLOW_DIR + '/');
}

function changedFileTouchesWorkflows(file) {
  if (!file || typeof file !== 'object') return true;
  return pathTouchesWorkflows(file.filename) || pathTouchesWorkflows(file.previous_filename);
}

function evaluateEligibility({
  repoFullName,
  headRepoFullName,
  headRepoFork,
  authorLogin,
  isDraft,
  baseRef,
  state,
  changedFiles,
} = {}) {
  if (repoFullName !== REPO) {
    return {eligible: false, reason: 'wrong_repo'};
  }
  if (!headRepoFullName || headRepoFullName !== REPO || headRepoFork === true) {
    return {eligible: false, reason: 'fork'};
  }
  if (authorLogin !== TRUSTED_AUTHOR) {
    return {eligible: false, reason: 'untrusted_author'};
  }
  if (isDraft) {
    return {eligible: false, reason: 'draft'};
  }
  if (baseRef !== BASE_BRANCH) {
    return {eligible: false, reason: 'wrong_base'};
  }
  if (state && state !== 'open') {
    return {eligible: false, reason: 'not_open'};
  }
  if (!Array.isArray(changedFiles)) {
    return {eligible: false, reason: 'changed_files_unavailable'};
  }
  if (changedFiles.some(changedFileTouchesWorkflows)) {
    return {eligible: false, reason: 'touches_workflows'};
  }
  return {eligible: true, reason: 'ok'};
}

function latestNamedCheck(checkRuns, name) {
  const matches = (checkRuns || []).filter((run) => run && run.name === name);
  if (!matches.length) return null;
  return matches.slice().sort((a, b) => {
    const aTime = Date.parse(a.completed_at || a.started_at || 0) || 0;
    const bTime = Date.parse(b.completed_at || b.started_at || 0) || 0;
    return bTime - aTime;
  })[0];
}

function testCheckPassed(checkRuns, expectedSha) {
  const latest = latestNamedCheck(checkRuns, 'test');
  if (!latest) return {passed: false, reason: 'missing_test_check'};
  if (expectedSha && latest.head_sha && latest.head_sha !== expectedSha) {
    return {passed: false, reason: 'test_check_sha_mismatch'};
  }
  if (latest.status !== 'completed' || latest.conclusion !== 'success') {
    return {passed: false, reason: 'test_check_not_successful'};
  }
  return {passed: true, reason: 'ok'};
}

function classifyMergeError(error) {
  const text = String((error && (error.message || error.data || error)) || '').toLowerCase();
  if (/auto[- ]merge is not allowed|enable auto-merge|allow_auto_merge/.test(text)) {
    return 'auto_merge_disabled';
  }
  if (/clean status|already mergeable|not in a mergeable state for auto-merge/.test(text)) {
    return 'already_mergeable';
  }
  if (/already enabled|auto-merge is already enabled/.test(text)) {
    return 'already_enabled';
  }
  return 'merge_failed';
}

module.exports = {
  REPO,
  TRUSTED_AUTHOR,
  BASE_BRANCH,
  pathTouchesWorkflows,
  changedFileTouchesWorkflows,
  evaluateEligibility,
  latestNamedCheck,
  testCheckPassed,
  classifyMergeError,
};
