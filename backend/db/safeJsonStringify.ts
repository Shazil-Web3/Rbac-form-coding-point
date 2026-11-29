// Makes sure a value is saved as valid JSON text: text that already is JSON is kept as it is,
// other text is wrapped as a JSON string, objects/arrays/numbers/booleans are stringified, null/undefined become null.
export function safeJsonStringify(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    try {
      JSON.parse(value);
      return value; // It is already a valid JSON string
    } catch (e) {
      return JSON.stringify(value); // Wrap it as a valid JSON string
    }
  }
  return JSON.stringify(value); // Objects, arrays, numbers, booleans
}
