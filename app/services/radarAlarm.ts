// Road Radar Alarm Chime + Sequential Voice Warning Controller
// Plays a synthesized 3-pulse radar detector alarm (assets/sounds/radar_alarm.wav)
// via expo-audio, followed immediately by a clear spoken voice command via expo-speech.

import { Platform, Vibration } from "react-native";
import * as Speech from "expo-speech";
import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from "expo-audio";
import { getBestNaturalVoiceId } from "./voiceGuidance";
import type { RadarDetection, RadarDetectionType } from "./roadRadar";

const RADAR_ALARM_ASSET = require("../../assets/sounds/radar_alarm.wav");
const ALARM_DURATION_MS = 680;

let alarmPlayer: AudioPlayer | null = null;
let audioModeConfigured = false;
let pendingVoiceTimer: ReturnType<typeof setTimeout> | null = null;

async function ensureAlarmPlayer(): Promise<AudioPlayer | null> {
  try {
    if (!audioModeConfigured) {
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: "duckOthers",
        interruptionModeAndroid: "duckOthers",
      });
      audioModeConfigured = true;
    }

    if (!alarmPlayer) {
      alarmPlayer = createAudioPlayer(RADAR_ALARM_ASSET);
      alarmPlayer.volume = 1.0;
    }
    return alarmPlayer;
  } catch (err) {
    console.warn("Radar alarm audio init failed:", err);
    return null;
  }
}

/**
 * Formats the spoken voice warning command for a radar detection or overspeed event.
 * Examples:
 * - "Warning, Speed camera ahead, speed limit 60"
 * - "Warning, Police checkpoint detected"
 */
export function buildRadarVoiceCommand(
  detection: Pick<RadarDetection, "type" | "speedLimitKmH"> | null,
  options?: { isOverspeed?: boolean; roadSpeedLimitKmH?: number | null }
): string {
  const limit = detection?.speedLimitKmH ?? options?.roadSpeedLimitKmH ?? null;
  const overspeed = Boolean(options?.isOverspeed);

  if (!detection) {
    if (overspeed && limit) {
      return `Warning, Slow down, speed limit ${limit}`;
    }
    return "Warning, Reduce speed ahead";
  }

  switch (detection.type as RadarDetectionType) {
    case "speed_camera":
      if (overspeed && limit) {
        return `Warning, Slow down, Speed camera ahead, speed limit ${limit}`;
      }
      return limit
        ? `Warning, Speed camera ahead, speed limit ${limit}`
        : "Warning, Speed camera ahead";

    case "police":
      if (overspeed && limit) {
        return `Warning, Police checkpoint detected, speed limit ${limit}`;
      }
      return "Warning, Police checkpoint detected";

    case "school_zone":
      return `Warning, School zone ahead, speed limit ${limit || 30}`;

    case "speed_bump":
      return "Warning, Speed bump ahead, slow down";

    case "stop_sign":
      return "Warning, Stop sign ahead";

    case "traffic_signal":
      return "Warning, Traffic signal ahead";

    case "hazard":
    default:
      return "Warning, Road hazard detected ahead";
  }
}

/**
 * Plays the radar detector alarm chime first, then speaks the voice warning command
 * immediately after the alarm finishes.
 */
export async function playRadarAlarmAndSpeak(
  voiceCommand: string,
  options?: { vibrate?: boolean }
): Promise<void> {
  if (pendingVoiceTimer) {
    clearTimeout(pendingVoiceTimer);
    pendingVoiceTimer = null;
  }

  // Ensure any previous speech is fully stopped before playing alarm + new speech
  try {
    await Speech.stop();
  } catch {}

  if (options?.vibrate !== false) {
    try {
      Vibration.vibrate([0, 110, 60, 110, 60, 180]);
    } catch {}
  }

  let playedAudio = false;
  let activePlayer: AudioPlayer | null = null;
  try {
    activePlayer = await ensureAlarmPlayer();
    if (activePlayer) {
      try {
        await activePlayer.seekTo(0);
      } catch {}
      activePlayer.play();
      playedAudio = true;
    }
  } catch (err) {
    console.warn("Radar alarm playback error:", err);
  }

  // Pre-resolve the best natural voice while the alarm chime plays
  const naturalVoicePromise = getBestNaturalVoiceId();

  // Speak the "Warning, ..." voice command right after the alarm sound finishes
  const delayMs = playedAudio ? ALARM_DURATION_MS : 100;
  pendingVoiceTimer = setTimeout(async () => {
    pendingVoiceTimer = null;
    try {
      activePlayer?.pause();
    } catch {}
    try {
      const voiceId = await naturalVoicePromise;
      Speech.speak(voiceCommand, {
        language: "en-US",
        voice: voiceId || undefined,
        pitch: 1.0,
        rate: 0.96,
        ...(Platform.OS === "ios" ? { useApplicationAudioSession: false } : {}),
      });
    } catch (err) {
      console.warn("Radar speech error:", err);
    }
  }, delayMs);
}

export default function RadarAlarmServiceRoute() {
  return null;
}
