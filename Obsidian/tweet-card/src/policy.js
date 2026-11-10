'use strict';

// Which link hosts a card may request. Only the web provider requests the host of the link itself (X and GitHub
// cards ask fixed API hosts), so only its links pass through `fetchable`. It refuses anything that could reach this
// device or the local network: other schemes than https, credentials in the URL, a port other than the default, local
// and single-label host names, and private, loopback, link-local, carrier-grade (Tailscale) and multicast addresses.
// requestUrl follows redirects and a public name can resolve to a private address; the README says so.

const LOCAL_NAME = /(^|\.)(localhost|local|lan|internal|home\.arpa)$/i;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function privateIPv4(a, b) {
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

function fetchable(href) {
  let url;
  try { url = new URL(href); } catch (_) { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  // The URL parser writes every IPv4 form (decimal, hex, short) as four decimal parts.
  const ipv4 = IPV4.exec(host);
  if (ipv4) return !privateIPv4(Number(ipv4[1]), Number(ipv4[2]));
  // IPv6 literals: only global unicast (2000::/3); mapped, local and special ranges all start elsewhere.
  if (host.startsWith('[')) return /^\[[23][0-9a-f]{3}:/.test(host);
  return host.includes('.') && !LOCAL_NAME.test(host);
}

module.exports = { fetchable };
