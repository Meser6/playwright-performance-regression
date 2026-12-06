// Aggregation and statistics (08).
export { Aggregator, addKeyedApiRequest, addKeyedRequest } from './aggregator.ts';
export type {
  AggregatorOptions,
  EnrichedApiRequestSample,
  Aggregates,
  ConfirmationFailedTest,
  PassKeys,
  SegmentKind,
  StatsIssue,
  StatsIssueCode,
} from './aggregator.ts';
export {
  ENV_FACTOR_MIN_KEYS,
  MAX_PASS_MEDIANS,
  MODE_GAP_FACTOR,
  approximateTolerance,
  detectableChange,
  environmentFactor,
  keyBaseline,
  kindBaselines,
  minDetectableChange,
  modesThreshold,
  passExceedance,
  passModes,
  shrunkSpread,
  tolerance,
  typicalSpread,
} from './baseline.ts';
export type {
  BaselineClass,
  EnvironmentFactorValue,
  KeyBaseline,
  KeyPasses,
  MethodSettings,
  PassData,
  PassExceedance,
  PassModes,
  TypicalSpread,
} from './baseline.ts';
export { ABORT_FAILURE_TEXTS, compileStatusMatcher, requestStatusLabel } from './classification.ts';
export { WILSON_Z, apdex, apdexCounts, exceedingShare, wilsonBounds } from './functions.ts';
export { isFailedTest, resultId, sampleId, testIdentity } from './identity.ts';
export type {
  EnrichedRequestSample,
  EnrichedStepSample,
  SampleKind,
  TestMeta,
} from './identity.ts';
export {
  HISTOGRAM_MANTISSAS,
  HISTOGRAM_MAX_BINS,
  HISTOGRAM_STEPS_PER_DECADE,
  histogram,
  histogramEdge,
} from './histogram.ts';
export type { Histogram } from './histogram.ts';
export { LN2, LOG_FLOOR_MS, SQRT2, SQRT_HALF, exp, ln, logMs } from './log.ts';
export { percentile, percentileNames } from './percentile.ts';
export { BottomK } from './sampling.ts';
export {
  MAX_TESTS,
  MAX_WATERFALLS,
  MAX_WATERFALL_REQUESTS,
  TestBreakdownBuilder,
} from './test-breakdown.ts';
export type { TestBreakdownStats, TestCostStats } from './test-breakdown.ts';
export { isRoutedSample, trafficIssues } from './traffic.ts';
export type { TrafficAggregate } from './traffic.ts';
