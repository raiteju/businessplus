import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { getItem, setItem } from '@/lib/storage';

export type SelectedCity = {
  slug: string;
  name: string;
  countryCode: string;
};

/** Same default as the website (DEFAULT_CITY_SLUG). */
const DEFAULT_CITY: SelectedCity = { slug: 'dubai', name: 'Dubai', countryCode: 'AE' };
const STORAGE_KEY = 'bp.city';

type CityContextValue = {
  city: SelectedCity;
  setCity: (city: SelectedCity) => void;
};

const CityContext = createContext<CityContextValue | null>(null);

/** The city the user browses services in. Saved on the device, like the website's city cookie. */
export function CityProvider({ children }: { children: ReactNode }) {
  const [city, setCityState] = useState<SelectedCity>(DEFAULT_CITY);

  useEffect(() => {
    void getItem(STORAGE_KEY).then((raw) => {
      if (!raw) return;
      try {
        const saved = JSON.parse(raw) as Partial<SelectedCity>;
        if (saved.slug && saved.name && saved.countryCode) {
          setCityState({ slug: saved.slug, name: saved.name, countryCode: saved.countryCode });
        }
      } catch {
        // Ignore a corrupt value and keep the default.
      }
    });
  }, []);

  const setCity = useCallback((next: SelectedCity) => {
    setCityState(next);
    void setItem(STORAGE_KEY, JSON.stringify(next));
  }, []);

  const value = useMemo(() => ({ city, setCity }), [city, setCity]);
  return <CityContext.Provider value={value}>{children}</CityContext.Provider>;
}

export function useCity(): CityContextValue {
  const value = useContext(CityContext);
  if (!value) throw new Error('useCity must be used inside <CityProvider>');
  return value;
}
