// Runs the semantic-release engine with only the plugins named in release.config.mjs,
// as the other Atrinik repositories do. The `semantic-release` package itself also
// installs a plugin for npm, which brings the whole npm CLI and its bundled
// dependencies; nothing here uses them.
import semanticReleaseCore, { getLogger, resolveConfig, resolveEnvCi } from '@semantic-release/core';

export async function semanticRelease(options = {}, { cwd = process.cwd(), env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  const envCi = resolveEnvCi({ env, cwd });
  const logger = getLogger({ stdout, stderr });
  // Without a CI system around it, it only says what it would do.
  const dryRun = options.dryRun ?? !(envCi.isCi || options.ci === false);
  if (envCi.isCi && envCi.isPr && options.ci !== false) {
    logger.log('A pull request releases nothing.');
    return false;
  }
  const context = { cwd, env, stdout, stderr, envCi, logger };
  const { options: resolved, plugins } = await resolveConfig(context, { ...options, dryRun }, { buildPlugins: true });
  context.options = resolved;
  return semanticReleaseCore({ context, plugins });
}
