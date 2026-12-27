// Use your machine's LAN IP so both emulator and physical devices can connect.
// Find yours with: ipconfig | findstr IPv4
// Override per-environment with EXPO_PUBLIC_API_URL (e.g. local testing).
export const BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'http://13.50.231.82:3010/api';
