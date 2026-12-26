/**
 * Translates English that lives in data rather than in a component (comparison
 * data, the brand palette): the namespace's `data` messages hold the same
 * sentences, and a string is matched to its key by its English. One with no
 * message stays English; a test holds each data set to its messages.
 */
export function fromEnglish(
  english: Record<string, string>,
  t: (key: never, values?: never) => string,
  englishValues: Record<string, string> = {},
  values: Record<string, string> = englishValues,
) {
  const keys = new Map(
    Object.entries(english).map(([key, text]) => [
      text.replace(/\{(\w+)\}/g, (_, name) => englishValues[name]),
      key,
    ]),
  );
  return (text: string): string => {
    const key = keys.get(text);
    return key === undefined ? text : t(key as never, values as never);
  };
}
