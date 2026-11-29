/**
 * Who runs Poltergeist, for the privacy policy and terms (required by the TikTok, Meta and Google app reviews).
 * Fill these in before deploying; the pages show a warning while any is missing.
 */
export const LEGAL = {
  /** The legal name of the business that operates Poltergeist. */
  operator: 'Mainichi Digital (Furkan Donmez)' as string | null,
  /** The country (and state, if relevant) whose law governs the terms. */
  jurisdiction: 'Belgium' as string | null,
  /** Where people send privacy requests and questions. */
  contactEmail: 'admin@mainichi.digital' as string | null,
  /** Courts for disputes, and the place of business. */
  courts: 'the courts of Limburg, Belgium',
  /** The date these documents last changed (ISO). */
  updated: '2026-11-26',
  site: 'https://poltergeist.mainichi.digital',
};
export const legalComplete = (): boolean => Boolean(LEGAL.operator && LEGAL.jurisdiction && LEGAL.contactEmail);
