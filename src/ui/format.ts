// Small text helpers shared by the UI.

/** "$70,000" */
export function money(n: number): string {
  const v = Math.floor(Math.abs(n)).toLocaleString('en-US');
  return `${n < 0 ? '-' : ''}$${v}`;
}

/** "$20k", "$8.5k", "$500" */
export function short(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a < 1000) return `${sign}$${Math.round(a)}`;
  const k = Math.round(a / 100) / 10;
  return `${sign}$${k}k`;
}

/** "+6", "-12", "0" */
export function signed(n: number): string {
  const r = Math.round(n);
  return r > 0 ? `+${r}` : String(r);
}

export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
