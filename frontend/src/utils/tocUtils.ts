/**
 * Table of Contents (TOC) Numbering Utilities
 */

/**
 * Calculates dynamic hierarchical TOC numbers for Heading 1–6 elements.
 * 
 * Rules:
 * 1. Heading 1 (level 1): Top-level heading ("1", "2", "3", etc.). Resets sub-level count.
 * 2. Heading 2 (level 2): Sub-level heading ("1.1", "1.2", "2.1", etc.).
 * 3. Heading 3–6 (level 3–6): Treated as Heading 2 level for TOC numbering ("1.3", "1.4", etc.),
 *    without creating deeper nesting levels like 1.1.1.
 * 
 * @param {Array<HTMLElement|Object>} headings Array of heading elements or objects containing tagName
 * @returns {Array<string>} Array of calculated TOC number strings corresponding to each heading
 */
/** A heading element, or any object with the same `tagName` ("H1".."H6"). */
export interface HeadingLike {
  tagName?: string;
}

export const calculateTOCNumbers = (headings: HeadingLike[] = []): string[] => {
  let h1Count = 0;
  let h2Count = 0;

  return headings.map((heading) => {
    const tagName = heading && heading.tagName ? heading.tagName.toLowerCase() : 'h1';
    const level = parseInt(tagName.charAt(1), 10) || 1;

    if (level === 1) {
      h1Count += 1;
      h2Count = 0;
      return `${h1Count}`;
    } else {
      if (h1Count === 0) {
        h1Count = 1;
      }
      h2Count += 1;
      return `${h1Count}.${h2Count}`;
    }
  });
};
