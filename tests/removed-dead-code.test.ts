import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * The deleted dead code.
 *
 * `ToolExecutor` and `SandboxToolExecutor` (and their two test files) were
 * removed on 2026-11-04: the agent runs pi's `createCodingTools(cwd)`, and
 * nothing imported those classes. Their tests locked the behaviour of code
 * that never ran.
 *
 * This file is the proof the removal is safe, and a pointer to where the
 * live containment is tested instead:
 *   - path containment: `src/shared/path-permissions/` (the write zone) and
 *     `src/tests/path-containment.test.ts`;
 *   - command containment: `src/shared/bash-restrictions/` (the bash engine).
 */

const ROOT = path.resolve(process.cwd());

/** Every TypeScript source file outside node_modules and the build output. */
function collectSources(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git' || entry === 'dist' || entry === 'coverage') {
      continue;
    }
    const full = path.join(dir, entry);
    let stats;
    try {
      stats = statSync(full);
    } catch {
      continue;
    }
    if (stats.isDirectory()) {
      collectSources(full, found);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      found.push(full);
    }
  }
  return found;
}

const sources = collectSources(ROOT).filter((file) => !file.includes(`${path.sep}dist-`));

/**
 * The production sources. Test files are excluded on purpose: this file and
 * the legacy-Ollama regression test name the removed symbols on purpose.
 */
const productionSources = sources.filter(
  (file) => !file.includes('.test.') && !file.includes('.spec.')
);

const REMOVED_SYMBOLS = [
  'ToolExecutor',
  'SandboxToolExecutor',
  'resolveWorkspacePath',
  'validateCommandSandbox',
  'copyFileToSandbox',
  'finalSync',
  'isOllamaLegacyCustomOpenAIConfig',
];

describe('the removed dead code is really gone', () => {
  it.each(REMOVED_SYMBOLS)('no production source mentions %s', (symbol) => {
    const hits = productionSources.filter((file) => readFileSync(file, 'utf8').includes(symbol));
    expect(hits.map((file) => path.relative(ROOT, file))).toEqual([]);
  });

  it('the modules themselves are deleted', () => {
    expect(readdirSync(path.join(ROOT, 'src/main/tools'))).toEqual(['path-containment.ts']);
    expect(
      readdirSync(path.join(ROOT, 'tests')).filter((f) => f.includes('tool-executor'))
    ).toEqual([]);
  });
});

describe('the live containment is still tested', () => {
  it('the path-containment helper and its test are in place', () => {
    expect(readdirSync(path.join(ROOT, 'src/shared/path-permissions')).length).toBeGreaterThan(0);
    expect(sources.some((file) => file.endsWith('path-containment.test.ts'))).toBe(true);
  });

  it('the bash engine and its policy modules are in place', () => {
    const engine = path.join(ROOT, 'src/shared/bash-restrictions');
    expect(readdirSync(engine)).toContain('engine.ts');
    expect(readdirSync(engine)).toContain('write-zone.ts');
    expect(readdirSync(engine)).toContain('secret-locations.ts');
  });

  it('the engine has its own test coverage', () => {
    const engineTests = sources.filter(
      (file) => file.includes('bash-restrictions') && file.includes('.test.')
    );
    expect(engineTests.length).toBeGreaterThan(0);
  });
});
