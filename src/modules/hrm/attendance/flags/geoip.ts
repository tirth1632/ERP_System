import { haversineDistanceMeters } from "@/modules/hrm/services/geofence.service";

export interface OfflineGeoIpRecord {
  ip: string;
  city: string | null;
  region: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  isDatacenterOrVpn: boolean;
  providerLabel: string;
}

interface CidrEntry {
  networkInt: number;
  maskInt: number;
  city: string | null;
  region: string | null;
  country: string;
  latitude: number | null;
  longitude: number | null;
  isDatacenterOrVpn: boolean;
  providerLabel: string;
}

function ipv4ToInt(ip: string): number | null {
  const clean = ip.trim().replace(/^::ffff:/, "");
  const parts = clean.split(".");
  if (parts.length !== 4) return null;
  let val = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    val = ((val << 8) | n) >>> 0;
  }
  return val;
}

function compileCidr(
  cidr: string,
  city: string | null,
  region: string | null,
  country: string,
  latitude: number | null,
  longitude: number | null,
  isDatacenterOrVpn: boolean,
  providerLabel: string
): CidrEntry {
  const [base, prefixStr] = cidr.split("/");
  const prefix = Number(prefixStr);
  const baseInt = ipv4ToInt(base) ?? 0;
  const maskInt = prefix === 0 ? 0 : (~((1 << (32 - prefix)) - 1) >>> 0);
  return {
    networkInt: (baseInt & maskInt) >>> 0,
    maskInt,
    city,
    region,
    country,
    latitude,
    longitude,
    isDatacenterOrVpn,
    providerLabel,
  };
}

/**
 * Offline GeoIP & known VPN/datacenter CIDR table.
 * Compatible with dropping in MaxMind GeoLite2 lookups when an MMDB reader is attached.
 */
const OFFLINE_GEOIP_TABLE: CidrEntry[] = [
  // Well-known public cloud / VPN / datacenter IPv4 ranges (representative prefixes)
  compileCidr("3.0.0.0/8", "Cloud Region", "AWS", "US", 39.0438, -77.4874, true, "AWS Cloud / VPN"),
  compileCidr("13.232.0.0/14", "Mumbai", "Maharashtra", "IN", 19.076, 72.8777, true, "AWS Mumbai Datacenter"),
  compileCidr("34.64.0.0/10", "Cloud Region", "GCP", "US", 37.751, -97.822, true, "Google Cloud / VPN"),
  compileCidr("52.0.0.0/11", "Cloud Region", "AWS", "US", 39.0438, -77.4874, true, "AWS Datacenter"),
  compileCidr("104.16.0.0/12", "San Francisco", "California", "US", 37.7749, -122.4194, true, "Cloudflare WARP / Proxy"),
  compileCidr("185.220.100.0/22", "Exit Relay", "Tor/VPN", "DE", 50.1109, 8.6821, true, "Known VPN / Tor Exit"),
  compileCidr("198.51.100.0/24", "VPN Lab", "Datacenter", "US", 40.7128, -74.006, true, "Test Datacenter / VPN Range"),

  // Major Indian ISP / Carrier regional blocks (offline baseline)
  compileCidr("49.32.0.0/14", "Ahmedabad", "Gujarat", "IN", 23.0225, 72.5714, false, "Jio Gujarat Carrier"),
  compileCidr("106.200.0.0/13", "Ahmedabad", "Gujarat", "IN", 23.0225, 72.5714, false, "Airtel Gujarat Carrier"),
  compileCidr("103.240.0.0/14", "Surat", "Gujarat", "IN", 21.1702, 72.8311, false, "Gujarat Broadband"),
  compileCidr("117.192.0.0/11", "Mumbai", "Maharashtra", "IN", 19.076, 72.8777, false, "BSNL West Carrier"),
  compileCidr("122.160.0.0/12", "New Delhi", "Delhi", "IN", 28.6139, 77.209, false, "Airtel North Carrier"),
  compileCidr("27.56.0.0/14", "Bengaluru", "Karnataka", "IN", 12.9716, 77.5946, false, "South Carrier"),
];

export interface GeoIpProvider {
  lookup(ip: string): OfflineGeoIpRecord | null;
}

class BuiltInOfflineGeoIpProvider implements GeoIpProvider {
  lookup(ip: string): OfflineGeoIpRecord | null {
    const clean = ip.trim().replace(/^::ffff:/, "");
    if (
      !clean ||
      clean === "::1" ||
      clean === "127.0.0.1" ||
      clean.startsWith("10.") ||
      clean.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)
    ) {
      return null; // Localhost / private LAN cannot be geolocated
    }

    const ipInt = ipv4ToInt(clean);
    if (ipInt === null) return null;

    for (const entry of OFFLINE_GEOIP_TABLE) {
      if (((ipInt & entry.maskInt) >>> 0) === entry.networkInt) {
        return {
          ip: clean,
          city: entry.city,
          region: entry.region,
          country: entry.country,
          latitude: entry.latitude,
          longitude: entry.longitude,
          isDatacenterOrVpn: entry.isDatacenterOrVpn,
          providerLabel: entry.providerLabel,
        };
      }
    }
    return null;
  }
}

let activeGeoIpProvider: GeoIpProvider = new BuiltInOfflineGeoIpProvider();

export function setOfflineGeoIpProvider(provider: GeoIpProvider) {
  activeGeoIpProvider = provider;
}

export function lookupOfflineGeoIp(ip?: string | null): OfflineGeoIpRecord | null {
  if (!ip) return null;
  return activeGeoIpProvider.lookup(ip);
}

export function distanceKmBetweenIpAndGps(
  geo: OfflineGeoIpRecord,
  lat: number,
  lng: number
): number | null {
  if (geo.latitude === null || geo.longitude === null) return null;
  return Number((haversineDistanceMeters(geo.latitude, geo.longitude, lat, lng) / 1000).toFixed(1));
}
