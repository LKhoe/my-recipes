// Content-Security-Policy, sent as Report-Only first: the browser logs violations to the console
// without blocking anything. Once a pass through the app shows none, switch the header name in
// proxy.ts to "Content-Security-Policy".
//
// Scripts need the per-request nonce (Next.js stamps it on its own inline scripts when the request
// carries the policy); 'strict-dynamic' lets those scripts load their chunks. Dev mode needs eval
// for React's debugging tools.
export function buildCsp(nonce: string, isDev: boolean): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // React and Tailwind emit style attributes; nonces do not cover those.
    "style-src 'self' 'unsafe-inline'",
    // Recipe photos come from our own bucket (served through the app) and from the YouTube thumbnails.
    "img-src 'self' data: blob: https://i.ytimg.com",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return directives.join("; ");
}

export function newNonce(): string {
  return btoa(crypto.randomUUID());
}
