import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { compileModules } from '@inkwing/compiler';
import { runArtifact } from '@inkwing/engine/vm/s9ke/function-fixture.mjs';
import { packages, round16Binding } from '../examples/advanced/round16.mjs';

const build = (source, hardwareLoop) => compileModules({ file: 'round16.ts', source }, {
  packages, nativeFunctions: [round16Binding({ hardwareLoop })],
  loadModule: () => { throw Error('unexpected relative import'); },
});
const expected = (value, addend, mask) => {
  for (let i = 0; i < 8; i++) {
    value = (value + addend) & 65535;
    for (let j = 0; j < 3; j++) value = (value * 2) % 65536 + (value >= 32768 ? 1 : 0);
    value ^= mask;
  }
  return value;
};

test('explicit TS round function: DO0 saves nine guest instructions with identical results', async () => {
  const sample = await readFile(new URL('../examples/advanced/round16.ts', import.meta.url), 'utf8');
  for (const [value, addend, mask] of [[0x1234, 0x1357, 0xa5a5], [0xffff, 1, 0], [0x8000, 0, 0],
    [0, 0, 0], [0x7fff, 0x8001, 0xffff]]) {
    const source = sample.replace('0x1234, 0x1357, 0xa5a5', [value, addend, mask].join(', '));
    const [loop, branch] = await Promise.all([true, false].map(async hardwareLoop => {
      const artifact = build(source, hardwareLoop);
      const execution = await runArtifact(artifact);
      assert.equal(execution.value, expected(value, addend, mask));
      return execution;
    }));
    assert.equal(branch.instructions - loop.instructions, 9);
    if (process.env.INKWING_SHOW_ROUND_COUNTS) console.log({ value, loop: loop.instructions, branch: branch.instructions });
  }
});

test('word-kernel package must be explicitly bound', async () => {
  const source = await readFile(new URL('../examples/advanced/round16.ts', import.meta.url), 'utf8');
  assert.throws(() => compileModules({ file: 'round16.ts', source }, {
    packages, loadModule: () => { throw Error('unexpected relative import'); },
  }), /no enabled native contract/);
});
