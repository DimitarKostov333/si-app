import { compareVersions } from '../lib/version-check';

describe('compareVersions', () => {
  test('equal versions return 0', () => {
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });

  test('older first arg returns -1', () => {
    expect(compareVersions('1.0.0', '1.0.1')).toBe(-1);
    expect(compareVersions('1.4.0', '1.5.0')).toBe(-1);
    expect(compareVersions('0.9.9', '1.0.0')).toBe(-1);
  });

  test('newer first arg returns 1', () => {
    expect(compareVersions('1.0.1', '1.0.0')).toBe(1);
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1);
  });

  test('treats missing trailing parts as 0', () => {
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('1', '1.0.1')).toBe(-1);
    expect(compareVersions('1.0.0.1', '1.0.0')).toBe(1);
  });

  test('treats non-numeric segments as 0', () => {
    expect(compareVersions('1.0.x', '1.0.0')).toBe(0);
    expect(compareVersions('abc', '0.0.0')).toBe(0);
  });
});
