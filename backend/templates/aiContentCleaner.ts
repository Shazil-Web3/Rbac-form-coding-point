// Turns template content (HTML, or JSON holding HTML) into plain text for the AI prompt.
// Tags are stripped and the text is cut to 10,000 characters to save tokens.
export const cleanContentForAI = (html: unknown): string => {
  if (!html) return "";
  try {
    // If it's a JSON string, try to parse it first
    let content: any = html;
    if (typeof html === 'string' && (html.trim().startsWith('{') || html.trim().startsWith('['))) {
      try {
        const parsed = JSON.parse(html);
        if (parsed.content) content = parsed.content;
        else if (Array.isArray(parsed)) content = JSON.stringify(parsed);
      } catch (e) {
        // Not JSON or failed to parse, use as is
      }
    }

    // Simple regex to strip HTML tags
    let text = content.replace(/<[^>]*>?/gm, ' ');
    // Remove multiple spaces and newlines
    text = text.replace(/\s+/g, ' ').trim();
    // Limit length to avoid excessive token usage (e.g., first 10k chars)
    return text.substring(0, 10000);
  } catch (err) {
    console.error("Error cleaning content for AI:", err);
    return "";
  }
};
