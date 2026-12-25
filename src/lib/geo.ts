import { AppError } from "./errors";

interface Area {
  name: string;
  lat: number;
  lng: number;
}

/** Delivery areas users can pick. The first one is the default for a city. */
export const CITIES: Record<string, Area[]> = {
  Bengaluru: [
    { name: "MG Road", lat: 12.9756, lng: 77.605 },
    { name: "Koramangala", lat: 12.9352, lng: 77.6245 },
    { name: "Indiranagar", lat: 12.9784, lng: 77.6408 },
    { name: "Malleshwaram", lat: 13.0035, lng: 77.571 },
  ],
  Mumbai: [
    { name: "Bandra Kurla Complex", lat: 19.0662, lng: 72.8676 },
    { name: "Andheri East", lat: 19.1155, lng: 72.8727 },
    { name: "Chembur", lat: 19.0522, lng: 72.9005 },
    { name: "Dadar", lat: 19.0178, lng: 72.8478 },
  ],
  Delhi: [
    { name: "Connaught Place", lat: 28.6315, lng: 77.2167 },
    { name: "Karol Bagh", lat: 28.6519, lng: 77.1909 },
    { name: "Lajpat Nagar", lat: 28.5677, lng: 77.2433 },
    { name: "Hauz Khas", lat: 28.5494, lng: 77.2001 },
  ],
  Hyderabad: [
    { name: "Banjara Hills", lat: 17.4126, lng: 78.4482 },
    { name: "Charminar", lat: 17.3616, lng: 78.4747 },
    { name: "Secunderabad", lat: 17.4399, lng: 78.4983 },
    { name: "Himayatnagar", lat: 17.4009, lng: 78.4867 },
  ],
  Chennai: [
    { name: "Egmore", lat: 13.0732, lng: 80.2609 },
    { name: "T Nagar", lat: 13.0418, lng: 80.2341 },
    { name: "Mylapore", lat: 13.0368, lng: 80.2676 },
    { name: "Perambur", lat: 13.1121, lng: 80.2329 },
  ],
  Pune: [
    { name: "Shivajinagar", lat: 18.5308, lng: 73.8475 },
    { name: "Koregaon Park", lat: 18.5362, lng: 73.894 },
    { name: "Kothrud", lat: 18.5074, lng: 73.8077 },
    { name: "Hadapsar", lat: 18.5089, lng: 73.926 },
  ],
};

const CITY_ALIASES: Record<string, string> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai" };

export function parseCity(input: string): string {
  const word = input.trim().toLowerCase();
  const city = Object.keys(CITIES).find((c) => c.toLowerCase() === word) ?? CITY_ALIASES[word];
  if (!city) throw new AppError("UNKNOWN_CITY", `Twiggy delivers in: ${Object.keys(CITIES).join(", ")}.`);
  return city;
}

export function parseArea(city: string, name?: string): Area {
  if (!name) return CITIES[city][0];
  const area = CITIES[city].find((a) => a.name.toLowerCase() === name.trim().toLowerCase());
  if (!area) throw new AppError("UNKNOWN_AREA", `Areas in ${city}: ${CITIES[city].map((a) => a.name).join(", ")}.`);
  return area;
}

interface Point {
  lat: number;
  lng: number;
}

/** Straight-line distance (haversine). */
export function distanceKm(a: Point, b: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const RIDER_KMPH = 25;
export const MAX_DELIVERY_KM = 25;

export function travelMinutes(km: number): number {
  return Math.ceil(((km * ROAD_FACTOR) / RIDER_KMPH) * 60);
}
