import { useColorScheme } from 'react-native';
import { MIN_RESPONDER_TOUCH_DP, resolveFieldScheme } from '@/services/field/responder-logic';
import { hydrateFieldPreferences, useFieldPreferencesStore } from '@/stores/field-preferences.store';

export interface FieldPalette {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  accent: string;
  available: string;
  enRoute: string;
  onScene: string;
  critical: string;
  warning: string;
  onAccent: string;
}

const DARK: FieldPalette = {
  background: '#0f1117',
  surface: '#151922',
  surfaceAlt: '#1c212b',
  border: '#2a3344',
  textPrimary: '#F1F5F9',
  textSecondary: '#94A3B8',
  accent: '#0284c7', // sky-600 dispatcher blue
  available: '#22C55E',
  enRoute: '#EAB308',
  onScene: '#F97316',
  critical: '#EF4444',
  warning: '#F59E0B',
  onAccent: '#FFFFFF',
};

const LIGHT: FieldPalette = {
  background: '#F8FAFC',
  surface: '#FFFFFF',
  surfaceAlt: '#F1F5F9',
  border: '#CBD5E1',
  textPrimary: '#0F172A',
  textSecondary: '#475569',
  accent: '#0369a1',
  available: '#15803D',
  enRoute: '#A16207',
  onScene: '#C2410C',
  critical: '#B91C1C',
  warning: '#B45309',
  onAccent: '#FFFFFF',
};

/** Light/dark per the user's Appearance setting (System / Light / Dark). */
export function useFieldPalette(): FieldPalette {
  hydrateFieldPreferences();
  const preference = useFieldPreferencesStore((s) => s.appearance);
  const system = useColorScheme();
  return resolveFieldScheme(preference, system) === 'light' ? LIGHT : DARK;
}

/** Minimum touch height for primary responder controls (gloved use). */
export const FIELD_TOUCH_HEIGHT = MIN_RESPONDER_TOUCH_DP;

export function statusColor(
  state: 'offered' | 'acknowledged' | 'en_route' | 'on_scene' | 'cleared' | 'declined' | 'cancelled' | 'reassigned',
  p: FieldPalette,
): string {
  switch (state) {
    case 'offered':
      return p.critical;
    case 'acknowledged':
      return p.accent;
    case 'en_route':
      return p.enRoute;
    case 'on_scene':
      return p.onScene;
    case 'cleared':
      return p.available;
    default:
      return p.textSecondary;
  }
}
