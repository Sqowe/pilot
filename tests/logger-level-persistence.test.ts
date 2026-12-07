import { describe, expect, it } from 'vitest';
import { closeLogFile, getLogFilePath, shouldPersistLogLevel } from '../src/main/utils/logger';

describe('shouldPersistLogLevel', () => {
  it('keeps info logs behind the detailed log toggle', () => {
    expect(shouldPersistLogLevel('INFO', true)).toBe(true);
    expect(shouldPersistLogLevel('INFO', false)).toBe(false);
  });

  it('always preserves warning and error logs', () => {
    expect(shouldPersistLogLevel('WARN', true)).toBe(true);
    expect(shouldPersistLogLevel('WARN', false)).toBe(true);
    expect(shouldPersistLogLevel('ERROR', true)).toBe(true);
    expect(shouldPersistLogLevel('ERROR', false)).toBe(true);
  });

  it('always preserves audit logs — permission prompts and their answers', () => {
    expect(shouldPersistLogLevel('AUDIT', true)).toBe(true);
    expect(shouldPersistLogLevel('AUDIT', false)).toBe(true);
  });

  it('always preserves cost logs — paid requests the chat does not show', () => {
    expect(shouldPersistLogLevel('COST', true)).toBe(true);
    expect(shouldPersistLogLevel('COST', false)).toBe(true);
  });

  it('does not initialize a log file when only reading the current path', () => {
    closeLogFile();
    expect(getLogFilePath()).toBeNull();
  });
});
