/**
 * ADR-VC-002 boundary enforcement: `apps/vehicle-connect` must never import from `apps/web`
 * or PSAP agency session/CAD libraries.
 */
export default [
  {
    files: ["**/*.{ts,tsx,js,mjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/apps/web/**", "../web/**", "../../web/**", "../../../web/**"],
              message:
                "ADR-VC-002 violation: apps/vehicle-connect is strictly isolated from apps/web (PSAP console).",
            },
          ],
        },
      ],
    },
  },
];
