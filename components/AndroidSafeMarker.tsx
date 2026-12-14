import React, { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { Marker, MapMarkerProps } from "react-native-maps";

export interface LatLngPoint {
  latitude: number;
  longitude: number;
}

/**
 * Validates that a coordinate pair is finite, non-zero, and within valid WGS84 bounds.
 * Android Google Maps throws a fatal native exception on NaN or out-of-range coordinates.
 */
export function isValidMapCoordinate(
  coord?: { latitude?: unknown; longitude?: unknown } | null
): coord is LatLngPoint {
  if (!coord) return false;
  const lat = Number(coord.latitude);
  const lng = Number(coord.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

/**
 * Filters a polyline coordinate array to valid finite coordinates for Android stability.
 */
export function sanitizePolylineCoords(
  coords?: Array<{ latitude?: unknown; longitude?: unknown }> | null
): LatLngPoint[] {
  if (!Array.isArray(coords)) return [];
  const valid: LatLngPoint[] = [];
  for (const c of coords) {
    if (isValidMapCoordinate(c)) {
      valid.push({ latitude: Number(c.latitude), longitude: Number(c.longitude) });
    }
  }
  return valid;
}

interface AndroidSafeMarkerProps extends Omit<MapMarkerProps, "coordinate"> {
  coordinate?: { latitude?: number; longitude?: number } | null;
  /** Change this key whenever visual children change (selection, theme, label) so Android re-snapshots cleanly */
  trackKey?: string | number | boolean;
  children?: React.ReactNode;
}

/**
 * Wrapper around react-native-maps Marker that prevents Android-specific crashes and clipping:
 * 1. Guards against NaN / (0,0) / out-of-bounds coordinates.
 * 2. Wraps children in a non-collapsable View so Android doesn't strip or clip custom marker shadows/text.
 * 3. Briefly enables tracksViewChanges on Android when trackKey changes, then freezes it for 60fps performance.
 */
export const AndroidSafeMarker: React.FC<AndroidSafeMarkerProps> = ({
  coordinate,
  trackKey,
  tracksViewChanges: tracksViewChangesProp,
  children,
  ...rest
}) => {
  const [tracksChanges, setTracksChanges] = useState(Platform.OS === "android");

  useEffect(() => {
    if (Platform.OS !== "android") return;
    setTracksChanges(true);
    const timer = setTimeout(() => {
      setTracksChanges(false);
    }, 350);
    return () => clearTimeout(timer);
  }, [trackKey]);

  if (!isValidMapCoordinate(coordinate)) {
    return null;
  }

  const effectiveTracks =
    tracksViewChangesProp !== undefined
      ? tracksViewChangesProp
      : Platform.OS === "android"
      ? tracksChanges
      : false;

  return (
    <Marker
      {...rest}
      coordinate={{
        latitude: Number(coordinate.latitude),
        longitude: Number(coordinate.longitude),
      }}
      tracksViewChanges={effectiveTracks}
    >
      <View collapsable={false} style={{ overflow: "visible" }}>
        {children}
      </View>
    </Marker>
  );
};
