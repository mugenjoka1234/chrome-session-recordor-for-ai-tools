#!/usr/bin/env node
/**
 * @file Session Recorder CLI entry point.
 * Usage: session-recorder <command> [args...]
 */

const [,, cmd, ...args] = process.argv;

async function main() {
  switch (cmd) {
    case 'import': {
      const { runImport } = await import('./commands/import.js');
      await runImport(args);
      break;
    }
    case 'list': {
      const { runList } = await import('./commands/list.js');
      runList(args);
      break;
    }
    case 'analyze': {
      const { runAnalyze } = await import('./commands/analyze.js');
      runAnalyze(args);
      break;
    }
    case 'bundle': {
      const { runBundle } = await import('./commands/bundle.js');
      runBundle(args);
      break;
    }
    case 'resolve': {
      const { runResolve } = await import('./commands/resolve.js');
      runResolve(args);
      break;
    }
    case 'dismiss': {
      const { runDismiss } = await import('./commands/dismiss.js');
      runDismiss(args);
      break;
    }
    case 'serve': {
      const { runServe } = await import('./commands/serve.js');
      await runServe(args);
      break;
    }
    case 'source': {
      const { runSource } = await import('./commands/source.js');
      runSource(args);
      break;
    }
    case 'profile': {
      const { runProfile } = await import('./commands/profile-cmd.js');
      runProfile(args);
      break;
    }
    case 'show': {
      const { runShow } = await import('./commands/show.js');
      runShow(args);
      break;
    }
    case 'delete': {
      const { runDelete } = await import('./commands/delete-cmd.js');
      await runDelete(args);
      break;
    }
    case 'clean': {
      const { runClean } = await import('./commands/clean.js');
      await runClean(args);
      break;
    }
    case 'playwright': {
      const { runPlaywright } = await import('./commands/playwright-cmd.js');
      await runPlaywright(args);
      break;
    }
    case 'file-issue': {
      const { runFileIssue } = await import('./commands/file-issue.js');
      await runFileIssue(args);
      break;
    }
    case 'check-spec': {
      const { runCheckSpec } = await import('./commands/check-spec.js');
      runCheckSpec(args);
      break;
    }
    case 'debug': {
      const { runDebug } = await import('./commands/debug.js');
      await runDebug(args);
      break;
    }
    case 'install-native-host': {
      const { runInstallNativeHost } = await import('./commands/install-native-host.js');
      runInstallNativeHost(args);
      break;
    }
    default:
      console.log(`Session Recorder CLI v0.1.0

Usage: session-recorder <command> [args]

Commands:
  import [--latest] <file>     Convert extension JSONL → session folder
  list [--profile] [--status]  Browse all sessions
  analyze <session>            Run pattern detection
  bundle <session> [--linked]  Generate portable HTML bundle
  playwright <session>         Generate Playwright .spec.ts from a session
  file-issue <finding>         File a finding as a GitHub issue
  check-spec <path>            Check a generated .spec.ts against playwright-generator's own guardrails
  resolve <finding>            Mark a finding as resolved
  dismiss <finding> --reason   Mark a finding as dismissed
  serve                        WebSocket server for profile sync + source changes
  source <human|agent|test>   Set hybrid capture source (requires serve to be running)
  profile use <name>           Activate a profile
  show <session>               Print session folder path
  delete <session>             Move session to Trash
  clean [--dry-run]            Remove old sessions per retention policy
  debug [host|url] [--port N]  Load saved auth into a debug Chrome (any port), print CDP endpoint
  install-native-host          Register native host in all Chrome/Chromium locations`);
  }
}

main().catch(err => {
  console.error(err.message || String(err));
  process.exit(1);
});
