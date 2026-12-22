/** Build an Instagram caption from a title and description. */

const MAX_CHARS = 2200;
const MAX_HASHTAGS = 30;
const MAX_MENTIONS = 20;
/** Letters of any language, so "#hoạt" is one hashtag. */
const WORD = /[\p{L}\p{M}\p{N}_]/u;

/** True when position i in text is at a word start (preceded by whitespace or the string start). */
function atWordStart(text: string, i: number): boolean {
  if (i === 0) return true;
  const c = text[i - 1];
  return c === " " || c === "\t" || c === "\n" || c === "\r";
}

/** Drop hashtags beyond the max-th. URL fragments (not at word start) are skipped. */
function limitHashtags(text: string, max: number): string {
  let count = 0;
  let result = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "#" && atWordStart(text, i)) {
      let j = i + 1;
      while (j < text.length && WORD.test(text[j])) j++;
      if (j > i + 1) {
        count++;
        if (count > max) {
          i = j; // drop #word
          continue;
        }
      }
    }
    result += text[i];
    i++;
  }
  return result;
}

/** Strip @ from @mentions beyond the max-th. Email addresses (@-not-at-word-start) are skipped. */
function limitMentions(text: string, max: number): string {
  let count = 0;
  let result = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "@" && atWordStart(text, i)) {
      let j = i + 1;
      while (j < text.length && WORD.test(text[j])) j++;
      if (j > i + 1) {
        count++;
        if (count > max) {
          result += text.slice(i + 1, j); // keep word, drop @
          i = j;
          continue;
        }
      }
    }
    result += text[i];
    i++;
  }
  return result;
}

/** Truncate to `limit` Unicode code points at a word boundary, appending "...". */
function truncateCodePoints(text: string, limit: number): string {
  const points = [...text]; // handles surrogate pairs correctly
  if (points.length <= limit) return text;

  const target = limit - 3; // "..." is 3 chars
  let cut = target;
  while (cut > 0 && points[cut - 1] !== " " && points[cut - 1] !== "\n" && points[cut - 1] !== "\t") {
    cut--;
  }
  if (cut === 0) cut = target;
  while (cut > 0 && (points[cut - 1] === " " || points[cut - 1] === "\n" || points[cut - 1] === "\t")) {
    cut--;
  }
  return points.slice(0, cut).join("") + "...";
}

/**
 * Build an Instagram caption: title, blank line, description.
 * Enforces 2,200-character, 30-hashtag and 20-@mention limits.
 * Empty description -> just the title.
 */
export function buildCaption(title: string, description: string): string {
  const body = description.trim() ? `${title}\n\n${description}` : title;
  let result = limitHashtags(body, MAX_HASHTAGS);
  result = limitMentions(result, MAX_MENTIONS);
  result = truncateCodePoints(result, MAX_CHARS);
  return result;
}
