require("dotenv").config();
require("dotenv").config({ path: "./app/.env" });

module.exports = ({ config }) => {
  return {
    ...config,
    plugins: [
      ...(config.plugins ?? []),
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
