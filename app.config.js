require("dotenv").config();
require("dotenv").config({ path: "./app/.env" });

module.exports = ({ config }) => {
  const geminiApiKey =
    process.env.EXPO_PUBLIC_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    "";

  return {
    ...config,
    extra: {
      ...(config.extra ?? {}),
      geminiApiKey,
    },
    plugins: [
      ...(config.plugins ?? []),
      "expo-audio",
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
