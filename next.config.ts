import type { NextConfig } from "next";
const config: NextConfig = {
  serverExternalPackages: ["bullmq", "ioredis", "pg"],
};
export default config;
