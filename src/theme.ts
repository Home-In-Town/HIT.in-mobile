// Central theme — blue brand on white (matches the new blue house logo).
// StyleSheet-based (no NativeWind, which crashes production builds).
//
// Re-skin note: token KEYS are unchanged so every existing screen picks up the
// new values automatically. Only the brand/surface/text/neutral VALUES moved.
// Status families (red/amber/green/blue/cyan/indigo/purple/pink/slate),
// `yellow`, `unitColors` and `verifiedBlue` are left as-is because their
// colours carry meaning (urgency, loan, availability, verified tick, etc.).
//
// Previous (green theme) values for reference:
//   brand #1F4D3A, brandDark #173D2E, brandTint #1F4D3A14, cream #EAF8EE,
//   ink #17233A, night #17233A, night2 #E7F0EA, line #ECE5D8,
//   muted2 #6B7280, amber #D97706.
//
// `night2` stays a LIGHT surface (#EAF0FF, alias of `primaryLight`); call
// sites that drew white text / icons on it were already fixed to use `ink`.

export const colors = {
  brand: '#3155E7', // primary blue (matches the blue house logo)
  brandDark: '#2645C4', // pressed state
  brandTint: '#3155E714', // ~8% blue tint for subtle backgrounds
  brandIn: '#0D9488', // teal: used ONLY for the "In" in the HomeInTown wordmark (see components/BrandName)
  cream: '#F3F6FC', // app background: Cool Blue (was white, before that mint #EAF8EE)
  ink: '#172554', // primary text (deep navy)
  night: '#172554', // deep navy surface
  night2: '#EAF0FF', // primary-light surface (was pale green #E7F0EA)
  primaryLight: '#EAF0FF', // selected states / subtle brand highlights
  bgSurface: '#F8FAFC', // cards and secondary surfaces on the white background
  line: '#E2E8F0', // borders / dividers (was warm #ECE5D8)
  muted: '#8A918C',
  muted2: '#64748B',
  white: '#FFFFFF',

  // status colors (semantically unchanged — colours carry meaning)
  red: '#DC2626',
  redBg: '#FEF2F2',
  redBorder: '#FECACA',
  redText: '#B91C1C',
  amber: '#F59E0B',
  amberNew: '#F59E0B',
  amberBg: '#FFFBEB',
  amberBorder: '#FDE68A',
  amberText: '#B45309',
  blue: '#2563EB',
  blueBg: '#EFF6FF',
  blueBorder: '#BFDBFE',
  blueText: '#1D4ED8',
  // Verified tick everywhere (Lead Match, groups, cards, sheets). Was green
  // (#16A34A / #15803D / #1F4D3A) in different places; the designer's spec is one blue.
  verifiedBlue: '#2563EB',
  green: '#16A34A',
  greenBg: '#F0FDF4',
  greenBorder: '#BBF7D0',
  greenText: '#15803D',
  cyan: '#0891B2',
  cyanBg: '#ECFEFF',
  cyanBorder: '#A5F3FC',
  cyanText: '#0E7490',
  indigo: '#4F46E5',
  indigoBg: '#EEF2FF',
  indigoBorder: '#C7D2FE',
  indigoText: '#4338CA',
  purple: '#9333EA',
  purpleBg: '#FAF5FF',
  purpleBorder: '#E9D5FF',
  purpleText: '#7E22CE',
  pink: '#DB2777',
  pinkBg: '#FDF2F8',
  pinkBorder: '#FBCFE8',
  pinkText: '#BE185D',
  // neutral chip family — cool grey on the white/slate surfaces
  // NOTE: slateBg/slateBorder keep their slightly green-tinted values on purpose:
  // the brief says status families stay untouched. Retint in a later pass if wanted.
  slate: '#6B7280',
  slateBg: '#EEF2EE',
  slateBorder: '#DCE5DE',
  slateText: '#3F4B44',
  yellow: '#EAB308',
};

// WhatsApp brand green for WA CTAs. Kept as a named constant (not `brand`)
// so it never follows app re-skins. Was duplicated as a bare #25D366 hex
// in AiAssistant / LeadDetailView / LeadCourse / PlotDetailSheet.
export const WHATSAPP_GREEN = '#25D366';

// Unit-inventory grid colours (GitHub-contributions style). Booked is a plain
// orange rather than `brand` so a booked cell never reads as a tappable button.
export const unitColors = {
  available: colors.green,
  booked: '#EA580C',
  sold: colors.slate,
  'on-hold': colors.yellow,
} as const;

// Inter family names as registered by useFonts in app/_layout.tsx
// (@expo-google-fonts/inter). Android resolves weight by family name, not by
// fontWeight, so each weight needs its own family; src/lib/fontScale.ts maps a
// style's fontWeight onto these so every <Text> uses Inter. Fonts that set an
// explicit fontFamily (e.g. 'monospace' phone inputs) are left alone.
export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semiBold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  fallback: 'System',
};
export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 24,
  full: 999,
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 24,
};

// Floating bottom navigation pill (dashboard). Lists that scroll behind it add
// FLOAT_NAV_SPACE of bottom padding so their last rows can scroll clear of it
// (pill height + its gap above the system inset + a little breathing room).
export const FLOAT_NAV_HEIGHT = 60;
// The footer is a normal full-width bar now, so lists only need a little air.
export const FLOAT_NAV_SPACE = 24;
