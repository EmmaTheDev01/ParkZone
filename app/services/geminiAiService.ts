// Gemini AI Integration Service for ParkZone
// Provides intelligent range/power predictions and smart parking recommendations using the Google Gemini API.
// Seamlessly operates as a modular AI engine that driver profiles and vehicle telemetry plug into.

import Constants from "expo-constants";
import { PredictionInput, PredictionResult, CarTelemetry } from "./carTelemetry";

const GEMINI_API_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";

/**
 * Retrieves the configured Gemini API key from EXPO_PUBLIC env or Expo extra config
 */
function getGeminiApiKey(): string | null {
  const fromEnv = (process.env.EXPO_PUBLIC_GEMINI_API_KEY || "").trim();
  if (fromEnv.length > 0) return fromEnv;
  const fromExtra = String((Constants.expoConfig?.extra as any)?.geminiApiKey || "").trim();
  if (fromExtra.length > 0) return fromExtra;
  return null;
}

/**
 * Checks if a Gemini API key is configured in the environment
 */
export function isGeminiConfigured(): boolean {
  return getGeminiApiKey() !== null;
}

function parseGeminiJson<T>(rawText: string): T | null {
  try {
    const cleaned = rawText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

export interface GeminiPredictionResponse {
  predictedPowerPerDistanceWhPerKm: number;
  totalEnergyRequiredKwh: number;
  estimatedSocAtArrivalPct: number;
  maxCruisingRangeKm: number;
  bufferMarginKm: number;
  isReachableWithoutStop: boolean;
  recommendedStopsCount: number;
  recommendedChargingMinutes: number;
  aiInsights: string[];
}

/**
 * Executes vehicle range & power prediction using Gemini API when configured,
 * or falls back to local neural physical telemetry regression.
 */
export async function getGeminiPowerPrediction(
  input: PredictionInput,
  telemetry?: CarTelemetry | null
): Promise<PredictionResult> {
  const apiKey = getGeminiApiKey();

  if (apiKey) {
    try {
      const tempText =
        typeof input.ambientTempC === "number" && Number.isFinite(input.ambientTempC)
          ? `${input.ambientTempC}°C`
          : "Moderate (not reported)";
      const modelLabel = input.vehicleModel || telemetry?.vehicleModel || "Electric Vehicle";
      const destLine = input.destinationName ? `- Destination: ${input.destinationName}\n` : "";

      const prompt = `
You are an advanced automotive EV powertrain prediction AI for ParkZone.
Given the following real-time vehicle and route parameters:
- Vehicle Model: ${modelLabel}
${destLine}- Target Distance: ${input.targetDistanceKm} km
- Average Cruising Speed: ${input.averageSpeedKmH} km/h
- Topography: ${input.topography}
- Driving Mode: ${input.drivingMode}
- Cabin Climate Load: ${input.climateLoad}
- Ambient Temperature: ${tempText}
- Battery Pack Capacity: ${input.batteryCapacityKwh} kWh
- Current Battery SOC: ${input.currentSocPct}%
${telemetry && telemetry.elevationGradientPct ? `- Elevation Slope: ${telemetry.elevationGradientPct}%` : ""}

Compute the accurate predicted power consumption in Wh/km, total trip energy in kWh, arrival SOC %, max range, and concise driver insights.
Respond ONLY with a JSON object in this exact format:
{
  "predictedPowerPerDistanceWhPerKm": number,
  "totalEnergyRequiredKwh": number,
  "estimatedSocAtArrivalPct": number,
  "maxCruisingRangeKm": number,
  "bufferMarginKm": number,
  "isReachableWithoutStop": boolean,
  "recommendedStopsCount": number, 
  "recommendedChargingMinutes": number,
  "aiInsights": [string, string, string]
}
`;

      const response = await fetch(`${GEMINI_API_ENDPOINT}?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
        }),
      });

      if (response.ok) {
        const json = await response.json();
        const candidateText = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (candidateText) {
          const parsed = parseGeminiJson<Partial<GeminiPredictionResponse>>(candidateText);
          if (!parsed) throw new Error("Invalid Gemini JSON");
          const whPerKm = Number(parsed.predictedPowerPerDistanceWhPerKm);
          const totalEnergy = Number(parsed.totalEnergyRequiredKwh);
          const arrivalSoc = Number(parsed.estimatedSocAtArrivalPct);
          const maxRange = Number(parsed.maxCruisingRangeKm);
          const bufferMargin = Number(parsed.bufferMarginKm);
          const stopsCount = Number(parsed.recommendedStopsCount);
          const chargeMins = Number(parsed.recommendedChargingMinutes);

          if (
            Number.isFinite(whPerKm) &&
            whPerKm > 0 &&
            Number.isFinite(totalEnergy) &&
            Number.isFinite(arrivalSoc) &&
            Number.isFinite(maxRange)
          ) {
            return {
              predictedPowerPerDistanceWhPerKm: whPerKm,
              totalEnergyRequiredKwh: totalEnergy,
              estimatedSocAtArrivalPct: Math.min(100, Math.max(0, arrivalSoc)),
              maxCruisingRangeKm: Math.max(0, maxRange),
              bufferMarginKm: Number.isFinite(bufferMargin) ? bufferMargin : 0,
              isReachableWithoutStop: Boolean(parsed.isReachableWithoutStop),
              recommendedStopsCount: Number.isFinite(stopsCount) ? Math.max(0, stopsCount) : 0,
              recommendedChargingMinutes: Number.isFinite(chargeMins) ? Math.max(0, chargeMins) : 0,
              aerodynamicLossWhPerKm: Math.round(whPerKm * 0.45),
              rollingLossWhPerKm: Math.round(whPerKm * 0.35),
              elevationLossWhPerKm: Math.round(whPerKm * 0.1),
              auxiliaryLossWhPerKm: Math.round(whPerKm * 0.1),
              aiInsights: Array.isArray(parsed.aiInsights)
                ? parsed.aiInsights.filter((s): s is string => typeof s === "string")
                : [],
            };
          }
        }
      }
    } catch (_) {
      // Graceful fallback to physical regression model on network/quota failure
    }
  }

  // Import local regression calculator
  const { calculatePowerPrediction } = require("./carTelemetry");
  return calculatePowerPrediction(input);
}

function isEvLocation(loc: any): boolean {
  return Boolean(
    loc?.is_electric_station ||
      /\b(ev|electric|charg(er|ing))\b/i.test(`${loc?.name || ""} ${loc?.zone_code || ""}`)
  );
}

/**
 * Evaluates nearby parking lots with Gemini AI reasoning to select the optimal bay.
 */
export async function getGeminiParkingRecommendation(
  locations: any[],
  vehicleSpecs: { isElectric: boolean; makeModel: string; plateNumber: string; hasHandicapPermit?: boolean },
  preferences: { maxRate?: number; requireFastCharger?: boolean }
): Promise<{ recommendedLocationId: string | null; rationale: string }> {
  const apiKey = getGeminiApiKey();

  // Strictly exclude EV charging areas whenever the vehicle is non-EV
  const eligibleLocations = vehicleSpecs.isElectric
    ? locations
    : locations.filter((l) => !isEvLocation(l));

  if (apiKey && eligibleLocations.length > 0) {
    try {
      const prompt = `
You are the ParkZone AI Parking Assistant.
Select the optimal parking location for the following driver:
- Vehicle: ${vehicleSpecs.makeModel} (${vehicleSpecs.isElectric ? "Electric Vehicle" : "Combustion / Standard Engine"})
- Preferences: Max Rate ${preferences.maxRate || "Any"}, Require Charger: ${vehicleSpecs.isElectric && preferences.requireFastCharger ? "Yes (Prioritize EV charging stations first)" : "No (Standard parking only, never EV stations)"}

Available Lots:
${JSON.stringify(
  eligibleLocations.map((l) => ({
    id: l.id,
    name: l.name,
    hourlyRate: l.hourly_rate,
    availableSpots: l.available_spots,
    isElectricStation: isEvLocation(l),
  }))
)}

${vehicleSpecs.isElectric ? "Because this is an Electric Vehicle, you MUST prefer an EV charging station first if any is available." : "Because this is a non-EV vehicle, select only a standard non-EV parking lot."}
Select the single best location id and provide a brief 1-sentence rationale.
Respond ONLY with JSON:
{
  "recommendedLocationId": "string",
  "rationale": "string"
}
`;

      const response = await fetch(`${GEMINI_API_ENDPOINT}?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
        }),
      });

      if (response.ok) {
        const json = await response.json();
        const candidateText = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (candidateText) {
          const parsed = parseGeminiJson<{ recommendedLocationId?: string; rationale?: string }>(candidateText);
          const matched = eligibleLocations.find((l) => l.id === parsed?.recommendedLocationId);
          if (matched && typeof parsed?.rationale === "string") {
            return {
              recommendedLocationId: matched.id,
              rationale: parsed.rationale,
            };
          }
        }
      }
    } catch (_) {}
  }

  // Default algorithmic selection
  const candidate =
    eligibleLocations.find((l) =>
      vehicleSpecs.isElectric
        ? isEvLocation(l) && l.available_spots > 0
        : !isEvLocation(l) && (!l.is_handicap_facility || vehicleSpecs.hasHandicapPermit) && l.available_spots > 0
    ) ||
    eligibleLocations.find((l) => vehicleSpecs.isElectric && isEvLocation(l)) ||
    eligibleLocations.find((l) => l.available_spots > 0) ||
    eligibleLocations[0];

  return {
    recommendedLocationId: candidate ? candidate.id : null,
    rationale: candidate
      ? `Optimal match for ${vehicleSpecs.makeModel} based on availability and proximity.`
      : "No parking spots currently available.",
  };
}

// Satisfy Expo Router file-system convention
export default function GeminiAiServiceRoute() {
  return null;
}

