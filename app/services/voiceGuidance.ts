import * as Speech from "expo-speech";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

const VOICE_MUTED_STORAGE_KEY = "@parkzone_voice_guidance_muted";

const NOVELTY_VOICE_PATTERN =
  /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|ralph|fred|junior|kathy|princess|eloquence|espeak)\b/i;

const PREFERRED_NATURAL_PATTERN =
  /\b(siri|ava|zoe|samantha|nicky|allison|evan|nathan|tom|daniel|karen|moira|tessa|serena|martha)\b|(en-us-x-(tpf|sfg|iob|tpc|iom|tpd)|en-gb-x-(gba|gbb|gbc|rjs))/i;

let cachedNaturalVoiceId: string | null | undefined = undefined;
let voiceLookupPromise: Promise<string | null> | null = null;

/**
 * Selects the highest-quality natural English voice available on iOS or Android
 * (Siri / Enhanced / Premium on iOS; Google Neural/Network on Android).
 */
export async function getBestNaturalVoiceId(): Promise<string | null> {
  if (cachedNaturalVoiceId !== undefined) return cachedNaturalVoiceId;
  if (voiceLookupPromise) return voiceLookupPromise;

  voiceLookupPromise = (async () => {
    try {
      const voices = await Speech.getAvailableVoicesAsync();
      if (!Array.isArray(voices) || voices.length === 0) {
        cachedNaturalVoiceId = null;
        return null;
      }

      const englishVoices = voices.filter((v) =>
        /^en[-_]/i.test(v.language || "")
      );
      if (englishVoices.length === 0) {
        cachedNaturalVoiceId = null;
        return null;
      }

      let bestVoice: Speech.Voice | null = null;
      let bestScore = -999;

      for (const v of englishVoices) {
        const id = (v.identifier || "").toLowerCase();
        const name = (v.name || "").toLowerCase();
        const combined = `${name} ${id}`;
        let score = 0;

        if (NOVELTY_VOICE_PATTERN.test(combined)) score -= 200;
        if (id.includes("compact")) score -= 35;

        if (String(v.quality || "").toLowerCase() === "enhanced") score += 100;
        if (id.includes("premium") || id.includes("enhanced") || id.includes("neural")) {
          score += 90;
        }
        if (id.includes("siri")) score += 85;
        if (id.includes("network")) score += 65;
        if (PREFERRED_NATURAL_PATTERN.test(combined)) score += 45;

        if (/^en[-_]us$/i.test(v.language || "")) score += 20;
        else if (/^en[-_]gb$/i.test(v.language || "")) score += 12;

        if (score > bestScore) {
          bestScore = score;
          bestVoice = v;
        }
      }

      cachedNaturalVoiceId = bestVoice?.identifier || null;
      return cachedNaturalVoiceId;
    } catch {
      cachedNaturalVoiceId = null;
      return null;
    } finally {
      voiceLookupPromise = null;
    }
  })();

  return voiceLookupPromise;
}

class VoiceGuidanceService {
  private isMuted: boolean = false;
  private isSpeaking: boolean = false;
  private initPromise: Promise<void>;

  constructor() {
    this.initPromise = this.init();
  }

  private async init() {
    try {
      const saved = await AsyncStorage.getItem(VOICE_MUTED_STORAGE_KEY);
      if (saved !== null) {
        this.isMuted = JSON.parse(saved);
      }
    } catch {
      this.isMuted = false;
    }
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }

  public async setMuted(muted: boolean) {
    this.isMuted = muted;
    try {
      await AsyncStorage.setItem(VOICE_MUTED_STORAGE_KEY, JSON.stringify(muted));
      if (muted) {
        this.stop();
      }
    } catch {
      // ignore
    }
  }

  public async toggleMute(): Promise<boolean> {
    const nextState = !this.isMuted;
    await this.setMuted(nextState);
    if (!nextState) {
      this.speak("Voice guidance enabled.");
    }
    return nextState;
  }

  public stop() {
    try {
      Speech.stop();
      this.isSpeaking = false;
    } catch {
      // ignore
    }
  }

  public speak(text: string, priority: "normal" | "high" = "normal") {
    if (!text) return;

    this.initPromise.then(async () => {
      if (this.isMuted) return;
      try {
        if (priority === "high" || !this.isSpeaking) {
          await Speech.stop();
        }

        const voiceId = await getBestNaturalVoiceId();
        this.isSpeaking = true;
        Speech.speak(text, {
          language: "en-US",
          voice: voiceId || undefined,
          pitch: 1.0,
          rate: 0.96,
          ...(Platform.OS === "ios" ? { useApplicationAudioSession: false } : {}),
          onDone: () => {
            this.isSpeaking = false;
          },
          onError: () => {
            this.isSpeaking = false;
          },
        });
      } catch (e) {
        console.warn("Voice guidance error:", e);
        this.isSpeaking = false;
      }
    });
  }

  public announceSlotSelected(spaceNumber: string, locationName: string, options?: {
    isOccupied?: boolean;
    wattPower?: number;
    price?: number;
    currency?: string;
  }) {
    const curr = options?.currency || "RWF";
    if (options?.isOccupied) {
      this.speak(`Slot ${spaceNumber} at ${locationName} is currently occupied. Please select an available slot.`);
      return;
    }

    let msg = `Navigating to ${locationName}, Slot ${spaceNumber}. Slot is available.`;
    if (options?.wattPower) {
      msg += ` ${options.wattPower} kilowatt electric vehicle charging available.`;
    }
    if (options?.price) {
      msg += ` Rate is ${options.price} ${curr}.`;
    }
    msg += ` Drive straight ahead down the central aisle.`;
    this.speak(msg, "high");
  }

  public announceAiRecommendation(vehicleModel: string, spaceNumber: string, reason: string) {
    const msg = `AI Mode matched Slot ${spaceNumber} for your ${vehicleModel}. ${reason}.`;
    this.speak(msg, "high");
  }

  public announceRealtimeOccupancyChange(spaceNumber: string, isOccupied: boolean, fallbackSpace?: string) {
    if (isOccupied) {
      let msg = `Notice: Slot ${spaceNumber} was just occupied.`;
      if (fallbackSpace) {
        msg += ` Rerouting you to Slot ${fallbackSpace}.`;
      }
      this.speak(msg, "high");
    } else {
      this.speak(`Good news: Slot ${spaceNumber} is now vacant and available for parking.`);
    }
  }

  public announceTimerWarning(remainingMinutes: number, bayNumber: string) {
    const msg = `Attention: Parking session in Bay ${bayNumber} has ${remainingMinutes} minutes remaining. Tap extend time to avoid overdue charges.`;
    this.speak(msg, "high");
  }

  public announceChargingCompleted(vehiclePlate: string, targetSoc: number, deliveredKwh: number) {
    const msg = `Charging complete. Vehicle ${vehiclePlate} has reached ${targetSoc} percent battery with ${deliveredKwh} kilowatt hours added. Please disconnect the charging cable.`;
    this.speak(msg, "high");
  }

  public announceRoutePowerPrediction(destination: string, arrivalSoc: number, needsWaypoint: boolean, waypointName?: string) {
    let msg = `AI route analysis for ${destination}: Estimated arrival battery is ${arrivalSoc} percent.`;
    if (needsWaypoint && waypointName) {
      msg += ` Warning: Battery reserve low. Recommending a 15 minute quick charge at ${waypointName}.`;
    } else {
      msg += ` Sufficient battery reserve confirmed for direct travel.`;
    }
    this.speak(msg, "high");
  }
}

export const VoiceGuidance = new VoiceGuidanceService();

export default function () {
  return null;
}


