// TEMPORARY (vc9 diagnostic): records where the login flow stops so onLogin can
// show it in an Alert. Remove once the login bounce is fixed.
//
// Why an Alert and not just console: release builds on this phone show no
// ReactNativeJS lines in logcat, so console.warn alone told us nothing in vc8.
// Rule: only booleans, lengths, hosts, status codes, key names and error
// messages go through here. Never a token, MPIN or full phone number.
const lines: string[] = [];
let t0 = Date.now();

export const loginDebug = {
  reset() {
    lines.length = 0;
    t0 = Date.now();
  },
  log(msg: string) {
    const line = `+${Date.now() - t0}ms ${msg}`;
    lines.push(line);
    console.warn('[loginDebug]', line);
  },
  text(): string {
    return lines.join('\n');
  },
};

export const hostOf = (url: string): string => {
  const m = /^[a-z]+:\/\/([^/]+)/i.exec(url || '');
  return m ? m[1] : 'unparsed';
};
