/**
 * Optional server-side ALS forward geocode for incident create/update.
 * Fail-open: returns null on any error so create/update can continue.
 *
 * G11 — passes `store: true` so the HERE/Storage place index is used here.
 * The geocoded lat/lng is persisted to the incidents DynamoDB table, which
 * violates Esri's SingleUse license. HERE's Storage license permits it.
 */

import { geocodeAddress } from "../../location/geocoding.js";

export type AlsForwardGeocodeResult = {
  lat: number;
  lng: number;
  placeName: string;
};

export async function forwardGeocodeAddress(
  address: string,
): Promise<AlsForwardGeocodeResult | null> {
  const trimmed = address.trim();
  if (!trimmed) return null;
  try {
    // G11 — store:true routes to the HERE/Storage place index; results are
    // persisted in the incidents table so Esri/SingleUse must not be used here.
    const results = await geocodeAddress(trimmed, { maxResults: 1, store: true });
    const first = results[0];
    if (!first) return null;
    if (!Number.isFinite(first.latitude) || !Number.isFinite(first.longitude)) return null;
    return {
      lat: first.latitude,
      lng: first.longitude,
      placeName: first.formattedAddress || trimmed,
    };
  } catch {
    return null;
  }
}
