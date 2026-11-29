import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { parseAppearancePreference, type AppearancePreference } from '../services/field/responder-logic';

const APPEARANCE_KEY = 'rc_field_appearance';

interface FieldPreferencesState {
  appearance: AppearancePreference;
  /** Incremented to request an immediate lock ("Lock now"). FieldLockGate listens. */
  lockNonce: number;
  setAppearance: (value: AppearancePreference) => Promise<void>;
  requestLockNow: () => void;
  hydrate: () => Promise<void>;
}

export const useFieldPreferencesStore = create<FieldPreferencesState>((set) => ({
  appearance: 'system',
  lockNonce: 0,

  setAppearance: async (value) => {
    set({ appearance: value });
    try {
      await AsyncStorage.setItem(APPEARANCE_KEY, value);
    } catch {
      // preference still applies for this session
    }
  },

  requestLockNow: () => set((s) => ({ lockNonce: s.lockNonce + 1 })),

  hydrate: async () => {
    try {
      const raw = await AsyncStorage.getItem(APPEARANCE_KEY);
      set({ appearance: parseAppearancePreference(raw) });
    } catch {
      // keep default
    }
  },
}));

let hydrated = false;
/** Idempotent; call from any field surface. */
export function hydrateFieldPreferences(): void {
  if (hydrated) return;
  hydrated = true;
  void useFieldPreferencesStore.getState().hydrate();
}
