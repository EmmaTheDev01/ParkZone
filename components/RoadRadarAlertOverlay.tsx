import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "../hooks/useTheme";
import {
  RadarDetection,
  RadarDetectionType,
  RadarLiveState,
  refreshRoadRadar,
  reportRoadRadarAlert,
  setRadarVoiceEnabled,
  startRoadRadar,
  stopRoadRadar,
  subscribeRoadRadar,
} from "../app/services/roadRadar";

let hasAutoArmedRadar = false;

interface RoadRadarAlertOverlayProps {
  variant?: "map" | "card";
  onDetectionsChange?: (detections: RadarDetection[], isArmed: boolean) => void;
}

function getSignMeta(type: RadarDetectionType) {
  switch (type) {
    case "speed_camera":
      return {
        icon: "camera-outline" as const,
        mci: "cctv" as const,
        badge: "CAMERA",
      };
    case "police":
      return {
        icon: "shield-checkmark-outline" as const,
        mci: "police-badge-outline" as const,
        badge: "POLICE COMMS",
      };
    case "school_zone":
      return {
        icon: "walk-outline" as const,
        mci: "school-outline" as const,
        badge: "SCHOOL ZONE",
      };
    case "stop_sign":
      return {
        icon: "hand-left-outline" as const,
        mci: "octagon" as const,
        badge: "STOP SIGN",
      };
    case "speed_bump":
      return {
        icon: "warning-outline" as const,
        mci: "car-traction-control" as const,
        badge: "SPEED BUMP",
      };
    case "traffic_signal":
      return {
        icon: "radio-button-on-outline" as const,
        mci: "traffic-light-outline" as const,
        badge: "SIGNAL",
      };
    case "hazard":
    default:
      return {
        icon: "alert-circle-outline" as const,
        mci: "alert-outline" as const,
        badge: "HAZARD",
      };
  }
}

function formatMeters(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${m} m`;
}

export const RoadRadarAlertOverlay: React.FC<RoadRadarAlertOverlayProps> = ({
  variant = "map",
  onDetectionsChange,
}) => {
  const theme = useTheme();
  const [radar, setRadar] = useState<RadarLiveState | null>(null);
  const [sheetVisible, setSheetVisible] = useState(false);
  const [reporting, setReporting] = useState(false);

  useEffect(() => {
    const unsub = subscribeRoadRadar((next) => {
      setRadar(next);
      onDetectionsChange?.(next.detections, next.isArmed);
    });
    if (!hasAutoArmedRadar) {
      hasAutoArmedRadar = true;
      startRoadRadar();
    }
    return () => unsub();
  }, [onDetectionsChange]);

  const iconBlack = "#09090B";
  const isArmed = Boolean(radar?.isArmed);
  const activeAlert = radar?.activeAlert || null;
  const speedKmH = radar?.currentSpeedKmH ?? 0;
  const speedLimit = radar?.currentSpeedLimitKmH ?? null;
  const isOverspeed = Boolean(radar?.isOverspeed);

  const handleToggleRadar = async () => {
    if (isArmed) {
      await stopRoadRadar();
    } else {
      const started = await startRoadRadar();
      if (!started) {
        Alert.alert(
          "Location Permission Required",
          "Please allow Location access in your phone settings so Road Radar can detect speed, cameras, and signs even while walking."
        );
      }
    }
  };

  const handleQuickReport = async (
    type: RadarDetectionType,
    defaultLimit?: number
  ) => {
    setReporting(true);
    try {
      const created = await reportRoadRadarAlert({
        type,
        speedLimitKmH: defaultLimit,
      });
      if (created) {
        if (!isArmed) {
          await startRoadRadar();
        }
        Alert.alert(
          "Radar Signal Logged",
          `${created.title} pinned at your live GPS location.`
        );
      } else {
        Alert.alert(
          "GPS Required",
          "Enable location permission to pin a live radar alert."
        );
      }
    } finally {
      setReporting(false);
    }
  };

  const renderSpeedSign = (limit: number | null, compact = false) => {
    const size = compact ? 34 : 42;
    return (
      <View
        style={[
          styles.speedLimitSign,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: compact ? 3 : 3.5,
          },
        ]}
      >
        <Text
          style={[
            styles.speedLimitText,
            { fontSize: compact ? 12 : 14 },
          ]}
        >
          {limit !== null ? limit : "--"}
        </Text>
      </View>
    );
  };

  const renderActiveAlertBanner = () => {
    if (!isArmed || (!activeAlert && !isOverspeed)) return null;

    const meta = activeAlert
      ? getSignMeta(activeAlert.type)
      : {
          icon: "speedometer-outline" as const,
          mci: "speedometer" as const,
          badge: "OVERSPEED",
        };

    return (
      <TouchableOpacity
        activeOpacity={0.88}
        onPress={() => setSheetVisible(true)}
        style={[
          styles.alertBanner,
          {
            backgroundColor: isOverspeed
              ? "#DC2626"
              : theme.isDark
              ? "rgba(18, 18, 22, 0.96)"
              : "rgba(255, 255, 255, 0.98)",
            borderColor: isOverspeed ? "#EF4444" : "#09090B",
            shadowColor: theme.cardShadow,
          },
        ]}
      >
        <View
          style={[
            styles.alertIconCircle,
            {
              backgroundColor: "#F4F4F5",
            },
          ]}
        >
          <MaterialCommunityIcons
            name={meta.mci}
            size={20}
            color={iconBlack}
          />
        </View>

        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={styles.alertBadgeRow}>
            <Text
              style={[
                styles.alertCategoryTag,
                { color: isOverspeed ? "#FEE2E2" : theme.text },
              ]}
            >
              {isOverspeed ? "SLOW DOWN • OVERSPEED" : meta.badge}
            </Text>
            {activeAlert && (
              <Text
                style={[
                  styles.alertDistancePill,
                  { color: isOverspeed ? "#FFFFFF" : theme.text },
                ]}
              >
                {formatMeters(activeAlert.distanceMeters)}
              </Text>
            )}
          </View>
          <Text
            style={[
              styles.alertTitleText,
              { color: isOverspeed ? "#FFFFFF" : theme.text },
            ]}
            numberOfLines={1}
          >
            {activeAlert ? activeAlert.title : "Exceeding Road Speed Limit"}
          </Text>
          <Text
            style={[
              styles.alertSubText,
              { color: isOverspeed ? "rgba(255,255,255,0.88)" : theme.textSecondary },
            ]}
            numberOfLines={1}
          >
            {activeAlert
              ? activeAlert.subtitle
              : `Current ${speedKmH} km/h • Limit ${speedLimit} km/h`}
          </Text>
        </View>

        {(activeAlert?.speedLimitKmH || speedLimit) &&
          renderSpeedSign(activeAlert?.speedLimitKmH || speedLimit, true)}
      </TouchableOpacity>
    );
  };

  const renderRadarModal = () => (
    <Modal
      visible={sheetVisible}
      animationType="slide"
      transparent
      onRequestClose={() => setSheetVisible(false)}
    >
      <View style={styles.modalBackdrop}>
        <TouchableOpacity
          style={StyleSheet.absoluteFillObject}
          activeOpacity={1}
          onPress={() => setSheetVisible(false)}
        />
        <View
          style={[
            styles.modalSheet,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View style={[styles.sheetHandle, { backgroundColor: theme.borderStrong }]} />

          {/* Sheet Header */}
          <View style={styles.sheetHeaderRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>
                Road Radar & Sign Detector
              </Text>
              <Text style={[styles.sheetSub, { color: theme.textSecondary }]}>
                Live GPS speed cameras, police comms & regulatory signs
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.closeCircleBtn,
                { backgroundColor: theme.background, borderColor: theme.border },
              ]}
              onPress={() => setSheetVisible(false)}
            >
              <Ionicons name="close" size={18} color={theme.text} />
            </TouchableOpacity>
          </View>

          {/* Live Speedometer + Controls Row */}
          <View
            style={[
              styles.liveHudStrip,
              { backgroundColor: theme.surfaceMuted, borderColor: theme.border },
            ]}
          >
            <View style={styles.hudSpeedBlock}>
              <Text
                style={[
                  styles.hudSpeedValue,
                  { color: isOverspeed ? "#DC2626" : theme.text },
                ]}
              >
                {speedKmH}
              </Text>
              <Text style={[styles.hudSpeedUnit, { color: theme.textSecondary }]}>
                km/h
              </Text>
            </View>

            <View style={styles.hudSignBlock}>
              {renderSpeedSign(speedLimit, false)}
              <Text style={[styles.hudSignCaption, { color: theme.textSecondary }]}>
                LIMIT
              </Text>
            </View>

            <View style={styles.hudControlsCol}>
              <TouchableOpacity
                style={[
                  styles.hudActionChip,
                  {
                    backgroundColor: isArmed ? theme.evGreen : theme.primaryBtnBg,
                  },
                ]}
                onPress={handleToggleRadar}
              >
                <Ionicons
                  name={isArmed ? "radio" : "power"}
                  size={13}
                  color={isArmed ? theme.evGreenText : theme.primaryBtnText}
                />
                <Text
                  style={[
                    styles.hudActionChipText,
                    { color: isArmed ? theme.evGreenText : theme.primaryBtnText },
                  ]}
                >
                  {isArmed ? "Radar Armed" : "Arm Radar"}
                </Text>
              </TouchableOpacity>

              <View style={{ flexDirection: "row", gap: 6 }}>
                <TouchableOpacity
                  style={[
                    styles.hudSmallBtn,
                    { backgroundColor: "#FFFFFF", borderColor: theme.border },
                  ]}
                  onPress={() => setRadarVoiceEnabled(!(radar?.voiceEnabled ?? true))}
                >
                  <Ionicons
                    name={radar?.voiceEnabled ? "volume-high-outline" : "volume-mute-outline"}
                    size={14}
                    color={iconBlack}
                  />
                  <Text style={[styles.hudSmallBtnText, { color: iconBlack }]}>
                    {radar?.voiceEnabled ? "Voice" : "Muted"}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.hudSmallBtn,
                    { backgroundColor: "#FFFFFF", borderColor: theme.border },
                  ]}
                  onPress={refreshRoadRadar}
                >
                  {radar?.isScanning ? (
                    <ActivityIndicator size="small" color={iconBlack} />
                  ) : (
                    <Ionicons name="refresh-outline" size={14} color={iconBlack} />
                  )}
                  <Text style={[styles.hudSmallBtnText, { color: iconBlack }]}>
                    Scan
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Report Live Driver Alert Row */}
          <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
            REPORT LIVE SIGNAL AT YOUR GPS
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.reportRow}
          >
            {[
              { type: "speed_camera" as const, label: "Speed Camera", limit: 50 },
              { type: "police" as const, label: "Police Comms", limit: 40 },
              { type: "speed_bump" as const, label: "Speed Bump", limit: 30 },
              { type: "school_zone" as const, label: "School Zone", limit: 30 },
              { type: "hazard" as const, label: "Road Hazard", limit: 40 },
            ].map((btn) => {
              const meta = getSignMeta(btn.type);
              return (
                <TouchableOpacity
                  key={btn.type}
                  disabled={reporting}
                  onPress={() => handleQuickReport(btn.type, btn.limit)}
                  style={[
                    styles.reportChip,
                    {
                      backgroundColor: "#FFFFFF",
                      borderColor: theme.border,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={meta.mci}
                    size={16}
                    color={iconBlack}
                  />
                  <Text style={[styles.reportChipText, { color: iconBlack }]}>
                    {btn.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Live Detections List */}
          <View style={styles.detectionsHeaderRow}>
            <Text style={[styles.sectionLabel, { color: theme.textSecondary, marginTop: 0 }]}>
              NEARBY DETECTIONS ({radar?.detections.length || 0})
            </Text>
            {radar?.error && (
              <Text style={{ fontSize: 10, color: theme.textSecondary }}>
                {radar.error}
              </Text>
            )}
          </View>

          <ScrollView style={styles.detectionsList} showsVerticalScrollIndicator={false}>
            {!radar?.detections || radar.detections.length === 0 ? (
              <View
                style={[
                  styles.emptyBox,
                  { backgroundColor: theme.surfaceMuted, borderColor: theme.border },
                ]}
              >
                <Ionicons name="radio-outline" size={24} color={theme.textSecondary} />
                <Text style={[styles.emptyTitle, { color: theme.text }]}>
                  {isArmed
                    ? radar?.isScanning
                      ? "Scanning nearby roads..."
                      : "All clear within 2.5 km"
                    : "Radar standby"}
                </Text>
                <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                  {isArmed
                    ? "Speed cameras, police checkpoints, and traffic signs will alert automatically as you drive."
                    : "Tap Arm Radar to detect live speed cameras, police comms, and speed signs."}
                </Text>
              </View>
            ) : (
              radar.detections.map((d) => {
                const meta = getSignMeta(d.type);
                return (
                  <View
                    key={d.id}
                    style={[
                      styles.detectionRow,
                      { backgroundColor: theme.surfaceMuted, borderColor: theme.border },
                    ]}
                  >
                    <View
                      style={[
                        styles.detectionIconWrap,
                        { backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: theme.border },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={meta.mci}
                        size={18}
                        color={iconBlack}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={[styles.detectionTitle, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        {d.title}
                      </Text>
                      <Text
                        style={[styles.detectionSub, { color: theme.textSecondary }]}
                        numberOfLines={1}
                      >
                        {d.subtitle}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-end", gap: 3 }}>
                      <Text style={[styles.detectionDist, { color: theme.text }]}>
                        {formatMeters(d.distanceMeters)}
                      </Text>
                      {d.speedLimitKmH ? (
                        <Text style={[styles.detectionLimit, { color: theme.text }]}>
                          {d.speedLimitKmH} km/h
                        </Text>
                      ) : null}
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );

  if (variant === "card") {
    return (
      <View style={{ marginBottom: 14 }}>
        <View
          style={[
            styles.inlineCard,
            {
              backgroundColor: theme.surface,
              borderColor: isOverspeed ? "#DC2626" : theme.border,
            },
          ]}
        >
          <View style={styles.inlineTopRow}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
              <View
                style={[
                  styles.radarIconBox,
                  {
                    backgroundColor: "#FFFFFF",
                    borderColor: theme.border,
                  },
                ]}
              >
                <Ionicons
                  name="radio-outline"
                  size={18}
                  color={iconBlack}
                />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.inlineTitle, { color: theme.text }]} numberOfLines={1}>
                  Road Radar & Sign Detector
                </Text>
                <Text style={[styles.inlineSub, { color: theme.textSecondary }]} numberOfLines={1}>
                  {isArmed
                    ? `${speedKmH} km/h • ${radar?.detections.length || 0} nearby${radar?.backgroundEnabled ? " • BG Always" : ""}`
                    : "Speed cameras, police comms & road sign alerts"}
                </Text>
              </View>
            </View>

            {isArmed && renderSpeedSign(speedLimit, true)}
          </View>

          <View style={styles.inlineActionsRow}>
            <TouchableOpacity
              style={[
                styles.inlinePrimaryBtn,
                {
                  backgroundColor: "#FFFFFF",
                  borderWidth: 1,
                  borderColor: "#09090B",
                },
              ]}
              onPress={handleToggleRadar}
              activeOpacity={0.85}
            >
              <Ionicons
                name={isArmed ? "radio" : "shield-checkmark-outline"}
                size={14}
                color={iconBlack}
              />
              <Text
                style={[
                  styles.inlinePrimaryBtnText,
                  { color: iconBlack },
                ]}
              >
                {isArmed ? "Radar ON" : "Start Radar"}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.inlineSecondaryBtn,
                { backgroundColor: "#FFFFFF", borderColor: theme.border },
              ]}
              onPress={() => setSheetVisible(true)}
              activeOpacity={0.85}
            >
              <Ionicons name="list-outline" size={14} color={iconBlack} />
              <Text style={[styles.inlineSecondaryBtnText, { color: iconBlack }]}>
                Alerts & Report
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {renderActiveAlertBanner()}
        {renderRadarModal()}
      </View>
    );
  }

  // Default: "map" floating overlay variant
  return (
    <View style={styles.mapOverlayWrap} pointerEvents="box-none">
      <View style={styles.mapPillRow} pointerEvents="box-none">
        {/* Live Speed & Limit Pill */}
        {isArmed && (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => setSheetVisible(true)}
            style={[
              styles.speedCapsule,
              {
                backgroundColor: isOverspeed
                  ? "#DC2626"
                  : theme.isDark
                  ? "rgba(18, 18, 22, 0.95)"
                  : "rgba(255, 255, 255, 0.96)",
                borderColor: isOverspeed ? "#EF4444" : theme.border,
              },
            ]}
          >
            <View style={{ alignItems: "center", minWidth: 34 }}>
              <Text
                style={[
                  styles.speedCapsuleVal,
                  { color: isOverspeed ? "#FFFFFF" : theme.text },
                ]}
              >
                {speedKmH}
              </Text>
              <Text
                style={[
                  styles.speedCapsuleUnit,
                  { color: isOverspeed ? "#FEE2E2" : theme.textSecondary },
                ]}
              >
                km/h
              </Text>
            </View>
            {renderSpeedSign(speedLimit, true)}
          </TouchableOpacity>
        )}

        {/* Radar Arm Toggle Pill */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={handleToggleRadar}
          style={[
            styles.radarTogglePill,
            {
              backgroundColor: "#FFFFFF",
              borderColor: isArmed ? "#09090B" : theme.border,
            },
          ]}
        >
          <View
            style={[
              styles.radarDot,
              { backgroundColor: isArmed ? "#09090B" : theme.textMuted },
            ]}
          />
          <Ionicons
            name="radio-outline"
            size={14}
            color={iconBlack}
          />
          <Text
            style={[
              styles.radarToggleText,
              { color: iconBlack },
            ]}
          >
            {isArmed
              ? `Radar (${radar?.detections.length || 0})`
              : "Radar"}
          </Text>
        </TouchableOpacity>

        {/* Report / Detections Sheet Button */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => setSheetVisible(true)}
          style={[
            styles.radarReportCircle,
            {
              backgroundColor: "#FFFFFF",
              borderColor: theme.border,
            },
          ]}
        >
          <Ionicons name="add" size={18} color={iconBlack} />
        </TouchableOpacity>
      </View>

      {renderActiveAlertBanner()}
      {renderRadarModal()}
    </View>
  );
};

const styles = StyleSheet.create({
  mapOverlayWrap: {
    width: "100%",
    paddingHorizontal: 16,
    gap: 8,
  },
  mapPillRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  speedCapsule: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 24,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 5,
  },
  speedCapsuleVal: {
    fontSize: 16,
    fontWeight: "800",
    lineHeight: 18,
  },
  speedCapsuleUnit: {
    fontSize: 9,
    fontWeight: "600",
  },
  speedLimitSign: {
    backgroundColor: "#FFFFFF",
    borderColor: "#DC2626",
    alignItems: "center",
    justifyContent: "center",
  },
  speedLimitText: {
    color: "#09090B",
    fontWeight: "800",
  },
  radarTogglePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 22,
    borderWidth: 1,
    marginLeft: "auto",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 5,
  },
  radarDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  radarToggleText: {
    fontSize: 12,
    fontWeight: "700",
  },
  radarReportCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 5,
  },
  alertBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1.5,
    marginTop: 6,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 6,
  },
  alertIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  alertBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 1,
  },
  alertCategoryTag: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  alertDistancePill: {
    fontSize: 11,
    fontWeight: "800",
  },
  alertTitleText: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  alertSubText: {
    fontSize: 11,
    marginTop: 1,
  },
  inlineCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
  },
  inlineTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  radarIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  inlineTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  inlineSub: {
    fontSize: 11.5,
    marginTop: 2,
  },
  inlineActionsRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 12,
  },
  inlinePrimaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
  },
  inlinePrimaryBtnText: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  inlineSecondaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  inlineSecondaryBtnText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.48)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 32,
    maxHeight: "82%",
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 14,
  },
  sheetHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: "700",
  },
  sheetSub: {
    fontSize: 12,
    marginTop: 2,
  },
  closeCircleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  liveHudStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    marginBottom: 14,
  },
  hudSpeedBlock: {
    alignItems: "center",
    minWidth: 56,
  },
  hudSpeedValue: {
    fontSize: 28,
    fontWeight: "800",
    lineHeight: 30,
  },
  hudSpeedUnit: {
    fontSize: 10,
    fontWeight: "600",
  },
  hudSignBlock: {
    alignItems: "center",
    gap: 3,
  },
  hudSignCaption: {
    fontSize: 9,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  hudControlsCol: {
    flex: 1,
    gap: 6,
  },
  hudActionChip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    borderRadius: 10,
  },
  hudActionChipText: {
    fontSize: 12,
    fontWeight: "700",
  },
  hudSmallBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
  },
  hudSmallBtnText: {
    fontSize: 11,
    fontWeight: "600",
  },
  sectionLabel: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.6,
    marginBottom: 8,
    marginTop: 2,
  },
  reportRow: {
    gap: 8,
    paddingBottom: 14,
  },
  reportChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
  },
  reportChipText: {
    fontSize: 12,
    fontWeight: "600",
  },
  detectionsHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  detectionsList: {
    maxHeight: 260,
  },
  emptyBox: {
    alignItems: "center",
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  emptySub: {
    fontSize: 12,
    textAlign: "center",
    lineHeight: 17,
  },
  detectionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 11,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
  },
  detectionIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  detectionTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  detectionSub: {
    fontSize: 11,
    marginTop: 1,
  },
  detectionDist: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  detectionLimit: {
    fontSize: 10.5,
    fontWeight: "700",
  },
});
