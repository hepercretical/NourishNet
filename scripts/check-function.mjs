import { build } from '../Frontend/node_modules/rolldown/dist/index.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

async function smokeCheck(file) {
  const { default: handler, config } = await import(pathToFileURL(file).href);
  assert.equal(config.path, '/api/*');
  const response = await handler(new Request('https://example.test/api/health'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
  const invalid = await handler(
    new Request('https://example.test/api/auth/guest', {
      method: 'POST',
      headers: { Origin: 'https://different.example.test' },
      body: '{}',
    }),
  );
  assert.equal(invalid.status, 403);
}

async function verifyArchive(archive) {
  const temp = resolve(tmpdir());
  const folder = await mkdtemp(join(temp, 'nourishnet-function-check-'));
  assert.equal(dirname(folder), temp);
  try {
    const windows = process.platform === 'win32';
    const result = spawnSync(
      windows ? 'tar.exe' : 'unzip',
      windows ? ['-xf', archive, '-C', folder] : ['-q', archive, '-d', folder],
      { windowsHide: true, encoding: 'utf8' },
    );
    if (result.status !== 0) throw new Error('Could not extract the Netlify function archive.');
    await smokeCheck(join(folder, 'api.mjs'));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  console.info('Verified the exact Netlify function archive outside the workspace.');
}

const [mode, path] = process.argv.slice(2);
assert.ok(!mode || (['--package', '--verify-archive'].includes(mode) && path));
if (mode === '--verify-archive') {
  await verifyArchive(resolve(path));
} else {
  const source = mode ? resolve(path, 'bundled-source') : resolve('.netlify/check');
  const output = join(source, 'api.mjs');
  await mkdir(source, { recursive: true });
  await build({
    input: 'netlify/functions/api.mjs',
    platform: 'node',
    external: ['pg-native'],
    output: { file: output, format: 'esm' },
  });
  if (mode === '--package') {
    const { zipFunctions } =
      await import('../.tools/provider-cli/node_modules/@netlify/zip-it-and-ship-it/dist/main.js');
    const destination = resolve(path, 'functions');
    // Netlify V2 normally retraces imports. Package the self-contained bundle unchanged.
    const [api, ...others] = await zipFunctions(source, destination, {
      basePath: resolve(path),
      config: { api: { nodeBundler: 'none', nodeVersion: 'nodejs24.x' } },
    });
    assert.equal(others.length, 0);
    assert.equal(api.name, 'api');
    assert.equal(api.runtimeVersion, 'nodejs24.x');
    assert.equal(api.routes[0].pattern, '/api/*');
    await verifyArchive(api.path);
  } else {
    await smokeCheck(output);
    console.info('Bundled hosted API health check passed without database credentials.');
  }
}
