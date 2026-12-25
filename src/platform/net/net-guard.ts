import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export type GuardErrorCode = "address_not_allowed" | "host_not_found";

export class GuardError extends Error {
  constructor(readonly code: GuardErrorCode) {
    super(code);
  }
}

// Everything that is not public unicast: private, loopback, link-local, CGNAT, documentation, multicast, reserved,
// and IPv6 forms that embed or translate IPv4 (mapped, translated, compatible, NAT64, 6to4, Teredo).
const isBlocked = insideOf([
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
  "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15",
  "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
  "::/96", "::ffff:0:0/96", "::ffff:0:0:0/96", "64:ff9b::/96", "64:ff9b:1::/48", "fec0::/10", "100::/64", "2001::/32", "2001:db8::/32",
  "2002::/16", "fc00::/7", "fe80::/10", "ff00::/8",
]);

export const isAddress = (text: string) => isIP(text) !== 0;
export const isBlockedAddress = (address: string) => !isAddress(address) || isBlocked(address);

/** Whether an address lies in one of the networks ("192.0.2.0/24"). */
export function insideOf(networks: readonly string[]): (address: string) => boolean {
  // Separate lists: a BlockList matches IPv4 addresses against IPv4-mapped IPv6 rules, so mixing them blocks every IPv4.
  const lists = { 4: new BlockList(), 6: new BlockList() };
  for (const one of networks) {
    const [network, prefix] = one.split("/");
    const family = isIP(network);
    if (family === 4 || family === 6) lists[family].addSubnet(network, Number(prefix), `ipv${family}`);
  }
  return (address) => {
    const family = isIP(address);
    return (family === 4 || family === 6) && lists[family].check(address, `ipv${family}`);
  };
}

/** A DNS host name as members type it (lower case). */
export const HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * Resolves a host a person typed and returns the address to connect to. Refuses the host if any of its addresses is not public,
 * and the caller connects to the returned address (not the name), so a second DNS answer cannot redirect the socket.
 */
export async function resolvePublicHost(host: string, resolve = lookup): Promise<string> {
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new GuardError("address_not_allowed");
    return host;
  }
  let addresses: { address: string }[];
  try {
    addresses = await resolve(host, { all: true, verbatim: true });
  } catch {
    throw new GuardError("host_not_found");
  }
  if (addresses.length === 0) throw new GuardError("host_not_found");
  if (addresses.some(({ address }) => isBlockedAddress(address))) throw new GuardError("address_not_allowed");
  return addresses[0].address;
}
