/** One piece of plain text: either literal text or an http(s) URL to render as a link. */
export type TextSegment = { kind: 'text'; value: string } | { kind: 'url'; value: string };

/** http(s) only — never javascript:, data: or bare domains. Stops at whitespace and `<>"`. */
const URL_RE = /https?:\/\/[^\s<>"]+/gi;

/** Characters that usually end a sentence, not the URL ("…see https://x.com/a."). */
const TRAILING_PUNCT = new Set(['.', ',', ';', ':', '!', '?', "'", '’', '”', '»', '"']);
const CLOSE_TO_OPEN: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

const count = (s: string, ch: string): number => s.split(ch).length - 1;

/**
 * Drops trailing sentence punctuation and unbalanced closing brackets from a matched URL,
 * keeping a balanced one (Wikipedia-style `/Foo_(bar)`).
 */
const trimUrl = (raw: string): string => {
  let url = raw;
  while (url.length) {
    const c = url[url.length - 1];
    const open = CLOSE_TO_OPEN[c];
    if (TRAILING_PUNCT.has(c) || (open && count(url, c) > count(url, open))) {
      url = url.slice(0, -1);
    } else break;
  }
  return url;
};

const isValidUrl = (value: string): boolean => {
  try {
    const u = new URL(value);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.');
  } catch {
    return false;
  }
};

/**
 * Splits plain text into text and URL segments. Linear in the text length; text that has
 * no URL comes back as one segment. Adjacent text segments are merged.
 */
export const linkifySegments = (text: string): TextSegment[] => {
  const out: TextSegment[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const prev = out[out.length - 1];
    if (prev?.kind === 'text') prev.value += value;
    else out.push({ kind: 'text', value });
  };
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const url = trimUrl(m[0]);
    pushText(text.slice(last, start));
    if (isValidUrl(url)) out.push({ kind: 'url', value: url });
    else pushText(url);
    last = start + url.length;
  }
  pushText(text.slice(last));
  return out;
};
