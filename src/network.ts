import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import { UserFacingError } from "./errors.js";

const PRIVATE_IPV4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^224\./,
  /^24[0-9]\./,
  /^25[0-5]\./,
];

const PRIVATE_IPV6 = [
  /^::$/i,
  /^::1$/i,
  /^fe[89ab][0-9a-f]:/i,
  /^f[cd][0-9a-f]{2}:/i,
  /^ff[0-9a-f]{2}:/i,
];

export function isPrivateIp(address: string): boolean {
  if (isIP(address) === 4) return PRIVATE_IPV4.some((pattern) => pattern.test(address));
  if (isIP(address) === 6) {
    const mappedIpv4 = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
    if (mappedIpv4) return isPrivateIp(mappedIpv4);
    return PRIVATE_IPV6.some((pattern) => pattern.test(address));
  }
  return false;
}

export function parseHttpUrl(input: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new UserFacingError(`Invalid URL: ${input}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UserFacingError("Only http:// and https:// URLs are supported.");
  }

  if (parsed.username || parsed.password) {
    throw new UserFacingError("URLs containing embedded credentials are not supported.");
  }

  return parsed;
}

function isLocalHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, "");
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized === "metadata.google.internal"
  );
}

export async function assertUrlAllowed(
  input: string,
  allowPrivateNetwork: boolean,
): Promise<URL> {
  const parsed = parseHttpUrl(input);
  if (allowPrivateNetwork) return parsed;

  if (isLocalHostname(parsed.hostname) || isPrivateIp(parsed.hostname)) {
    throw new UserFacingError(
      "Private-network and localhost URLs are blocked by default. Set allowPrivateNetwork to true only for a trusted local site.",
    );
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(parsed.hostname, { all: true, verbatim: true });
  } catch (error) {
    throw new UserFacingError(
      `Could not resolve ${parsed.hostname}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateIp(address))) {
    throw new UserFacingError(
      `Blocked ${parsed.hostname} because it resolves to a private or reserved network address.`,
    );
  }

  return parsed;
}

export function isNonNetworkBrowserUrl(input: string): boolean {
  return (
    input === "about:blank" ||
    input.startsWith("data:") ||
    input.startsWith("blob:")
  );
}
