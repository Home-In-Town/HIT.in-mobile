// Shared price formatter for map, inventory cards, and project screens.
// No React Native imports — jest-safe like inr.ts.
//
// WHY: PropertiesHome.tsx and mapProperties.ts had identical logic with
// different rounding (1.10 Cr vs 1.1 Cr); now one source.
export function formatPriceCompact(value?: number): string {
  if (!value) return 'Price on request';
  if (value >= 10000000) return `₹${(value / 10000000).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (value >= 100000) return `₹${(value / 100000).toFixed(1).replace(/\.0$/, '')} L`;
  return `₹${value.toLocaleString('en-IN')}`;
}
