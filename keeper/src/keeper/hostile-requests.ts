// The request that crashed the site on 5 Dec 12:10 UTC, plus the usual scanner tricks.
export const HOSTILE = [
  '//%2e%2e%2f%2eenv', '//%2e%2e/%2e%2e/etc/passwd', '//evil.com', '//[::1', '//a:b@', '//%', '//%zz',
  '/%00', '/..%2f..%2f.env', '/../../.env', '/assets/../../server/index.ts', '/%2e%2e/%2e%2e/package.json',
  '/' + 'a'.repeat(9000), '/\u0000', '//\\\\evil', '/.env', '/.git/config', '/wp-login.php', '*', 'http://x/abs',
]
