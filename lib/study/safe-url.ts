import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

type ResolvedAddress = { address: string; family: number };

function isPublicIpv4(address: string): boolean {
  const octets = address.split('.').map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b, c] = octets;
  if (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 52 && c === 193) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  ) {
    return false;
  }
  return true;
}

export function isPublicAddress(address: string): boolean {
  const ip = address.split('%')[0].toLowerCase();
  const family = isIP(ip);
  if (family === 4) return isPublicIpv4(ip);
  if (family !== 6) return false;

  const groups = ip.split('::');
  const left = groups[0] ? groups[0].split(':') : [];
  const right = groups.length > 1 && groups[1] ? groups[1].split(':') : [];
  const expanded = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  const secondGroup = parseInt(expanded[1] ?? '', 16);
  const thirdGroup = parseInt(expanded[2] ?? '', 16);

  return (
    /^2[0-9a-f]{3}:/i.test(ip) &&
    !ip.startsWith('2001:db8:') &&
    !ip.startsWith('2001:10:') &&
    !ip.startsWith('2001:2:') &&
    !ip.startsWith('2001:20:') &&
    !ip.startsWith('2002:') &&
    !ip.startsWith('3fff:') &&
    !(expanded[0] === '2001' && secondGroup === 0 && thirdGroup <= 1)
  );
}

async function resolvePublicAddress(hostname: string): Promise<ResolvedAddress> {
  const host = hostname.replace(/^\[|\]$/g, '');
  const literalFamily = isIP(host);
  if (literalFamily) {
    if (!isPublicAddress(host)) throw new Error('Private or reserved network addresses are not allowed.');
    return { address: host, family: literalFamily };
  }

  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.includes('%')
  ) {
    throw new Error('Private or local network addresses are not allowed.');
  }

  const addresses = await lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error('The URL host does not resolve exclusively to public addresses.');
  }
  return addresses[0];
}

async function requestText(url: URL, maxBytes: number): Promise<{ status: number; body: string; location?: string }> {
  const address = await resolvePublicAddress(url.hostname);
  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    const request = transport(
      url,
      {
        method: 'GET',
        agent: false,
        maxHeaderSize: 16_384,
        headers: {
          Accept: 'text/html,application/xhtml+xml,text/plain',
          'Accept-Encoding': 'identity',
          'User-Agent': 'QuizForgeBot/1.0',
        },
        lookup: (_hostname, _options, callback) => {
          callback(null, address.address, address.family);
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        const chunks: Buffer[] = [];
        let size = 0;

        response.on('data', (chunk: Buffer | string) => {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          size += buffer.length;
          if (size > maxBytes) {
            request.destroy(new Error('The page is larger than the allowed import size.'));
            return;
          }
          chunks.push(buffer);
        });
        response.on('end', () => {
          resolve({ status, body: Buffer.concat(chunks).toString('utf8'), location });
        });
        response.on('error', reject);
      }
    );

    request.setTimeout(20_000, () => request.destroy(new Error('The page took too long to load.')));
    request.on('error', reject);
    request.end();
  });
}

export async function fetchPublicUrlText(rawUrl: string, maxBytes = 2_000_000): Promise<string> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Please enter a valid URL.');
  }

  for (let redirect = 0; redirect <= 3; redirect += 1) {
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error('Only http and https URLs are supported.');
    }
    const expectedPort = url.protocol === 'https:' ? '443' : '80';
    if (url.username || url.password || (url.port && url.port !== expectedPort)) {
      throw new Error('URLs with credentials or non-standard ports are not supported.');
    }

    const response = await requestText(url, maxBytes);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (!response.location || redirect === 3) {
        throw new Error('The page redirected too many times.');
      }
      url = new URL(response.location, url);
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Could not load the page (HTTP ${response.status}).`);
    }

    return response.body;
  }

  throw new Error('The page redirected too many times.');
}
