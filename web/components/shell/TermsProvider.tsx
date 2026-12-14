'use client';

import { createContext, useContext } from 'react';
import { CLINIC_TERMS, type Terms } from '../../lib/terms';

/**
 * The signed-in company's own words (entities, statuses, button verbs), from /api/auth/me. Server pages pass them
 * down as props; client components deep in a page read them here, so a word a company renames reaches every screen.
 */
const TermsContext = createContext<Terms>(CLINIC_TERMS);
/** The company's industry key (clinic، sales…), for the examples shown in empty fields. */
const IndustryContext = createContext<string>('clinic');

export function TermsProvider({ terms, industry, children }: { terms: Terms | null | undefined; industry?: string | null; children: React.ReactNode }) {
  return (
    <IndustryContext.Provider value={industry ?? 'clinic'}>
      <TermsContext.Provider value={terms ?? CLINIC_TERMS}>{children}</TermsContext.Provider>
    </IndustryContext.Provider>
  );
}

export const useTerms = () => useContext(TermsContext);
export const useIndustry = () => useContext(IndustryContext);
