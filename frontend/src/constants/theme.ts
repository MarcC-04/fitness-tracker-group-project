export const colors = {
  background: '#f1f5fa',
  surface: '#ffffff',
  inputSurface: '#fcfdff',
  surfaceMuted: '#eaf2fb',
  softBorder: '#cbdcef',
  text: '#152338',
  muted: '#566b82',
  primary: '#246ba7',
  primaryText: '#ffffff',
  accent: '#61a8e8',
  navy: '#10243d',
  navySurface: '#18395c',
  onDark: '#ffffff',
  onDarkMuted: '#c9daec',
  onDarkBorder: '#426485',
  onDarkBadge: '#2a5077',
  border: '#dce5f0',
  success: '#23704c',
  successSurface: '#e5f4ed',
  warning: '#80511b',
  error: '#b3261e',
  errorSurface: '#fff0ef',
  errorBorder: '#edc7c4',
  errorDark: '#713940',
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radii = { control: 10, card: 18, pill: 999 };
export const typography = {
  title: { fontSize: 32, lineHeight: 40, fontWeight: '700' as const, letterSpacing: -0.5 },
  section: { fontSize: 20, lineHeight: 28, fontWeight: '700' as const, letterSpacing: -0.3 },
  body: { fontSize: 14, lineHeight: 22 },
  caption: { fontSize: 12, lineHeight: 18 },
  eyebrow: { fontSize: 11, lineHeight: 18, fontWeight: '700' as const, letterSpacing: 1.5 },
};

export const surfaces = {
  page: { width: '100%', maxWidth: 1440, alignSelf: 'center', padding: spacing.xxl, paddingBottom: 40, gap: spacing.xl },
  card: { backgroundColor: colors.surface, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border,
    padding: spacing.xl, gap: spacing.lg, minWidth: 0, boxShadow: '0 4px 18px rgba(16, 36, 61, 0.06)' },
  hero: { backgroundColor: colors.navy, borderRadius: radii.card, padding: spacing.xxl,
    borderWidth: 1, borderColor: colors.navySurface, gap: spacing.xl },
} as const;
