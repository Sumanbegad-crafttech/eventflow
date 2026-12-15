import type { Config } from "@react-router/dev/config";
import { vercelPreset } from "@vercel/react-router/vite";

const useVercelPreset = Boolean(
  process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.REACT_ROUTER_VERCEL === "1",
);

export default {
  ssr: true,
  presets: useVercelPreset ? [vercelPreset()] : [],
} satisfies Config;
