/**
 * Who runs Poltergeist, for the privacy policy and terms (required by the TikTok, Meta and Google app reviews).
 * Fill these in before deploying; the pages show a warning while any is missing.
 */
export const LEGAL = {
  /** The legal name of the business that operates Poltergeist. */
  operator: null as string | null,
  /** The country (and state, if relevant) whose law governs the terms. */
  jurisdiction: null as string | null,
  /** Where people send privacy requests and questions. */
  contactEmail: null as string | null,
  /** The date these documents last changed (ISO). */
  updated: '2026-11-24',
  site: 'https://poltergeist.mainichi.digital',
};
export const legalComplete = (): boolean => Boolean(LEGAL.operator && LEGAL.jurisdiction && LEGAL.contactEmail);
