export const T = {
  bg: '#0E1116',
  bg2: '#171B23',
  card: '#1B2029',
  card2: '#252B36',
  line: 'rgba(255,255,255,0.08)',

  ink: '#F4F6FA',
  dim: 'rgba(244,246,250,0.6)',
  dimmer: 'rgba(244,246,250,0.36)',

  orange: '#FF7849',
  magenta: '#FF6BB5',
  lime: '#7AE582',
  cyan: '#5CC8E0',
  gold: '#F2C94C',
  red: '#FF6B6B',
} as const;

export function alpha(hex: string, a: number): string {
  if (!hex.startsWith('#') || hex.length !== 7) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${a})`;
}
