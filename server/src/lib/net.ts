import dns from 'node:dns/promises';
import net from 'node:net';
import { AppError } from './errors';
import { config } from '../config';

function isPrivateIPv4(address: string): boolean {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIPv6(address: string): boolean {
  const value = address.toLowerCase();
  if (value === '::' || value === '::1') return true;
  if (value.startsWith('fc') || value.startsWith('fd')) return true;
  if (value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb')) {
    return true;
  }
  if (value.startsWith('::ffff:')) {
    return isPrivateIPv4(value.slice('::ffff:'.length));
  }
  return false;
}

function isPrivateAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return isPrivateIPv4(address);
  if (family === 6) return isPrivateIPv6(address);
  return true;
}

/**
 * Guards direct-URL imports against SSRF. Platform URLs (YouTube/Kick) are not
 * routed through this check because they are resolved through their own adapters.
 */
export async function assertSafeMediaUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError(400, 'INVALID_URL', 'That media URL is not valid.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError(400, 'INVALID_URL', 'Only http:// and https:// media URLs are supported.');
  }
  if (url.username || url.password) {
    throw new AppError(400, 'INVALID_URL', 'Media URLs with embedded credentials are not allowed.');
  }
  if (config.allowPrivateMediaUrls) return url;

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new AppError(
      400,
      'PRIVATE_URL_BLOCKED',
      'Private network URLs are blocked in this deployment.',
      'Set ALLOW_PRIVATE_MEDIA_URLS=true if you intentionally clip from a trusted local source.',
    );
  }

  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname)) {
      throw new AppError(
        400,
        'PRIVATE_URL_BLOCKED',
        'Private network URLs are blocked in this deployment.',
        'Set ALLOW_PRIVATE_MEDIA_URLS=true only if you trust every user of this server.',
      );
    }
    return url;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new AppError(400, 'HOST_UNREACHABLE', 'Could not resolve the media hostname.');
  }
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new AppError(
      400,
      'PRIVATE_URL_BLOCKED',
      'That hostname resolves to a private network address.',
      'Public deployments should keep ALLOW_PRIVATE_MEDIA_URLS=false.',
    );
  }
  return url;
}
