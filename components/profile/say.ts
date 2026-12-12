/**
 * A translator opened on one of the profile namespaces, handed to code that is
 * not a component (a save helper, a validator) so the sentence it returns comes
 * from the catalog in the reader's language. `useTranslations("profile.x")`
 * returns one; tests build one with createTranslator.
 */
export type Say = (
  key: string,
  values?: Record<string, string | number>,
) => string;
