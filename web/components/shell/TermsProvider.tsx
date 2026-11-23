'use client';

import { createContext, useContext } from 'react';
import { CLINIC_TERMS, type Terms } from '../../lib/terms';

/**
 * The signed-in company's own words (entities, statuses, button verbs), from /api/auth/me. Server pages pass them
 * down as props; client components deep in a page read them here, so a word a company renames reaches every screen.
 */
const TermsContext = createContext<Terms>(CLINIC_TERMS);

export function TermsProvider({ terms, children }: { terms: Terms | null | undefined; children: React.ReactNode }) {
  return <TermsContext.Provider value={terms ?? CLINIC_TERMS}>{children}</TermsContext.Provider>;
}

export const useTerms = () => useContext(TermsContext);
