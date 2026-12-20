import { describe, expect, it } from 'vitest';
import { checkCredential, classifyCredential, routeGroupFor } from '../../../src/auth/domain/credential-kind.js';

describe('classifyCredential', () => {
  it.each([
    [true, false, 'session_cookie'],
    [false, true, 'bearer'],
    [true, true, 'both'],
    [false, false, 'none'],
  ] as const)('cookie=%s bearer=%s is %s', (hasSessionCookie, hasBearer, kind) => {
    expect(classifyCredential({ hasSessionCookie, hasBearer })).toBe(kind);
  });
});

describe('routeGroupFor', () => {
  it.each([
    ['/api/mcp/placeholder', 'mcp'],
    ['/API/MCP/placeholder', 'mcp'],
    ['/api/mcp', 'mcp'],
    ['/api/mcpx/placeholder', 'browser'],
    ['/api/v1/placeholder', 'browser'],
    ['/api/auth/session', 'browser'],
  ] as const)('%s belongs to %s', (path, group) => {
    expect(routeGroupFor(path)).toBe(group);
  });
});

describe('checkCredential', () => {
  it.each([
    ['browser', 'session_cookie', 'accepted'],
    ['browser', 'bearer', 'wrong_kind'],
    ['browser', 'both', 'wrong_kind'],
    ['browser', 'none', 'missing'],
    ['mcp', 'bearer', 'accepted'],
    ['mcp', 'session_cookie', 'wrong_kind'],
    ['mcp', 'both', 'wrong_kind'],
    ['mcp', 'none', 'missing'],
  ] as const)('%s route with %s is %s', (group, kind, result) => {
    expect(checkCredential(group, kind)).toBe(result);
  });
});
