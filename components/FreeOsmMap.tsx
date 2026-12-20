import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { StyleSheet, View } from "react-native";
import { WebView, WebViewMessageEvent } from "react-native-webview";

export interface LatLngPoint {
  latitude: number;
  longitude: number;
}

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

export interface FreeOsmMarkerItem {
  id: string;
  latitude: number;
  longitude: number;
  label?: string;
  kind: "parking" | "ev" | "ev_pin" | "radar_camera" | "radar_police" | "radar_sign";
  isSelected?: boolean;
}

export interface FreeOsmMapHandle {
  animateToRegion: (
    region: {
      latitude: number;
      longitude: number;
      latitudeDelta?: number;
      longitudeDelta?: number;
    },
    duration?: number
  ) => void;
  fitToCoordinates: (
    coords: LatLngPoint[],
    options?: {
      edgePadding?: { top?: number; right?: number; bottom?: number; left?: number };
      animated?: boolean;
    }
  ) => void;
}

interface FreeOsmMapProps {
  initialRegion: {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
  };
  isDark?: boolean;
  userCoordinate?: LatLngPoint | null;
  markers?: FreeOsmMarkerItem[];
  routeCoords?: LatLngPoint[];
  routeColor?: string;
  routeMidpointLabel?: string;
  showOriginDest?: boolean;
  destCoordinate?: LatLngPoint | null;
  onMarkerPress?: (id: string) => void;
  onMapReady?: () => void;
}

function deltaToZoom(delta?: number): number {
  if (!delta || !Number.isFinite(delta) || delta <= 0) return 14;
  const z = Math.round(Math.log2(360 / delta));
  return Math.min(18, Math.max(4, z));
}

export const FreeOsmMap = forwardRef<FreeOsmMapHandle, FreeOsmMapProps>(
  (
    {
      initialRegion,
      isDark = false,
      userCoordinate,
      markers = [],
      routeCoords = [],
      routeColor = "#09090B",
      routeMidpointLabel = "",
      showOriginDest = false,
      destCoordinate,
      onMarkerPress,
      onMapReady,
    },
    ref
  ) => {
    const webViewRef = useRef<WebView>(null);
    const [webReady, setWebReady] = useState(false);

    const initialZoom = deltaToZoom(initialRegion.latitudeDelta);

    const html = useMemo(() => {
      const initLat = isValidMapCoordinate(initialRegion) ? initialRegion.latitude : -1.9536;
      const initLng = isValidMapCoordinate(initialRegion) ? initialRegion.longitude : 30.0606;

      return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    if (typeof L === "undefined") {
      document.write('<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css" />');
      document.write('<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"><\\/script>');
    }
  </script>
  <style>
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body, #map {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: ${isDark ? "#121215" : "#F4F4F6"};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .leaflet-control-attribution {
      font-size: 9px !important;
      opacity: 0.65;
      background: transparent !important;
    }
    .pz-dark-tiles .leaflet-tile-pane {
      filter: invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%);
    }
    .pz-marker-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
      transform: translate(-50%, -100%);
      pointer-events: auto;
    }
    .pz-bubble {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 9px;
      border-radius: 16px;
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
      border: 1.5px solid;
      box-shadow: 0 3px 8px rgba(0, 0, 0, 0.22);
    }
    .pz-stem {
      width: 8px;
      height: 8px;
      border-radius: 4px;
      margin-top: 2px;
      border: 1.5px solid;
    }
    .pz-ev-pin {
      width: 34px;
      height: 34px;
      border-radius: 17px;
      border: 1.5px solid;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 3px 8px rgba(0, 0, 0, 0.25);
    }
    .pz-ev-stem {
      width: 5px;
      height: 5px;
      border-radius: 2.5px;
      margin-top: 2px;
    }
    .pz-radar-outer {
      width: 44px;
      height: 44px;
      border-radius: 22px;
      display: flex;
      align-items: center;
      justify-content: center;
      transform: translate(-50%, -50%);
    }
    .pz-radar-inner {
      width: 26px;
      height: 26px;
      border-radius: 13px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .pz-radar-dot {
      width: 12px;
      height: 12px;
      border-radius: 6px;
      border: 2px solid;
    }
    .pz-dist-pill {
      padding: 4px 8px;
      border-radius: 10px;
      font-size: 11px;
      font-weight: 700;
      color: #FFFFFF;
      background: #09090B;
      border: 1px solid rgba(255, 255, 255, 0.16);
      white-space: nowrap;
      box-shadow: 0 2px 6px rgba(0,0,0,0.28);
      transform: translate(-50%, -50%);
    }
    .pz-origin {
      width: 20px;
      height: 20px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 6px rgba(0,0,0,0.25);
      transform: translate(-50%, -50%);
    }
    .pz-origin-dot {
      width: 6px;
      height: 6px;
      border-radius: 3px;
    }
    .pz-dest-halo {
      width: 36px;
      height: 36px;
      border-radius: 18px;
      background: rgba(16, 185, 129, 0.22);
      display: flex;
      align-items: center;
      justify-content: center;
      transform: translate(-50%, -50%);
    }
    .pz-dest-dot {
      width: 24px;
      height: 24px;
      border-radius: 12px;
      background: #10B981;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #FFFFFF;
      font-size: 12px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    if (typeof L === "undefined") {
      document.getElementById("map").innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#71717A;font-size:13px;">Map tiles unavailable offline</div>';
    } else {
    var map = L.map("map", {
      zoomControl: false,
      attributionControl: true
    }).setView([${initLat}, ${initLng}], ${initialZoom});

    var tileProviders = [
      {
        url: "https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png",
        options: {
          maxZoom: 19,
          subdomains: "abc",
          attribution: "&copy; OpenStreetMap contributors"
        }
      },
      {
        url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
        options: {
          maxZoom: 19,
          attribution: "&copy; Esri &copy; OpenStreetMap"
        }
      },
      {
        url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        options: {
          maxZoom: 19,
          attribution: "&copy; OpenStreetMap contributors"
        }
      }
    ];
    var providerIndex = 0;
    var providerErrors = 0;
    var currentTileLayer = null;

    function attachTileLayer(idx) {
      if (currentTileLayer) {
        map.removeLayer(currentTileLayer);
      }
      var p = tileProviders[idx] || tileProviders[0];
      providerErrors = 0;
      currentTileLayer = L.tileLayer(p.url, p.options);
      currentTileLayer.on("tileerror", function() {
        providerErrors += 1;
        if (providerErrors >= 4 && providerIndex + 1 < tileProviders.length) {
          providerIndex += 1;
          attachTileLayer(providerIndex);
        }
      });
      currentTileLayer.addTo(map);
    }

    function setBaseTiles(dark) {
      var mapEl = document.getElementById("map");
      if (mapEl) {
        if (dark) {
          mapEl.classList.add("pz-dark-tiles");
        } else {
          mapEl.classList.remove("pz-dark-tiles");
        }
      }
      if (!currentTileLayer) {
        attachTileLayer(providerIndex);
      }
    }

    setBaseTiles(${isDark ? "true" : "false"});

    var markerLayer = L.layerGroup().addTo(map);
    var routeLayer = L.layerGroup().addTo(map);

    function esc(str) {
      return String(str || "").replace(/[&<>"']/g, function(c) {
        return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
      });
    }

    window.__pzUpdateState = function(state) {
      if (!state) return;
      var dark = Boolean(state.isDark);
      document.body.style.background = dark ? "#121215" : "#F4F4F6";
      if (window.__lastDark !== dark) {
        window.__lastDark = dark;
        setBaseTiles(dark);
      }

      markerLayer.clearLayers();
      routeLayer.clearLayers();

      // 1. Route Polylines
      var coords = Array.isArray(state.routeCoords) ? state.routeCoords : [];
      if (coords.length >= 2) {
        var latLngs = coords.map(function(c) { return [c.latitude, c.longitude]; });
        L.polyline(latLngs, {
          color: dark ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.16)",
          weight: 7,
          lineCap: "round",
          lineJoin: "round"
        }).addTo(routeLayer);

        L.polyline(latLngs, {
          color: state.routeColor || (dark ? "#FFFFFF" : "#09090B"),
          weight: 4,
          lineCap: "round",
          lineJoin: "round"
        }).addTo(routeLayer);

        if (state.routeMidpointLabel) {
          var mid = latLngs[Math.floor(latLngs.length / 2)];
          L.marker(mid, {
            interactive: false,
            icon: L.divIcon({
              className: "",
              iconSize: [0, 0],
              html: '<div class="pz-dist-pill">' + esc(state.routeMidpointLabel) + '</div>'
            })
          }).addTo(routeLayer);
        }

        if (state.showOriginDest && state.userCoordinate && state.destCoordinate) {
          var oBg = dark ? "#FFFFFF" : "#09090B";
          var oDot = dark ? "#09090B" : "#FFFFFF";
          L.marker([state.userCoordinate.latitude, state.userCoordinate.longitude], {
            interactive: false,
            icon: L.divIcon({
              className: "",
              iconSize: [0, 0],
              html: '<div class="pz-origin" style="background:' + oBg + ';"><div class="pz-origin-dot" style="background:' + oDot + ';"></div></div>'
            })
          }).addTo(routeLayer);

          L.marker([state.destCoordinate.latitude, state.destCoordinate.longitude], {
            interactive: false,
            icon: L.divIcon({
              className: "",
              iconSize: [0, 0],
              html: '<div class="pz-dest-halo"><div class="pz-dest-dot">&#10148;</div></div>'
            })
          }).addTo(routeLayer);
        }
      }

      // 2. User Radar Marker
      if (state.userCoordinate) {
        var outerBg = dark ? "rgba(255,255,255,0.15)" : "rgba(9,9,11,0.10)";
        var innerBg = dark ? "rgba(255,255,255,0.30)" : "rgba(9,9,11,0.22)";
        var dotBg = dark ? "#FFFFFF" : "#09090B";
        var dotBorder = dark ? "#121215" : "#FFFFFF";
        L.marker([state.userCoordinate.latitude, state.userCoordinate.longitude], {
          interactive: false,
          icon: L.divIcon({
            className: "",
            iconSize: [0, 0],
            html: '<div class="pz-radar-outer" style="background:' + outerBg + ';"><div class="pz-radar-inner" style="background:' + innerBg + ';"><div class="pz-radar-dot" style="background:' + dotBg + ';border-color:' + dotBorder + ';"></div></div></div>'
          })
        }).addTo(markerLayer);
      }

      // 3. Location / EV Markers
      var list = Array.isArray(state.markers) ? state.markers : [];
      list.forEach(function(m) {
        var sel = Boolean(m.isSelected);
        var htmlStr = "";
        if (m.kind === "radar_camera" || m.kind === "radar_police" || m.kind === "radar_sign") {
          var rIcon = m.kind === "radar_camera"
            ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#09090B" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>'
            : m.kind === "radar_police"
            ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#09090B" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>'
            : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#09090B" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
          var rLabel = m.label ? '<span style="margin-left:4px;font-size:10px;font-weight:800;color:#09090B;">' + esc(m.label) + '</span>' : '';
          htmlStr = '<div class="pz-marker-wrap"><div style="display:inline-flex;align-items:center;padding:4px 7px;border-radius:14px;background:#FFFFFF;border:1.5px solid #09090B;box-shadow:0 3px 8px rgba(0,0,0,0.22);">' + rIcon + rLabel + '</div></div>';
        } else if (m.kind === "ev_pin") {
          var badgeBg = sel ? (dark ? "#FFFFFF" : "#09090B") : (dark ? "#18181B" : "#F4F4F5");
          var badgeBorder = sel ? (dark ? "rgba(255,255,255,0.2)" : "rgba(0,0,0,0.2)") : (dark ? "rgba(255,255,255,0.24)" : "rgba(0,0,0,0.16)");
          var iconColor = sel ? (dark ? "#09090B" : "#FFFFFF") : "#10B981";
          var stemColor = sel ? "#10B981" : "#09090B";
          var boltSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="' + iconColor + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
          htmlStr = '<div class="pz-marker-wrap"><div class="pz-ev-pin" style="background:' + badgeBg + ';border-color:' + badgeBorder + ';">' + boltSvg + '</div><div class="pz-ev-stem" style="background:' + stemColor + ';"></div></div>';
        } else {
          var activeBg = dark ? "#FFFFFF" : "#09090B";
          var activeText = dark ? "#09090B" : "#FFFFFF";
          var surfBg = dark ? "#121215" : "#FFFFFF";
          var surfText = dark ? "#FFFFFF" : "#09090B";
          var borderCol = sel ? activeBg : (dark ? "rgba(255,255,255,0.24)" : "rgba(0,0,0,0.18)");
          var bg = sel ? activeBg : surfBg;
          var txt = sel ? activeText : surfText;
          var iconGlyph = m.kind === "ev"
            ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="' + txt + '" stroke="' + txt + '" stroke-width="1.5"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>'
            : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="' + txt + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 16H9m10 0h3v-3.15a1 1 0 0 0-.84-.99L16 11l-2.7-3.6a1 1 0 0 0-.8-.4H5.24a2 2 0 0 0-1.8 1.1l-.8 1.63A6 6 0 0 0 2 12.42V16h2"/><circle cx="6.5" cy="16.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/></svg>';
          var stemBg = sel ? activeBg : "#71717A";
          htmlStr = '<div class="pz-marker-wrap"><div class="pz-bubble" style="background:' + bg + ';border-color:' + borderCol + ';color:' + txt + ';">' + iconGlyph + '<span>' + esc(m.label) + '</span></div><div class="pz-stem" style="background:' + stemBg + ';border-color:' + surfBg + ';"></div></div>';
        }

        var marker = L.marker([m.latitude, m.longitude], {
          icon: L.divIcon({
            className: "",
            iconSize: [0, 0],
            html: htmlStr
          })
        });
        marker.on("click", function() {
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: "markerPress", id: m.id }));
          }
        });
        marker.addTo(markerLayer);
      });
    };

    window.__pzAnimateToRegion = function(region) {
      if (!region) return;
      var z = Math.min(18, Math.max(4, Math.round(Math.log2(360 / (region.latitudeDelta || 0.03)))));
      map.flyTo([region.latitude, region.longitude], z, { duration: 0.45 });
    };

    window.__pzFitToCoords = function(coords, padding) {
      if (!Array.isArray(coords) || coords.length === 0) return;
      var bounds = L.latLngBounds(coords.map(function(c) { return [c.latitude, c.longitude]; }));
      map.fitBounds(bounds, {
        paddingTopLeft: [padding.left || 40, padding.top || 140],
        paddingBottomRight: [padding.right || 40, padding.bottom || 200],
        animate: true
      });
    };

    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: "mapReady" }));
    }
    }
  </script>
</body>
</html>`;
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        animateToRegion: (region) => {
          if (!webReady || !isValidMapCoordinate(region)) return;
          webViewRef.current?.injectJavaScript(
            `window.__pzAnimateToRegion(${JSON.stringify(region)}); true;`
          );
        },
        fitToCoordinates: (coords, options) => {
          const valid = sanitizePolylineCoords(coords);
          if (!webReady || valid.length === 0) return;
          const padding = options?.edgePadding || {};
          webViewRef.current?.injectJavaScript(
            `window.__pzFitToCoords(${JSON.stringify(valid)}, ${JSON.stringify(padding)}); true;`
          );
        },
      }),
      [webReady]
    );

    useEffect(() => {
      if (!webReady) return;
      const validMarkers = markers.filter((m) => isValidMapCoordinate(m));
      const validRoute = sanitizePolylineCoords(routeCoords);
      const validUser = isValidMapCoordinate(userCoordinate) ? userCoordinate : null;
      const validDest = isValidMapCoordinate(destCoordinate) ? destCoordinate : null;

      const payload = {
        isDark,
        userCoordinate: validUser,
        markers: validMarkers,
        routeCoords: validRoute,
        routeColor,
        routeMidpointLabel,
        showOriginDest,
        destCoordinate: validDest,
      };
      webViewRef.current?.injectJavaScript(
        `window.__pzUpdateState(${JSON.stringify(payload)}); true;`
      );
    }, [
      webReady,
      isDark,
      userCoordinate,
      markers,
      routeCoords,
      routeColor,
      routeMidpointLabel,
      showOriginDest,
      destCoordinate,
    ]);

    const handleMessage = (event: WebViewMessageEvent) => {
      try {
        const msg = JSON.parse(event.nativeEvent.data);
        if (msg?.type === "mapReady") {
          setWebReady(true);
          onMapReady?.();
        } else if (msg?.type === "markerPress" && typeof msg.id === "string") {
          onMarkerPress?.(msg.id);
        }
      } catch {
        // ignore malformed bridge message
      }
    };

    return (
      <View style={[StyleSheet.absoluteFillObject, { backgroundColor: isDark ? "#121215" : "#F4F4F6" }]}>
        <WebView
          ref={webViewRef}
          source={{ html, baseUrl: "https://parkzone.app" }}
          style={StyleSheet.absoluteFillObject}
          originWhitelist={["*"]}
          javaScriptEnabled={true}
          domStorageEnabled={true}
          mixedContentMode="always"
          setSupportMultipleWindows={false}
          overScrollMode="never"
          bounces={false}
          scrollEnabled={false}
          onRenderProcessGone={() => setWebReady(false)}
          onMessage={handleMessage}
        />
      </View>
    );
  }
);
