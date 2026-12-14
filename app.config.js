require("dotenv").config();
require("dotenv").config({ path: "./app/.env" });
process.env.RNMAPBOX_MAPS_DOWNLOAD_TOKEN ||= process.env.RNMAPBOX_DOWNLOAD_TOKEN;

module.exports = ({ config }) => {
  const downloadToken = process.env.RNMAPBOX_MAPS_DOWNLOAD_TOKEN;
  const accessToken = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN;
  const googleMapsApiKey = (
    process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    ""
  ).trim();

  return {
    ...config,
    android: {
      ...config.android,
      ...(googleMapsApiKey
        ? {
            config: {
              ...(config.android && config.android.config),
              googleMaps: {
                ...((config.android &&
                  config.android.config &&
                  config.android.config.googleMaps) ||
                  {}),
                apiKey: googleMapsApiKey,
              },
            },
          }
        : {}),
    },
    extra: {
      ...config.extra,
      mapboxAccessToken: accessToken,
    },
    plugins: [
      ...(config.plugins ?? []),
      ...(downloadToken
        ? ["@rnmapbox/maps"]
        : []),
      [
        "react-native-ble-plx",
        {
          isBackgroundEnabled: false,
          modes: ["peripheral", "central"],
          bluetoothAlwaysPermission: "Allow ParkZone to connect to nearby parking and charging devices via Bluetooth.",
        },
      ],
    ],
  };
};
