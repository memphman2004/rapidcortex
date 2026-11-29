import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // Ensure globs (`apps/**`, `packages/**`) resolve from the repo root when Vitest is launched from app workspaces (e.g. `apps/web`).
  root: repoRoot,
  resolve: {
    // Array form: order matters, first match wins.
    alias: [
      { find: "@", replacement: path.resolve(repoRoot, "apps/web") },
      {
        find: "rapid-cortex-integrations/cad",
        replacement: path.resolve(repoRoot, "packages/integrations/cad/index.ts"),
      },
      {
        find: "rapid-cortex-shared/auth/rapid-cortex-roles",
        replacement: path.resolve(repoRoot, "packages/shared/src/auth/rapid-cortex-roles.ts"),
      },
      {
        find: "rapid-cortex-shared/tenancy/principal",
        replacement: path.resolve(repoRoot, "packages/shared/src/tenancy/principal.ts"),
      },
      {
        find: "rapid-cortex-shared/dist/tenancy/principal",
        replacement: path.resolve(repoRoot, "packages/shared/src/tenancy/principal.ts"),
      },
      { find: "rapid-cortex-shared/types", replacement: path.resolve(repoRoot, "packages/shared/src/types.ts") },
      {
        find: "rapid-cortex-shared/pinpoint-surge",
        replacement: path.resolve(repoRoot, "packages/shared/src/pinpoint-surge/index.ts"),
      },
      // Any other package subpath export (`rapid-cortex-shared/auth/password-policy`, …) maps to its source file.
      {
        find: /^rapid-cortex-shared\/dist\/(.+)$/,
        replacement: path.resolve(repoRoot, "packages/shared/src") + "/$1",
      },
      {
        find: /^rapid-cortex-shared\/(.+)$/,
        replacement: path.resolve(repoRoot, "packages/shared/src") + "/$1",
      },
      // Bare package name only (exact match), so subpaths are never appended to index.ts.
      { find: /^rapid-cortex-shared$/, replacement: path.resolve(repoRoot, "packages/shared/src/index.ts") },
    ],
  },
  test: {
    environment: "node",
    include: [
      "packages/**/*.{test,spec}.{ts,tsx}",
      "apps/**/*.{test,spec}.{ts,tsx}",
      "scripts/**/*.{test,spec}.{ts,tsx}",
    ],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/cypress/**",
      "**/.{idea,git,cache,output,temp}/**",
    ],
    passWithNoTests: false,
    setupFiles: ["./apps/api/src/handlers/vitest-handler-env.setup.ts"],
  },
});
