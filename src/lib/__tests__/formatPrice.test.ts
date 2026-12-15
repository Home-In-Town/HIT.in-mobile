// BUG-28: shared formatPriceCompact replaces the duplicate formatters in
// PropertiesHome.tsx and mapProperties.ts (which rounded differently).
import { formatPriceCompact } from '../formatPrice';

describe('formatPriceCompact', () => {
  it('undefined and 0 → "Price on request"', () => {
    expect(formatPriceCompact(undefined)).toBe('Price on request');
    expect(formatPriceCompact(0)).toBe('Price on request');
  });

  it('1 Cr (10000000)', () => {
    expect(formatPriceCompact(10000000)).toBe('₹1 Cr');
  });

  it('1.10 Cr — trailing zero pair removed but non-zero digits kept', () => {
    expect(formatPriceCompact(11000000)).toBe('₹1.1 Cr');
  });

  it('1.57 Cr', () => {
    expect(formatPriceCompact(15700000)).toBe('₹1.57 Cr');
  });

  it('1.5 L (150000)', () => {
    expect(formatPriceCompact(150000)).toBe('₹1.5 L');
  });

  it('12.5 L (1250000)', () => {
    expect(formatPriceCompact(1250000)).toBe('₹12.5 L');
  });

  it('whole lakh value — no ".0"', () => {
    expect(formatPriceCompact(500000)).toBe('₹5 L');
  });

  it('plain rupees (below 1 L)', () => {
    expect(formatPriceCompact(50000)).toBe('₹50,000');
  });
});
