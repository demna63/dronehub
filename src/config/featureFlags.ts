/**
 * Off until the tool sites read `#build=` (BuildSpec v1). See
 * docs/buildspec-integration.md for what each repo has to add.
 */
export const FEATURE_FLAGS = {
  buildSpecDeepLinkPid: false,
  buildSpecDeepLinkVtx: false,
} as const;
