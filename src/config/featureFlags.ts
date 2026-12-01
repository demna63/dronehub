/**
 * Each flag stays off until its tool site reads `#build=` (BuildSpec v1). See
 * docs/buildspec-integration.md for what each repo has to add.
 * PID: on since 2026-12-01 (pid-dronehub.ge reads #build= and &return=).
 */
export const FEATURE_FLAGS = {
  buildSpecDeepLinkPid: true,
  buildSpecDeepLinkVtx: false,
} as const;
