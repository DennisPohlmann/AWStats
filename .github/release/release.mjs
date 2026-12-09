// Runs semantic-release with the plugins in .releaserc.json; start it from the repository root.
// It drives @semantic-release/core directly: the semantic-release package would also install
// @semantic-release/npm and npm for its default config, which this project never publishes with.
// Outside CI (or with --dry-run) it only shows what it would do, like the semantic-release command.
import release, { getLogger, resolveConfig, resolveEnvCi } from '@semantic-release/core';

const cwd = process.cwd(), env = process.env, { stdout, stderr } = process;
const context = { cwd, env, envCi: resolveEnvCi({ cwd, env }), logger: getLogger({ stdout, stderr }), stdout, stderr };
const dryRun = process.argv.includes('--dry-run') || !context.envCi.isCi;
if (dryRun) context.logger.log('Dry run: nothing is tagged, committed or published.');
const { options, plugins } = await resolveConfig(context, dryRun ? { dryRun } : {}, { buildPlugins: true });
try {
  await release({ context: { ...context, options }, plugins });
} catch {
  process.exitCode = 1; // the core has already logged the errors, with secrets hidden
}
