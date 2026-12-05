import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

delete process.env.ANTHROPIC_API_KEY;
delete process.env.AGENTMAIL_API_KEY;
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'rukka-test-'));

const { config } = await import('../src/config.ts');

/** Point the store at an empty directory; call from beforeEach. */
export function freshData() {
  config.dataDir = mkdtempSync(join(tmpdir(), 'rukka-test-'));
}

export { config };
