import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    test: {
      env: env,
      watch: false,
      projects: [
        {
          extends: true,
          test: {
            name: "unit",
            include: ["tests/**/*.test.ts"],
            exclude: ["tests/**/*.integration.test.ts"],
          },
        },
        {
          extends: true,
          test: {
            name: "integration",
            include: ["tests/**/*.integration.test.ts"],
          },
        },
      ],
    },
  };
});
