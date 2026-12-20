// Real-time Road Radar, Speed Camera, Police Checkpoint & Traffic Sign Detection Engine
// Supports foreground + Always/Background GPS speed tracking (expo-location + expo-task-manager),
// OpenStreetMap Overpass API (zero API key), persisted driver reports, and radar simulation.

import { Platform } from "react-native";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  buildRadarVoiceCommand,
  playRadarAlarmAndSpeak,
} from "./radarAlarm";

export const RADAR_BG_LOCATION_TASK = "PARKZONE_ROAD_RADAR_BG_TASK";

export type RadarDetectionType =
  | "speed_camera"
  | "police"
  | "traffic_signal"
  | "speed_bump"
  | "stop_sign"
  | "school_zone"
  | "hazard";

export interface RadarDetection {
  id: string;
  type: RadarDetectionType;
  title: string;
  subtitle: string;
  latitude: number;
  longitude: number;
  speedLimitKmH?: number;
  distanceMeters: number;
  source: "osm_live" | "driver_report";
  reportedAt?: string;
}

export interface RadarLiveState {
  isArmed: boolean;
  isScanning: boolean;
  backgroundEnabled: boolean;
  voiceEnabled: boolean;
  currentSpeedKmH: number;
  currentHeading: number;
  currentSpeedLimitKmH: number | null;
  isOverspeed: boolean;
  userCoordinate: { latitude: number; longitude: number } | null;
  detections: RadarDetection[];
  activeAlert: RadarDetection | null;
  lastUpdatedAt: number;
  error: string | null;
}

const COMMUNITY_REPORTS_KEY = "@parkzone_radar_driver_reports_v1";
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const ALERT_RADIUS_METERS = 650;
const FETCH_RADIUS_METERS = 2500;
const REFETCH_DISTANCE_METERS = 750;

function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function parseMaxSpeedKmH(raw?: string): number | undefined {
  if (!raw) return undefined;
  const match = String(raw).match(/(\d{2,3})/);
  if (!match) return undefined;
  const num = parseInt(match[1], 10);
  if (!Number.isFinite(num) || num < 10 || num > 150) return undefined;
  if (/mph/i.test(raw)) return Math.round(num * 1.60934);
  return num;
}

let state: RadarLiveState = {
  isArmed: false,
  isScanning: false,
  backgroundEnabled: false,
  voiceEnabled: true,
  currentSpeedKmH: 0,
  currentHeading: 0,
  currentSpeedLimitKmH: null,
  isOverspeed: false,
  userCoordinate: null,
  detections: [],
  activeAlert: null,
  lastUpdatedAt: 0,
  error: null,
};

type RadarListener = (s: RadarLiveState) => void;
const listeners = new Set<RadarListener>();

let locationSub: Location.LocationSubscription | null = null;
let isStartingRadar = false;
let lastFetchCoord: { latitude: number; longitude: number } | null = null;
let lastSpeedFix: { latitude: number; longitude: number; timestamp: number } | null = null;
let osmRawDetections: Omit<RadarDetection, "distanceMeters">[] = [];
let driverReportDetections: Omit<RadarDetection, "distanceMeters">[] = [];
let detectedRoadSpeedLimit: number | null = null;
const spokenAlertTimestamps = new Map<string, number>();

function emit() {
  const snapshot: RadarLiveState = { ...state };
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {}
  });
}

/**
 * Reliable phone speed detector:
 * Uses hardware GPS Doppler speed (coords.speed) when available (>= 0),
 * and automatically computes displacement speed from consecutive GPS fixes otherwise.
 */
function computePhoneSpeedKmH(loc: Location.LocationObject): number {
  const rawSpeedMs = loc.coords.speed;
  const lat = loc.coords.latitude;
  const lng = loc.coords.longitude;
  const ts = typeof loc.timestamp === "number" && loc.timestamp > 0 ? loc.timestamp : Date.now();
  const accuracy = loc.coords.accuracy ?? 20;

  let computedKmH = 0;
  if (typeof rawSpeedMs === "number" && Number.isFinite(rawSpeedMs) && rawSpeedMs >= 0) {
    computedKmH = Math.round(rawSpeedMs * 3.6);
  } else if (lastSpeedFix) {
    const dtSec = (ts - lastSpeedFix.timestamp) / 1000;
    if (dtSec >= 0.4 && dtSec <= 20) {
      const distM = haversineMeters(lastSpeedFix.latitude, lastSpeedFix.longitude, lat, lng);
      // Detect even slow walking speed (~1 m/s = 3.6 km/h) while filtering tiny jitter
      const minMoveM = accuracy > 25 ? 3 : 1;
      if (distM >= minMoveM) {
        const ms = distM / dtSec;
        computedKmH = Math.min(260, Math.round(ms * 3.6));
      }
    }
  }

  lastSpeedFix = { latitude: lat, longitude: lng, timestamp: ts };
  return Math.max(0, computedKmH);
}

async function loadDriverReports(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(COMMUNITY_REPORTS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const now = Date.now();
      driverReportDetections = parsed.filter((r: any) => {
        if (!r?.id || !Number.isFinite(Number(r.latitude)) || !Number.isFinite(Number(r.longitude))) {
          return false;
        }
        const ts = r.reportedAt ? Date.parse(r.reportedAt) : now;
        return now - ts < 12 * 60 * 60 * 1000;
      });
    }
  } catch {
    // ignore storage errors
  }
}

async function persistDriverReports(): Promise<void> {
  try {
    await AsyncStorage.setItem(
      COMMUNITY_REPORTS_KEY,
      JSON.stringify(driverReportDetections.slice(0, 50))
    );
  } catch {
    // ignore storage errors
  }
}

async function fetchOsmRadarData(lat: number, lng: number): Promise<void> {
  state.isScanning = true;
  state.error = null;
  emit();

  const query = `
[out:json][timeout:12];
(
  node["highway"="speed_camera"](around:${FETCH_RADIUS_METERS},${lat},${lng});
  node["enforcement"="maxspeed"](around:${FETCH_RADIUS_METERS},${lat},${lng});
  node["amenity"="police"](around:${FETCH_RADIUS_METERS},${lat},${lng});
  node["police"="checkpoint"](around:${FETCH_RADIUS_METERS},${lat},${lng});
  node["barrier"="checkpoint"](around:${FETCH_RADIUS_METERS},${lat},${lng});
  node["highway"="traffic_signals"](around:1200,${lat},${lng});
  node["highway"="stop"](around:1000,${lat},${lng});
  node["traffic_calming"~"bump|hump|table"](around:1000,${lat},${lng});
  node["amenity"="school"](around:1200,${lat},${lng});
  way["maxspeed"](around:120,${lat},${lng});
);
out center 80;
`;

  let json: any = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 9000);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        json = await res.json();
        break;
      }
    } catch {
      // try next Overpass mirror
    }
  }

  if (!json || !Array.isArray(json.elements)) {
    state.isScanning = false;
    state.error = "Live road sign feed temporarily busy. Retrying on movement.";
    emit();
    return;
  }

  const parsed: Omit<RadarDetection, "distanceMeters">[] = [];
  let nearestRoadLimit: number | null = null;

  for (const el of json.elements) {
    const tags = el.tags || {};
    if (el.type === "way" && tags.maxspeed) {
      const parsedLimit = parseMaxSpeedKmH(tags.maxspeed);
      if (parsedLimit) {
        nearestRoadLimit = parsedLimit;
      }
      continue;
    }

    const elLat = Number(el.lat ?? el.center?.lat);
    const elLng = Number(el.lon ?? el.center?.lon);
    if (!Number.isFinite(elLat) || !Number.isFinite(elLng)) continue;

    const speedLimitKmH = parseMaxSpeedKmH(tags.maxspeed);

    if (tags.highway === "speed_camera" || tags.enforcement === "maxspeed") {
      parsed.push({
        id: `osm-cam-${el.id}`,
        type: "speed_camera",
        title: "Speed Camera Ahead",
        subtitle: speedLimitKmH
          ? `Enforced ${speedLimitKmH} km/h radar zone`
          : tags.name || "Automated speed enforcement radar",
        latitude: elLat,
        longitude: elLng,
        speedLimitKmH: speedLimitKmH || 60,
        source: "osm_live",
      });
    } else if (
      tags.amenity === "police" ||
      tags.police === "checkpoint" ||
      tags.barrier === "checkpoint"
    ) {
      parsed.push({
        id: `osm-pol-${el.id}`,
        type: "police",
        title:
          tags.police === "checkpoint" || tags.barrier === "checkpoint"
            ? "Police Checkpoint"
            : "Police Control Zone",
        subtitle: tags.name || "Active traffic police / comms presence",
        latitude: elLat,
        longitude: elLng,
        speedLimitKmH: speedLimitKmH || 40,
        source: "osm_live",
      });
    } else if (tags.amenity === "school") {
      parsed.push({
        id: `osm-sch-${el.id}`,
        type: "school_zone",
        title: "School Zone",
        subtitle: tags.name ? `${tags.name} • Slow down` : "Reduce speed for pedestrians",
        latitude: elLat,
        longitude: elLng,
        speedLimitKmH: 30,
        source: "osm_live",
      });
    } else if (tags.traffic_calming) {
      parsed.push({
        id: `osm-bmp-${el.id}`,
        type: "speed_bump",
        title: "Speed Bump Ahead",
        subtitle: "Slow down for traffic calming hump",
        latitude: elLat,
        longitude: elLng,
        speedLimitKmH: 30,
        source: "osm_live",
      });
    } else if (tags.highway === "stop") {
      parsed.push({
        id: `osm-stp-${el.id}`,
        type: "stop_sign",
        title: "STOP Sign",
        subtitle: "Come to a complete stop ahead",
        latitude: elLat,
        longitude: elLng,
        source: "osm_live",
      });
    } else if (tags.highway === "traffic_signals") {
      parsed.push({
        id: `osm-sig-${el.id}`,
        type: "traffic_signal",
        title: "Traffic Signal",
        subtitle: tags.name || "Signalized intersection ahead",
        latitude: elLat,
        longitude: elLng,
        speedLimitKmH,
        source: "osm_live",
      });
    }
  }

  osmRawDetections = parsed;
  if (nearestRoadLimit !== null) {
    detectedRoadSpeedLimit = nearestRoadLimit;
  }
  lastFetchCoord = { latitude: lat, longitude: lng };
  state.isScanning = false;
  state.lastUpdatedAt = Date.now();
  recomputeDistancesAndAlerts(lat, lng, state.currentSpeedKmH, state.currentHeading);
}

function getPriorityRank(type: RadarDetectionType): number {
  switch (type) {
    case "speed_camera":
      return 1;
    case "police":
      return 2;
    case "hazard":
      return 3;
    case "school_zone":
      return 4;
    case "stop_sign":
      return 5;
    case "speed_bump":
      return 6;
    case "traffic_signal":
      return 7;
  }
}

function recomputeDistancesAndAlerts(
  lat: number,
  lng: number,
  speedKmH: number,
  heading: number
) {
  const combined = [...driverReportDetections, ...osmRawDetections];

  const withDist: RadarDetection[] = combined
    .map((item) => ({
      ...item,
      distanceMeters: haversineMeters(lat, lng, item.latitude, item.longitude),
    }))
    .sort((a, b) => {
      if (a.distanceMeters <= ALERT_RADIUS_METERS && b.distanceMeters <= ALERT_RADIUS_METERS) {
        const pDiff = getPriorityRank(a.type) - getPriorityRank(b.type);
        if (pDiff !== 0) return pDiff;
      }
      return a.distanceMeters - b.distanceMeters;
    });

  // Detect automatically at ANY speed (>= 0 km/h) whenever within ALERT_RADIUS_METERS
  const nearbyUrgent = withDist.filter((d) => d.distanceMeters <= ALERT_RADIUS_METERS);
  const topAlert = nearbyUrgent[0] || null;

  const effectiveLimit = topAlert?.speedLimitKmH ?? detectedRoadSpeedLimit;
  const isOverspeed =
    effectiveLimit !== null &&
    effectiveLimit !== undefined &&
    speedKmH > effectiveLimit + 3;

  state = {
    ...state,
    currentSpeedKmH: speedKmH,
    currentHeading: heading,
    currentSpeedLimitKmH: effectiveLimit ?? null,
    isOverspeed,
    userCoordinate: { latitude: lat, longitude: lng },
    detections: withDist.slice(0, 30),
    activeAlert: topAlert,
  };

  // Play radar alarm sound followed immediately by spoken voice warning (throttled per alert every 45s)
  if (state.isArmed && state.voiceEnabled && (topAlert || isOverspeed)) {
    const now = Date.now();
    const alertKey = topAlert ? topAlert.id : `overspeed-${effectiveLimit || 0}`;
    const lastSpoken = spokenAlertTimestamps.get(alertKey) || 0;
    if (now - lastSpoken > 45000) {
      spokenAlertTimestamps.set(alertKey, now);
      const voiceCommand = buildRadarVoiceCommand(topAlert, {
        isOverspeed,
        roadSpeedLimitKmH: effectiveLimit,
      });
      playRadarAlarmAndSpeak(voiceCommand);
    }
  }

  emit();
}

function processLocationFix(loc: Location.LocationObject) {
  const lat = loc.coords.latitude;
  const lng = loc.coords.longitude;
  const speedKmH = computePhoneSpeedKmH(loc);
  const heading = Math.max(0, Math.round(loc.coords.heading || 0));

  recomputeDistancesAndAlerts(lat, lng, speedKmH, heading);

  if (
    !lastFetchCoord ||
    haversineMeters(lastFetchCoord.latitude, lastFetchCoord.longitude, lat, lng) >=
      REFETCH_DISTANCE_METERS
  ) {
    fetchOsmRadarData(lat, lng);
  }
}

// Register background GPS task (used on iOS; Android runs standard foreground GPS only)
try {
  if (Platform.OS === "ios" && !TaskManager.isTaskDefined(RADAR_BG_LOCATION_TASK)) {
    TaskManager.defineTask(RADAR_BG_LOCATION_TASK, async ({ data, error }: any) => {
      if (error || !data) return;
      const locations = data.locations as Location.LocationObject[] | undefined;
      if (!Array.isArray(locations) || locations.length === 0) return;
      const latest = locations[locations.length - 1];
      if (latest?.coords) {
        processLocationFix(latest);
      }
    });
  }
} catch {
  // ignore in non-native environments
}

export function subscribeRoadRadar(listener: RadarListener): () => void {
  listeners.add(listener);
  listener({ ...state });
  return () => {
    listeners.delete(listener);
  };
}

export function setRadarVoiceEnabled(enabled: boolean): void {
  state.voiceEnabled = enabled;
  emit();
}

export async function startRoadRadar(): Promise<boolean> {
  if (state.isArmed && locationSub) return true;
  if (isStartingRadar) return state.isArmed;

  isStartingRadar = true;
  state.isArmed = true;
  state.error = null;
  emit();

  try {
    await loadDriverReports();

    const fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== "granted") {
      state.isArmed = false;
      state.error = "Location permission is required. Please enable Location in device settings.";
      emit();
      return false;
    }

    // 1. Grab instant last-known position so radar populates immediately (even indoors / on foot)
    try {
      const lastKnown = await Location.getLastKnownPositionAsync({});
      if (lastKnown?.coords) {
        processLocationFix(lastKnown);
      }
    } catch {
      // ignore
    }

    // 2. Start continuous high-responsiveness foreground GPS watcher FIRST (works at walking speed >= 1m)
    if (locationSub) {
      locationSub.remove();
      locationSub = null;
    }
    locationSub = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: 1000,
        distanceInterval: 1,
      },
      (loc) => {
        processLocationFix(loc);
      }
    );

    // 3. Fire non-blocking fresh GPS fix in case watchPosition takes a moment
    Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    })
      .then((pos) => {
        if (pos?.coords && state.isArmed) {
          processLocationFix(pos);
        }
      })
      .catch(() => {});

    // 4. On iOS only, non-blocking Always / Background location upgrade.
    // Android uses standard foreground GPS (ACCESS_FINE_LOCATION / ACCESS_COARSE_LOCATION)
    // to comply with Google Play location permissions requirements.
    if (Platform.OS === "ios") {
      (async () => {
        try {
          const bg = await Location.requestBackgroundPermissionsAsync();
          const bgGranted = bg.status === "granted";
          state.backgroundEnabled = bgGranted;
          emit();

          if (bgGranted && state.isArmed) {
            const alreadyStarted = await Location.hasStartedLocationUpdatesAsync(
              RADAR_BG_LOCATION_TASK
            );
            if (!alreadyStarted) {
              await Location.startLocationUpdatesAsync(RADAR_BG_LOCATION_TASK, {
                accuracy: Location.Accuracy.High,
                timeInterval: 1500,
                distanceInterval: 2,
                showsBackgroundLocationIndicator: true,
                pausesUpdatesAutomatically: false,
                foregroundService: {
                  notificationTitle: "ParkZone Road Radar Active",
                  notificationBody:
                    "Monitoring live speed, cameras, police checkpoints, and road signs.",
                  notificationColor: "#09090B",
                },
              });
            }
          }
        } catch {
          // Background task unavailable in Expo Go; foreground radar stays armed & active
        }
      })();
    }

    return true;
  } catch (err: any) {
    state.isArmed = false;
    state.error = err?.message || "Unable to start GPS radar.";
    emit();
    return false;
  } finally {
    isStartingRadar = false;
  }
}

export async function stopRoadRadar(): Promise<void> {
  if (locationSub) {
    locationSub.remove();
    locationSub = null;
  }
  if (Platform.OS === "ios") {
    try {
      const started = await Location.hasStartedLocationUpdatesAsync(RADAR_BG_LOCATION_TASK);
      if (started) {
        await Location.stopLocationUpdatesAsync(RADAR_BG_LOCATION_TASK);
      }
    } catch {
      // ignore
    }
  }
  state = {
    ...state,
    isArmed: false,
    isScanning: false,
    activeAlert: null,
    isOverspeed: false,
  };
  emit();
}

export async function refreshRoadRadar(): Promise<void> {
  if (state.userCoordinate) {
    await fetchOsmRadarData(
      state.userCoordinate.latitude,
      state.userCoordinate.longitude
    );
  } else {
    await startRoadRadar();
  }
}

export async function reportRoadRadarAlert(params: {
  type: RadarDetectionType;
  speedLimitKmH?: number;
  note?: string;
}): Promise<RadarDetection | null> {
  let coord = state.userCoordinate;
  if (!coord) {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        coord = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
      }
    } catch {}
  }
  if (!coord) return null;

  const titles: Record<RadarDetectionType, string> = {
    speed_camera: "Speed Camera Reported",
    police: "Police Comms / Checkpoint",
    traffic_signal: "Traffic Signal",
    speed_bump: "Speed Bump Ahead",
    stop_sign: "STOP Sign",
    school_zone: "School Zone",
    hazard: "Road Hazard Ahead",
  };

  const defaultSubs: Record<RadarDetectionType, string> = {
    speed_camera: params.speedLimitKmH
      ? `Driver reported ${params.speedLimitKmH} km/h radar`
      : "Driver reported mobile speed radar",
    police: "Driver reported police control / comms",
    traffic_signal: "Signalized junction",
    speed_bump: "Driver reported speed hump",
    stop_sign: "Full stop required",
    school_zone: "Slow down for school crossing",
    hazard: "Caution: obstruction or road work",
  };

  const entry: Omit<RadarDetection, "distanceMeters"> = {
    id: `drv-${Date.now()}`,
    type: params.type,
    title: titles[params.type],
    subtitle: params.note?.trim() || defaultSubs[params.type],
    latitude: coord.latitude,
    longitude: coord.longitude,
    speedLimitKmH: params.speedLimitKmH,
    source: "driver_report",
    reportedAt: new Date().toISOString(),
  };

  driverReportDetections = [entry, ...driverReportDetections];
  await persistDriverReports();

  recomputeDistancesAndAlerts(
    coord.latitude,
    coord.longitude,
    state.currentSpeedKmH,
    state.currentHeading
  );

  if (state.voiceEnabled) {
    const voiceCommand = buildRadarVoiceCommand(
      { type: entry.type, speedLimitKmH: entry.speedLimitKmH },
      { roadSpeedLimitKmH: entry.speedLimitKmH }
    );
    playRadarAlarmAndSpeak(voiceCommand);
  }

  return { ...entry, distanceMeters: 0 };
}

export default function RoadRadarServiceRoute() {
  return null;
}
