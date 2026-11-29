// Prevent Expo from treating the monorepo root as Metro's workspace root.
// Without this, getWatchFolders() adds the entire root node_modules (1.9GB+)
// plus every workspace package — which hangs bundling locally and on EAS.
process.env.EXPO_NO_METRO_WORKSPACE_ROOT = '1';

const { getDefaultConfig } = require('expo/metro-config');
const exclusionList = require('metro-config/src/defaults/exclusionList');
const path = require('path');
const { patchExpoRouterPackage } = require('./scripts/patch-expo-router-ctx.js');
const {
  extraNodeModulesForWorkspace,
  resolveSharedPackageModule,
  sharedPackageNodeModuleDir,
  resolvePinnedScreensDir,
  resolvePinnedReactNativeDir,
  resolvePinnedReactDir,
  resolveReactModule,
  duplicateReactBlockList,
  duplicateReactNativeBlockList,
  resolveReactNativeModule,
} = require('./scripts/metro-resolve-nested.js');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const sharedRoot = path.resolve(workspaceRoot, 'packages/shared');
const appDir = path.join(projectRoot, 'app');

// export:embed always loads this file. Patching here does not depend on
// babel-preset-expo being able to require.resolve('expo-router').
for (const dir of [
  path.join(projectRoot, 'node_modules', 'expo-router'),
  path.join(workspaceRoot, 'node_modules', 'expo-router'),
]) {
  patchExpoRouterPackage(dir, appDir);
}

const config = getDefaultConfig(projectRoot);

// Only crawl mobile + shared. Never crawl root node_modules or sibling apps.
config.watchFolders = [projectRoot, sharedRoot];

// Resolve hoisted deps from the workspace root without watching/crawling it.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// Walk node_modules next to the requiring file (e.g. buffer/node_modules/isarray).
// Root isarray is lockfile-dev:true, so EAS `npm ci --omit=dev` drops it; nested
// copies under buffer must still be visible. watchFolders above already prevent
// crawling the whole monorepo — do not disable hierarchical lookup.
// extraNodeModules aliases those polyfills into the project (preferring the
// copy materialized into apps/android-mobile/node_modules by eas-ensure-expo-pods).
config.resolver.disableHierarchicalLookup = false;
const pinnedScreens = resolvePinnedScreensDir(projectRoot, workspaceRoot);
const pinnedReactNative = resolvePinnedReactNativeDir(projectRoot, workspaceRoot);
const pinnedReact = resolvePinnedReactDir(projectRoot, workspaceRoot);

config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules ?? {}),
  ...extraNodeModulesForWorkspace(projectRoot, workspaceRoot),
  // Override Expo tsconfig-path mapping to packages/shared/src (breaks .js specifiers).
  'rapid-cortex-shared': sharedPackageNodeModuleDir(sharedRoot),
  // Root can hoist react-native-screens@4.26 (RN 0.81 codegen). SDK 53 needs 4.11.x.
  ...(pinnedScreens ? { 'react-native-screens': pinnedScreens } : {}),
  ...(pinnedReactNative ? { 'react-native': pinnedReactNative } : {}),
  // Root often hoists react@19.2 for web; RN 0.79 renderer is 19.0.0 only.
  ...(pinnedReact ? { react: pinnedReact } : {}),
};

const upstreamResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const shared = resolveSharedPackageModule(moduleName, sharedRoot);
  if (shared) {
    return shared;
  }
  const react = resolveReactModule(moduleName, pinnedReact);
  if (react) {
    return react;
  }
  const rn = resolveReactNativeModule(moduleName, pinnedReactNative);
  if (rn) {
    return rn;
  }
  if (upstreamResolveRequest) {
    return upstreamResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

// Watchman hangs on this volume path ("Mac Mini" + large monorepo). Use Node FS crawl.
config.resolver.useWatchman = false;
config.maxWorkers = 2;

const localVolumeCrawlSkip =
  process.env.EAS_BUILD === 'true'
    ? []
    : [
        // Local Debug only. Skip heavy native trees that hang Node FS crawl on
        // this USB volume. Do NOT block project node_modules — packages like
        // query-string / react-native-ble-plx live only there (not hoisted),
        // and blockListing them makes index.bundle return 500 → phone timeout.
        // Match the directory itself so the Node crawler never descends into it
        // (a trailing-slash-only pattern still lets the crawler stat the folder).
        new RegExp(`${escapeRegExp(projectRoot)}[/\\\\]ios[/\\\\]Pods(?:[/\\\\].*)?`),
        new RegExp(`${escapeRegExp(projectRoot)}[/\\\\]ios[/\\\\]build(?:[/\\\\].*)?`),
        new RegExp(`${escapeRegExp(projectRoot)}[/\\\\]android(?:[/\\\\].*)?`),
      ];

config.resolver.blockList = exclusionList([
  // Vitest files under app/ are picked up by expo-router require.context
  // (EAS 38: node:fs from app/index.boot.test.ts failed export:embed).
  /[/\\][^/\\]+\.(test|spec)\.(ts|tsx|js|jsx)$/,
  new RegExp(
    `${escapeRegExp(workspaceRoot)}[/\\\\]apps[/\\\\](?!android-mobile(?:[/\\\\]|$)).*`
  ),
  new RegExp(
    `${escapeRegExp(workspaceRoot)}[/\\\\]packages[/\\\\](?!shared(?:[/\\\\]|$)).*`
  ),
  // Shared TS sources use ESM `.js` specifiers Metro cannot rewrite.
  new RegExp(`${escapeRegExp(sharedRoot)}[/\\\\]src[/\\\\].*`),
  new RegExp(`${escapeRegExp(workspaceRoot)}[/\\\\]infra[/\\\\].*`),
  new RegExp(`${escapeRegExp(workspaceRoot)}[/\\\\]scripts[/\\\\].*`),
  new RegExp(`${escapeRegExp(workspaceRoot)}[/\\\\]docs[/\\\\].*`),
  ...duplicateReactNativeBlockList(pinnedReactNative, projectRoot, workspaceRoot),
  ...duplicateReactBlockList(pinnedReact, projectRoot, workspaceRoot),
  // Local Xcode Debug: Metro crawls watchFolders before it emits index.bundle.
  // ios/Pods on this volume never finished, so the phone timed out on
  // http://192.168.68.54:8081/index.bundle with 0 bytes.
  ...localVolumeCrawlSkip,
]);

module.exports = config;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
