// The release notes script: the current version is ready to tag, and a mismatched tag is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN_DIR = join(ROOT, 'plugin');
const { version } = JSON.parse(readFileSync(new URL('../plugin/package.json', import.meta.url), 'utf8'));
const notes = (tag) => spawnSync(process.execPath, ['scripts/release-notes.mjs', tag], { cwd: ROOT, encoding: 'utf8' });

test('the current version matches plugin.json and has a changelog entry', () => {
  const r = notes(`v${version}`);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.trim().length > 0);
  assert.doesNotMatch(r.stdout, /^## /m); // only this version's entry, not the next one
});

test('a tag that does not match the version is refused', () => {
  const r = notes('v0.0.0');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /the tag says 0\.0\.0/);
});

test('all four plugin manifests are valid JSON with matching versions and intact asset/bin/source paths', () => {
  const manifestPaths = [
    join(PLUGIN_DIR, 'package.json'),
    join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'),
    join(PLUGIN_DIR, '.antigravity-plugin', 'plugin.json'),
    join(ROOT, '.claude-plugin', 'marketplace.json'),
  ];
  const [pkg, claudeManifest, agyManifest, marketplace] = manifestPaths.map((p) => {
    assert.ok(existsSync(p), `missing manifest: ${p}`);
    const parsed = JSON.parse(readFileSync(p, 'utf8'));
    assert.ok(parsed && typeof parsed === 'object' && !Array.isArray(parsed), `manifest is not an object: ${p}`);
    return parsed;
  });

  assert.equal(claudeManifest.version, pkg.version);
  assert.equal(agyManifest.version, pkg.version);

  // Antigravity strict plugin validation enforces at most 3 suggestedPrompts.
  assert.ok(Array.isArray(agyManifest.suggestedPrompts), 'suggestedPrompts must be an array');
  assert.ok(agyManifest.suggestedPrompts.length >= 1 && agyManifest.suggestedPrompts.length <= 3,
    `suggestedPrompts must have 1..3 entries, got ${agyManifest.suggestedPrompts.length}`);
  for (const prompt of agyManifest.suggestedPrompts) {
    assert.ok(typeof prompt === 'string' && prompt.trim().length > 0, `invalid suggestedPrompt: ${prompt}`);
  }

  // Referenced icon, logo, and bin files must exist inside plugin/.
  assert.ok(typeof claudeManifest.icon === 'string' && existsSync(resolve(PLUGIN_DIR, claudeManifest.icon)),
    `missing Claude icon: ${claudeManifest.icon}`);
  assert.ok(typeof agyManifest.logo === 'string' && existsSync(resolve(PLUGIN_DIR, agyManifest.logo)),
    `missing Antigravity logo: ${agyManifest.logo}`);
  assert.ok(pkg.bin && typeof pkg.bin === 'object' && Object.keys(pkg.bin).length > 0, 'package.json must declare bin');
  for (const [name, rel] of Object.entries(pkg.bin)) {
    assert.ok(typeof rel === 'string' && existsSync(resolve(PLUGIN_DIR, rel)), `missing bin target for ${name}: ${rel}`);
  }

  // Marketplace plugin source paths must resolve to valid plugin directories.
  assert.ok(Array.isArray(marketplace.plugins) && marketplace.plugins.length > 0, 'marketplace.plugins must be non-empty');
  for (const entry of marketplace.plugins) {
    assert.ok(typeof entry.source === 'string' && entry.source.length > 0, `missing source for ${entry.name}`);
    const srcDir = resolve(ROOT, entry.source);
    assert.ok(existsSync(srcDir) && statSync(srcDir).isDirectory(), `marketplace source is not a directory: ${entry.source}`);
    assert.ok(existsSync(join(srcDir, '.claude-plugin', 'plugin.json')), `missing .claude-plugin/plugin.json in ${entry.source}`);
    assert.ok(existsSync(join(srcDir, 'package.json')), `missing package.json in ${entry.source}`);
  }
});
