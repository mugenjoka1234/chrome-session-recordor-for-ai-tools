/**
 * @file session-recorder file-issue <finding-id> [options]
 *
 * Options:
 *   --repo owner/repo       Override the GitHub target repo
 *   --no-gist               Skip bundle gist upload even if bundle.html exists
 *   --dry-run               Print the issue body without filing
 *
 * Finds the finding by id/prefix, builds issue body, optionally uploads
 * bundle.html as a gist, then calls `gh issue create`.
 * Writes githubIssue URL + status:"filed" back to finding.json.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { DATA_ROOT } from '../lib/storage.js';
import { updateFinding } from '../lib/finding.js';
import { buildIssueTitle, buildIssueBody, buildLabels } from '../lib/issue-builder.js';

// ── Finding lookup ────────────────────────────────────────────────────────────

function findFindingPath(query) {
  const sessionsRoot = join(DATA_ROOT, 'sessions');
  if (!existsSync(sessionsRoot)) return null;
  for (const profile of readdirSync(sessionsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
    const profileDir = join(sessionsRoot, profile);
    for (const slug of readdirSync(profileDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
      const findingsDir = join(profileDir, slug, 'findings');
      if (!existsSync(findingsDir)) continue;
      for (const f of readdirSync(findingsDir)) {
        if (f === query || f.startsWith(query)) return join(findingsDir, f);
      }
    }
  }
  return null;
}

// ── Profile loader ────────────────────────────────────────────────────────────

function loadProfile(profileName) {
  const profilesDir = join(process.cwd(), 'profiles');
  for (const p of [`${profileName}.json`, `templates/${profileName}.json`]) {
    const path = join(profilesDir, p);
    if (existsSync(path)) {
      try { return JSON.parse(readFileSync(path, 'utf8')); } catch {}
    }
  }
  return {};
}

// ── Pre-flight checks ─────────────────────────────────────────────────────────

function checkGhCli() {
  try {
    execFileSync('gh', ['auth', 'status'], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

// ── Gist upload ───────────────────────────────────────────────────────────────

function uploadBundleAsGist(bundlePath) {
  try {
    const eventsPath = join(dirname(bundlePath), 'events.jsonl');
    const gistArgs = [
      'gist', 'create',
      '--desc', 'Session Recorder — interactive session bundle',
      bundlePath,
    ];
    // Include raw event recording when available — gives engineers both visual
    // replay (bundle.html) and direct event inspection (events.jsonl) in one link.
    if (existsSync(eventsPath)) gistArgs.push(eventsPath);
    const result = execFileSync('gh', gistArgs, { encoding: 'utf8' });
    return result.trim();
  } catch (err) {
    console.warn(`  ⚠ Gist upload failed: ${err.message}`);
    return null;
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

export async function runFileIssue(args) {
  const query      = args.find(a => !a.startsWith('--'));
  const dryRun     = args.includes('--dry-run');
  const noGist     = args.includes('--no-gist');
  const repoIdx    = args.indexOf('--repo');
  const repoOverride = repoIdx >= 0 ? args[repoIdx + 1] : null;

  if (!query) {
    console.error('Usage: session-recorder file-issue <finding-id> [--repo owner/repo] [--no-gist] [--dry-run]');
    process.exit(1);
  }

  // Pre-flight: check gh CLI
  if (!dryRun && !checkGhCli()) {
    console.error('✗ GitHub CLI not authenticated.');
    console.error('  Run: gh auth login');
    console.error('  Then retry: session-recorder file-issue ' + query);
    process.exit(1);
  }

  // Find the finding
  const findingPath = findFindingPath(query);
  if (!findingPath) {
    console.error(`Finding not found: ${query}`);
    console.error('  Use "session-recorder list" to see sessions and their findings.');
    process.exit(1);
  }

  const finding = JSON.parse(readFileSync(findingPath, 'utf8'));

  if (finding.status === 'filed') {
    console.log(`ℹ Already filed: ${finding.githubIssue}`);
    console.log('  Use --force to re-file (not implemented in v1).');
    process.exit(0);
  }

  // Load session meta
  const sessionDir = dirname(dirname(findingPath));
  const metaPath   = join(sessionDir, 'meta.json');
  if (!existsSync(metaPath)) {
    console.error(`Session meta.json not found: ${metaPath}`);
    process.exit(1);
  }
  const meta    = JSON.parse(readFileSync(metaPath, 'utf8'));
  const profile = loadProfile(meta.profile || 'tailwind-generic');

  // Determine target repo
  const githubTarget = repoOverride
    ? { owner: repoOverride.split('/')[0], repo: repoOverride.split('/')[1] }
    : (profile.githubTarget || { owner: 'mugenjoka1234', repo: 'chrome-session-recordor-for-ai-tools' });
  const fullRepo = `${githubTarget.owner}/${githubTarget.repo}`;

  // Upload bundle as gist (optional)
  let gistUrl = null;
  if (!noGist && !dryRun) {
    const bundlePath = join(sessionDir, 'bundle.html');
    if (existsSync(bundlePath)) {
      console.log('  Uploading bundle.html as gist…');
      gistUrl = uploadBundleAsGist(bundlePath);
      if (gistUrl) console.log(`  ✓ Gist: ${gistUrl}`);
    } else {
      console.log('  ℹ No bundle.html found — skipping gist upload.');
      console.log('    Run "session-recorder bundle <session>" first to generate it.');
    }
  }

  // Build issue title + body
  const title  = buildIssueTitle(finding);
  const body   = buildIssueBody(finding, meta, gistUrl);
  const labels = buildLabels(finding, profile);

  if (dryRun) {
    console.log(`\n── Dry run: would create in ${fullRepo} ────────────────────────────────`);
    console.log(`Title: ${title}`);
    if (labels.length) console.log(`Labels: ${labels.join(', ')}`);
    console.log('\n── Body ────────────────────────────────────────────────────────────────');
    console.log(body);
    return;
  }

  // Create issue via gh CLI
  console.log(`  Filing issue in ${fullRepo}…`);
  const ghArgs = [
    'issue', 'create',
    '--repo', fullRepo,
    '--title', title,
    '--body', body,
  ];
  for (const label of labels) {
    ghArgs.push('--label', label);
  }

  let issueUrl;
  try {
    const result = execFileSync('gh', ghArgs, { encoding: 'utf8' });
    issueUrl = result.trim();
  } catch (err) {
    // Only retry without labels if the failure is label-related.
    const stderrLower = (err.stderr || err.message || '').toLowerCase();
    const isLabelError = labels.length > 0 && stderrLower.includes('label');
    if (!isLabelError) {
      console.error(`✗ Failed to create issue: ${err.message}`);
      process.exit(1);
    }
    console.warn('  ⚠ One or more labels do not exist on the repo — retrying without labels…');
    const ghArgsNoLabels = ['issue', 'create', '--repo', fullRepo, '--title', title, '--body', body];
    try {
      const result = execFileSync('gh', ghArgsNoLabels, { encoding: 'utf8' });
      issueUrl = result.trim();
    } catch (err2) {
      console.error(`✗ Failed to create issue: ${err2.message}`);
      process.exit(1);
    }
  }

  // Write back to finding.json
  updateFinding(findingPath, {
    status: 'filed',
    githubIssue: issueUrl,
    filedAt: new Date().toISOString(),
  });

  console.log(`\n✓ Issue filed: ${issueUrl}`);
  console.log(`  Finding: ${finding.name}`);
  console.log(`  Status updated to "filed" in ${findingPath.split('/').pop()}`);
}
