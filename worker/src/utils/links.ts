const SCHEME_LINK = /https?:\/\/\S+/i;
const HOST_OR_EMAIL_RUN = /[\p{L}\p{N}\p{M}_.@+-]+/gu;
const HOST_LABEL = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}-]*$/u;
const ENDINGS_RECOGNISED_ALONE = new Set(['com', 'net', 'org', 'io', 'co', 'edu', 'gov']);
const ENDINGS_RECOGNISED_BEFORE_PATH = new Set([
  'info', 'biz', 'app', 'dev', 'shop', 'store', 'link', 'site', 'online', 'page', 'xyz', 'ink',
]);

export function containsLink(text: string): boolean {
  if (SCHEME_LINK.test(text)) return true;
  for (const match of text.matchAll(HOST_OR_EMAIL_RUN)) {
    const run = match[0];
    if (run.includes('@')) continue;
    const followedByPath = text[match.index + run.length] === '/';
    const hosts = run.split(/\.{2,}/);
    if (hosts.some((host, index) => isLinkHost(host, followedByPath && index === hosts.length - 1))) return true;
  }
  return false;
}

function isLinkHost(host: string, followedByPath: boolean): boolean {
  const labels = host.replace(/^[-_+.]/, '').split('.');
  if (labels[0].toLowerCase() === 'www' && HOST_LABEL.test(labels[1] ?? '')) return true;
  const hasRecognisedEnding = labels.some((label, index) => index > 0
    && ENDINGS_RECOGNISED_ALONE.has(label.toLowerCase()) && HOST_LABEL.test(labels[index - 1]));
  return hasRecognisedEnding || (followedByPath && isHostBeforePath(labels));
}

function isHostBeforePath(labels: string[]): boolean {
  if (labels.length < 2) return false;
  const name = labels[labels.length - 2];
  const ending = labels[labels.length - 1];
  const isDottedAbbreviation = labels.length > 2 && name.length === 1;
  const startsNewSentence = ending !== ending.toLowerCase() && name !== name.toUpperCase();
  if (!HOST_LABEL.test(name) || isDottedAbbreviation || startsNewSentence) return false;
  return /^[a-z]{2}$/i.test(ending) || ENDINGS_RECOGNISED_BEFORE_PATH.has(ending.toLowerCase());
}
