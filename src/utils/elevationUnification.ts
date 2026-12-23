import {
  CrossSectionSample,
  ElevationEstimationMethod,
  ElevationUnificationConfig,
  ElevationUnificationSettings,
  SequentialMergeMethod,
  StationMergePair,
  StationMergeStep,
  StationSetup,
  SurveyJob,
  SurveyPoint,
} from '../types/survey';
import {buildStationGroups} from './stationGroups';
import {fmtCoord, fmtDist, fmtHeight, getActiveCalc} from './rounding';
import {radToDeg} from './surveyMath';

export const DEFAULT_ELEVATION_UNIFICATION_SETTINGS: ElevationUnificationSettings = {
  baseStationKey: undefined,
  xyToleranceM: 0.02,
  estimationMethod: 'ols',
  sequentialMethod: 'mean',
  huberDeltaM: 0.01,
  outlierThresholdM: 0.015,
  includeCrossSectionSamples: true,
  includeRawObservations: true,
};

export function createDefaultElevationUnificationConfig(): ElevationUnificationConfig {
  return {
    workflowMode: 'sequential',
    mergeSteps: [],
    stationColors: {},
    settings: {...DEFAULT_ELEVATION_UNIFICATION_SETTINGS},
    adoptedPairKeys: [],
    excludedPairKeys: [],
    pairWeights: {},
    manualStations: [],
    manualObservations: [],
  };
}

export function normalizeElevationUnificationConfig(
  raw?: Partial<ElevationUnificationConfig>
): ElevationUnificationConfig {
  const s = raw?.settings;
  const clampNum = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const normalizeSeqMethod = (m: unknown): SequentialMergeMethod =>
    m === 'median' || m === 'huber' ? m : 'mean';
  return {
    workflowMode: raw?.workflowMode === 'network' ? 'network' : 'sequential',
    mergeSteps: Array.isArray(raw?.mergeSteps)
      ? raw!.mergeSteps.map((st) => ({
          ...st,
          method:
            st.method === 'mean' || st.method === 'median' || st.method === 'huber'
              ? st.method
              : undefined,
          pairs: Array.isArray(st.pairs)
            ? st.pairs.map((p) => ({
                ...p,
                weight:
                  typeof p.weight === 'number' && Number.isFinite(p.weight) && p.weight > 0
                    ? Math.min(10, Math.max(0.05, p.weight))
                    : undefined,
              }))
            : [],
        }))
      : [],
    stationColors:
      raw?.stationColors && typeof raw.stationColors === 'object'
        ? {...raw.stationColors}
        : {},
    settings: {
      baseStationKey: s?.baseStationKey || undefined,
      kbmTargetType:
        s?.kbmTargetType === 'obs' || s?.kbmTargetType === 'station'
          ? s.kbmTargetType
          : undefined,
      kbmObsId: s?.kbmObsId || undefined,
      kbmPointName: s?.kbmPointName || undefined,
      kbmBenchmarkZ:
        typeof s?.kbmBenchmarkZ === 'number' && Number.isFinite(s.kbmBenchmarkZ)
          ? s.kbmBenchmarkZ
          : undefined,
      xyToleranceM: clampNum(
        s?.xyToleranceM,
        DEFAULT_ELEVATION_UNIFICATION_SETTINGS.xyToleranceM,
        0.001,
        10
      ),
      estimationMethod: s?.estimationMethod === 'huber' ? 'huber' : 'ols',
      sequentialMethod: normalizeSeqMethod(s?.sequentialMethod),
      huberDeltaM: clampNum(
        s?.huberDeltaM,
        DEFAULT_ELEVATION_UNIFICATION_SETTINGS.huberDeltaM,
        0.001,
        1
      ),
      outlierThresholdM: clampNum(
        s?.outlierThresholdM,
        DEFAULT_ELEVATION_UNIFICATION_SETTINGS.outlierThresholdM,
        0.001,
        5
      ),
      includeCrossSectionSamples: s?.includeCrossSectionSamples ?? true,
      includeRawObservations: s?.includeRawObservations ?? true,
    },
    adoptedPairKeys: Array.isArray(raw?.adoptedPairKeys)
      ? Array.from(new Set(raw!.adoptedPairKeys))
      : [],
    excludedPairKeys: Array.isArray(raw?.excludedPairKeys)
      ? Array.from(new Set(raw!.excludedPairKeys))
      : [],
    pairWeights:
      raw?.pairWeights && typeof raw.pairWeights === 'object' ? {...raw.pairWeights} : {},
    manualStations: Array.isArray(raw?.manualStations) ? [...raw!.manualStations] : [],
    manualObservations: Array.isArray(raw?.manualObservations)
      ? [...raw!.manualObservations]
      : [],
    lastCalculatedAt: raw?.lastCalculatedAt,
  };
}

export interface UnifiedStationRecord {
  key: string;
  name: string;
  stationX?: number;
  stationY?: number;
  stationZ: number;
  hi: number;
  isManual: boolean;
  isCurrent: boolean;
  setupAt?: string;
  obsCount: number;
}

export interface UnifiedObservationRecord {
  id: string;
  source: 'observation' | 'cross_section' | 'manual';
  sourceId: string;
  pointId?: string;
  stationKey: string;
  stationName: string;
  pointName: string;
  x: number;
  y: number;
  observedZ: number;
  stationZ: number;
  hi: number;
  ht: number;
  sd: number;
  vaRad: number;
  observedAt: string;
  code?: string;
}

export type DuplicateMatchReason = 'same_name' | 'xy_near';

export type DuplicatePairStatus =
  | 'auto_confirmed'
  | 'xy_candidate'
  | 'name_mismatch_warning'
  | 'ambiguous_candidate';

export interface DuplicatePointPair {
  pairKey: string;
  obsAId: string;
  obsBId: string;
  stationAKey: string;
  stationAName: string;
  stationBKey: string;
  stationBName: string;
  pointNameA: string;
  pointNameB: string;
  displayLabel: string;
  xA: number;
  yA: number;
  zA: number;
  xB: number;
  yB: number;
  zB: number;
  /** Horizontal distance sqrt((X1-X2)^2 + (Y1-Y2)^2) */
  horizontalDistM: number;
  /** Raw height difference Z_A - Z_B (positive means A is higher than B) */
  deltaZRawM: number;
  matchReason: DuplicateMatchReason;
  status: DuplicatePairStatus;
  warningMessage?: string;
  /** Default active before user override */
  defaultActive: boolean;
  /** User explicitly adopted (overrides non-default status) */
  userAdopted: boolean;
  /** User explicitly excluded */
  userExcluded: boolean;
  /** Whether included in the current network adjustment */
  active: boolean;
  /** User-configured base weight (default 1.0) */
  baseWeight: number;
  /** Effective weight after robust Huber weighting */
  effectiveWeight: number;
  /** Residual after adjustment: v_i = (Z_A + C_A) - (Z_B + C_B) */
  residualM: number | null;
  /** Residual under baseline OLS comparison */
  olsResidualM: number | null;
  /** Flagged as outlier candidate based on residual threshold */
  isOutlierCandidate: boolean;
  /** Reason text when flagged as outlier */
  outlierReason?: string;
}

export interface StationCorrectionResult {
  stationKey: string;
  stationName: string;
  stationZ: number;
  hi: number;
  obsCount: number;
  commonPairCount: number;
  activeCommonPairCount: number;
  isBase: boolean;
  connected: boolean;
  correctionM: number | null;
  olsCorrectionM: number | null;
  correctedStationZ: number | null;
  warning?: string;
}

export interface CorrectedObservationResult extends UnifiedObservationRecord {
  stationConnected: boolean;
  appliedCorrectionM: number | null;
  correctedZ: number | null;
}

export interface AdjustmentPassSummary {
  method: ElevationEstimationMethod;
  ok: boolean;
  usedPairCount: number;
  rmsM: number | null;
  weightedRmsM: number | null;
  maxAbsResidualM: number | null;
  iterations: number;
  correctionsByStation: Record<string, number | null>;
  residualsByPair: Record<string, number | null>;
  effectiveWeightsByPair: Record<string, number>;
  connectedStationKeys: string[];
  disconnectedStationKeys: string[];
  errors: string[];
  warnings: string[];
}

export interface ElevationUnificationWarning {
  level: 'error' | 'warn' | 'info';
  code: string;
  message: string;
}

export interface ElevationUnificationResult {
  config: ElevationUnificationConfig;
  baseStationKey: string | null;
  baseStationName: string | null;
  stations: UnifiedStationRecord[];
  stationCorrections: StationCorrectionResult[];
  rawObservations: UnifiedObservationRecord[];
  correctedObservations: CorrectedObservationResult[];
  duplicatePairs: DuplicatePointPair[];
  activePass: AdjustmentPassSummary;
  olsBaselinePass: AdjustmentPassSummary;
  usedPairCount: number;
  outlierCandidateCount: number;
  warnings: ElevationUnificationWarning[];
  canApplyCorrection: boolean;
}

export function makeCanonicalPairKey(obsId1: string, obsId2: string): string {
  return obsId1 < obsId2 ? `${obsId1}__${obsId2}` : `${obsId2}__${obsId1}`;
}

export function formatSignedMeters(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '---';
  const rounded = Math.abs(v) < 0.5 * Math.pow(10, -digits) ? 0 : v;
  const sign = rounded >= 0 ? '+' : '';
  return `${sign}${rounded.toFixed(digits)}m`;
}

/**
 * Extracts independent station-by-station observation records from SurveyJob + optional manual entries.
 * Never mutates the original SurveyJob data.
 */
export function extractStationsAndObservations(
  job: SurveyJob,
  config: ElevationUnificationConfig,
  extraCurrentSamples?: CrossSectionSample[]
): {stations: UnifiedStationRecord[]; observations: UnifiedObservationRecord[]} {
  const groups = buildStationGroups({
    station: job.station,
    stationHistory: job.stationHistory,
    observations: job.observations,
    rounds: job.rounds,
    crossSections: job.crossSections,
    points: job.points,
  });

  const stationMap = new Map<string, UnifiedStationRecord>();
  const stationSetupByKey = new Map<string, StationSetup>();

  const registerStation = (rec: UnifiedStationRecord, setup?: StationSetup) => {
    const existing = stationMap.get(rec.key);
    if (existing) {
      if (rec.isCurrent) existing.isCurrent = true;
      if (!existing.setupAt && rec.setupAt) existing.setupAt = rec.setupAt;
      if (setup && !stationSetupByKey.has(rec.key)) stationSetupByKey.set(rec.key, setup);
      return;
    }
    stationMap.set(rec.key, {...rec});
    if (setup) stationSetupByKey.set(rec.key, setup);
  };

  for (const grp of groups) {
    if (grp.key === 'unassigned') continue;
    const st = grp.stationSetup ?? (grp.isCurrent ? job.station : undefined);
    registerStation(
      {
        key: grp.key,
        name: st?.stationName || grp.stationName || 'ST',
        stationX: st && Number.isFinite(st.stationX) ? st.stationX : undefined,
        stationY: st && Number.isFinite(st.stationY) ? st.stationY : undefined,
        stationZ: st ? st.stationZ : 0,
        hi: st ? (st.hiUnset ? 0 : st.hi) : 0,
        isManual: false,
        isCurrent: grp.isCurrent,
        setupAt: st?.setupAt || grp.setupAt,
        obsCount: 0,
      },
      st
    );
  }

  for (const ms of config.manualStations ?? []) {
    registerStation({
      key: ms.key,
      name: ms.name,
      stationZ: ms.stationZ,
      hi: ms.hi,
      isManual: true,
      isCurrent: false,
      obsCount: 0,
    });
  }

  const resolveStationKey = (sessionId?: string, stationName?: string): string => {
    if (sessionId && stationMap.has(sessionId)) return sessionId;
    if (sessionId) {
      registerStation({
        key: sessionId,
        name: stationName || 'ST',
        stationZ: 0,
        hi: 0,
        isManual: false,
        isCurrent: Boolean(job.station.sessionId && job.station.sessionId === sessionId),
        obsCount: 0,
      });
      return sessionId;
    }
    if (stationName) {
      const byName = Array.from(stationMap.values()).find((s) => s.name === stationName);
      if (byName) return byName.key;
      const key = `name:${stationName}`;
      registerStation({
        key,
        name: stationName,
        stationZ: 0,
        hi: 0,
        isManual: false,
        isCurrent: job.station.stationName === stationName,
        obsCount: 0,
      });
      return key;
    }
    return '';
  };

  const observations: UnifiedObservationRecord[] = [];
  const seenPointIdByStation = new Set<string>();

  if (config.settings.includeRawObservations) {
    for (const obs of job.observations) {
      const stKey = resolveStationKey(obs.stationSessionId, obs.stationName);
      if (!stKey) continue;
      const st = stationMap.get(stKey)!;
      const setup = stationSetupByKey.get(stKey);
      observations.push({
        id: `obs:${obs.id}`,
        source: 'observation',
        sourceId: obs.id,
        pointId: obs.pointId,
        stationKey: stKey,
        stationName: obs.stationName || st.name,
        pointName: obs.targetName,
        x: obs.x,
        y: obs.y,
        observedZ: obs.z,
        stationZ: setup ? setup.stationZ : st.stationZ,
        hi: setup ? (setup.hiUnset ? 0 : setup.hi) : st.hi,
        ht: obs.htUnset ? 0 : obs.ht,
        sd: obs.sd,
        vaRad: obs.vaRad,
        observedAt: obs.timestamp || '',
        code: obs.code || '',
      });
      if (obs.pointId) {
        seenPointIdByStation.add(`${stKey}::${obs.pointId}`);
      }
    }
  }

  if (config.settings.includeCrossSectionSamples) {
    const sampleBuckets: Array<{
      samples: CrossSectionSample[];
      fallbackSessionId?: string;
      fallbackStationName?: string;
      fallbackAt: string;
      prefix: string;
    }> = [];

    for (const cs of job.crossSections ?? []) {
      sampleBuckets.push({
        samples: cs.samples ?? [],
        fallbackSessionId: cs.stationSessionId,
        fallbackStationName: cs.stationName,
        fallbackAt: cs.createdAt || '',
        prefix: `xs:${cs.id}`,
      });
    }
    if (extraCurrentSamples && extraCurrentSamples.length > 0) {
      sampleBuckets.push({
        samples: extraCurrentSamples,
        fallbackSessionId: job.station.sessionId,
        fallbackStationName: job.station.stationName,
        fallbackAt: '',
        prefix: 'xs_cur',
      });
    }

    for (const bucket of sampleBuckets) {
      for (const s of bucket.samples) {
        const stSid = s.stationSessionId || bucket.fallbackSessionId;
        const stName = s.stationName || bucket.fallbackStationName;
        const stKey = resolveStationKey(stSid, stName);
        if (!stKey) continue;
        // Skip duplicate entry when the exact same pointId under the same station is already extracted from RawObservation
        if (s.pointId && seenPointIdByStation.has(`${stKey}::${s.pointId}`)) continue;
        const st = stationMap.get(stKey)!;
        const setup = stationSetupByKey.get(stKey);
        observations.push({
          id: `${bucket.prefix}:${s.id}`,
          source: 'cross_section',
          sourceId: s.id,
          pointId: s.pointId,
          stationKey: stKey,
          stationName: stName || st.name,
          pointName: s.pointName,
          x: s.x,
          y: s.y,
          observedZ: s.elevationZ,
          stationZ: setup ? setup.stationZ : st.stationZ,
          hi: setup ? (setup.hiUnset ? 0 : setup.hi) : st.hi,
          ht: s.htUnset ? 0 : s.ht ?? 0,
          sd: s.sd ?? 0,
          vaRad: s.vaRad ?? Math.PI / 2,
          observedAt: bucket.fallbackAt,
          code: s.kind || '',
        });
        if (s.pointId) {
          seenPointIdByStation.add(`${stKey}::${s.pointId}`);
        }
      }
    }
  }

  for (const mo of config.manualObservations ?? []) {
    const stKey = mo.stationKey || resolveStationKey(undefined, mo.stationName);
    if (!stKey) continue;
    if (!stationMap.has(stKey)) {
      registerStation({
        key: stKey,
        name: mo.stationName,
        stationZ: mo.stationZ,
        hi: mo.hi,
        isManual: true,
        isCurrent: false,
        obsCount: 0,
      });
    }
    const st = stationMap.get(stKey)!;
    observations.push({
      id: `man:${mo.id}`,
      source: 'manual',
      sourceId: mo.id,
      stationKey: stKey,
      stationName: mo.stationName || st.name,
      pointName: mo.pointName,
      x: mo.x,
      y: mo.y,
      observedZ: mo.observedZ,
      stationZ: mo.stationZ,
      hi: mo.hi,
      ht: mo.ht,
      sd: mo.sd,
      vaRad: mo.vaRad,
      observedAt: mo.observedAt,
      code: mo.code || '',
    });
  }

  // Sort stations naturally (ST1, ST2, ST3... or oldest setup first, manual stations in registered order)
  const counts = new Map<string, number>();
  for (const o of observations) {
    counts.set(o.stationKey, (counts.get(o.stationKey) ?? 0) + 1);
  }
  const stations = Array.from(stationMap.values())
    .map((s) => ({...s, obsCount: counts.get(s.key) ?? 0}))
    .sort((a, b) => {
      // If both have ST-like names, natural numeric compare puts ST1 before ST2 before ST10
      const cmp = a.name.localeCompare(b.name, 'ja', {numeric: true});
      if (cmp !== 0) return cmp;
      return a.key.localeCompare(b.key);
    });

  return {stations, observations};
}

/**
 * Automatic duplicate-point detection across distinct stations.
 * Strictly ignores Z elevation during matching (Section 4).
 */
export function detectDuplicatePairs(
  observations: UnifiedObservationRecord[],
  config: ElevationUnificationConfig
): DuplicatePointPair[] {
  const xyTol = config.settings.xyToleranceM;
  const adoptedSet = new Set(config.adoptedPairKeys);
  const excludedSet = new Set(config.excludedPairKeys);

  // Count how many times each normalized name appears inside each station
  const nameCountByStation = new Map<string, number>();
  for (const o of observations) {
    const k = `${o.stationKey}::${o.pointName.trim()}`;
    nameCountByStation.set(k, (nameCountByStation.get(k) ?? 0) + 1);
  }

  const rawPairs: Array<{
    pairKey: string;
    a: UnifiedObservationRecord;
    b: UnifiedObservationRecord;
    d: number;
    matchReason: DuplicateMatchReason;
    status: DuplicatePairStatus;
    warningMessage?: string;
  }> = [];

  const seenPairKeys = new Set<string>();

  for (let i = 0; i < observations.length; i++) {
    for (let j = i + 1; j < observations.length; j++) {
      const o1 = observations[i];
      const o2 = observations[j];
      if (o1.stationKey === o2.stationKey) continue;

      // Keep deterministic ordering so A is always the lower stationName/id
      const swap =
        o1.stationName.localeCompare(o2.stationName, 'ja', {numeric: true}) > 0 ||
        (o1.stationName === o2.stationName && o1.stationKey > o2.stationKey);
      const a = swap ? o2 : o1;
      const b = swap ? o1 : o2;

      const pairKey = makeCanonicalPairKey(a.id, b.id);
      if (seenPairKeys.has(pairKey)) continue;

      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const nameA = a.pointName.trim();
      const nameB = b.pointName.trim();
      const isSameName = nameA.length > 0 && nameA === nameB;

      if (isSameName) {
        seenPairKeys.add(pairKey);
        const dupInA = (nameCountByStation.get(`${a.stationKey}::${nameA}`) ?? 0) > 1;
        const dupInB = (nameCountByStation.get(`${b.stationKey}::${nameB}`) ?? 0) > 1;
        let status: DuplicatePairStatus = 'auto_confirmed';
        let warningMessage: string | undefined;
        if (dupInA || dupInB) {
          status = 'ambiguous_candidate';
          warningMessage = `同一器械点内に同名「${nameA}」が複数あるため確認が必要です`;
        } else if (d > xyTol) {
          status = 'name_mismatch_warning';
          warningMessage = `同一点名ですが水平差が大きいです (${d.toFixed(3)}m > 許容 ${xyTol.toFixed(3)}m)`;
        }
        rawPairs.push({
          pairKey,
          a,
          b,
          d,
          matchReason: 'same_name',
          status,
          warningMessage,
        });
      } else if (d <= xyTol) {
        seenPairKeys.add(pairKey);
        rawPairs.push({
          pairKey,
          a,
          b,
          d,
          matchReason: 'xy_near',
          status: 'xy_candidate',
          warningMessage: `点番号が異なりますが水平距離が許容差以内 (${d.toFixed(3)}m)`,
        });
      }
    }
  }

  // Detect multiple XY-near candidates for the same observation across the same station pair
  const obsStationHits = new Map<string, number>();
  for (const p of rawPairs) {
    if (p.matchReason === 'xy_near') {
      const ka = `${p.a.id}::${p.b.stationKey}`;
      const kb = `${p.b.id}::${p.a.stationKey}`;
      obsStationHits.set(ka, (obsStationHits.get(ka) ?? 0) + 1);
      obsStationHits.set(kb, (obsStationHits.get(kb) ?? 0) + 1);
    }
  }

  const pairs: DuplicatePointPair[] = rawPairs.map((p) => {
    let status = p.status;
    let warningMessage = p.warningMessage;
    if (p.matchReason === 'xy_near') {
      const hitA = obsStationHits.get(`${p.a.id}::${p.b.stationKey}`) ?? 0;
      const hitB = obsStationHits.get(`${p.b.id}::${p.a.stationKey}`) ?? 0;
      if (hitA > 1 || hitB > 1) {
        status = 'ambiguous_candidate';
        warningMessage = `XY近接の複数候補が存在します (${p.d.toFixed(3)}m) — 確認して採用してください`;
      }
    }
    const defaultActive = status === 'auto_confirmed';
    const userAdopted = adoptedSet.has(p.pairKey);
    const userExcluded = excludedSet.has(p.pairKey);
    const active = userExcluded ? false : defaultActive || userAdopted;
    const rawW = config.pairWeights[p.pairKey];
    const baseWeight =
      typeof rawW === 'number' && Number.isFinite(rawW) && rawW > 0 ? rawW : 1.0;

    return {
      pairKey: p.pairKey,
      obsAId: p.a.id,
      obsBId: p.b.id,
      stationAKey: p.a.stationKey,
      stationAName: p.a.stationName,
      stationBKey: p.b.stationKey,
      stationBName: p.b.stationName,
      pointNameA: p.a.pointName,
      pointNameB: p.b.pointName,
      displayLabel:
        p.a.pointName === p.b.pointName
          ? p.a.pointName
          : `${p.a.pointName} / ${p.b.pointName}`,
      xA: p.a.x,
      yA: p.a.y,
      zA: p.a.observedZ,
      xB: p.b.x,
      yB: p.b.y,
      zB: p.b.observedZ,
      horizontalDistM: p.d,
      deltaZRawM: p.a.observedZ - p.b.observedZ,
      matchReason: p.matchReason,
      status,
      warningMessage,
      defaultActive,
      userAdopted,
      userExcluded,
      active,
      baseWeight,
      effectiveWeight: baseWeight,
      residualM: null,
      olsResidualM: null,
      isOutlierCandidate: false,
    };
  });

  // Sort: auto_confirmed first, then warnings/ambiguous/xy candidates, then by label
  const rank: Record<DuplicatePairStatus, number> = {
    auto_confirmed: 0,
    name_mismatch_warning: 1,
    ambiguous_candidate: 2,
    xy_candidate: 3,
  };
  return pairs.sort((a, b) => {
    const r = rank[a.status] - rank[b.status];
    if (r !== 0) return r;
    const lc = a.displayLabel.localeCompare(b.displayLabel, 'ja', {numeric: true});
    if (lc !== 0) return lc;
    return `${a.stationAName}-${a.stationBName}`.localeCompare(
      `${b.stationAName}-${b.stationBName}`,
      'ja',
      {numeric: true}
    );
  });
}

/**
 * Solves dense linear system A x = b via Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  if (n === 0) return [];
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) return null; // Singular
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const pivot = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= pivot;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-15) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }
  return M.map((row) => row[n]);
}

function solveNormalEquations(
  stationKeys: string[],
  baseStationKey: string,
  pairs: DuplicatePointPair[],
  weightsByPair: Record<string, number>
): number[] | null {
  const unknownKeys = stationKeys.filter((k) => k !== baseStationKey);
  const idxMap = new Map<string, number>();
  unknownKeys.forEach((k, i) => idxMap.set(k, i));

  const m = unknownKeys.length;
  if (m === 0) return [];

  const ATA: number[][] = Array.from({length: m}, () => Array(m).fill(0));
  const ATb: number[] = Array(m).fill(0);

  for (const p of pairs) {
    const w = weightsByPair[p.pairKey] ?? p.baseWeight;
    if (!(w > 0)) continue;
    const iA = idxMap.get(p.stationAKey);
    const iB = idxMap.get(p.stationBKey);
    // Constraint: C_A - C_B = Z_B - Z_A
    const rhs = p.zB - p.zA;

    if (iA !== undefined) {
      ATA[iA][iA] += w;
      ATb[iA] += w * rhs;
    }
    if (iB !== undefined) {
      ATA[iB][iB] += w;
      ATb[iB] -= w * rhs;
    }
    if (iA !== undefined && iB !== undefined) {
      ATA[iA][iB] -= w;
      ATA[iB][iA] -= w;
    }
  }

  return solveLinearSystem(ATA, ATb);
}

function runAdjustmentPass(
  stations: UnifiedStationRecord[],
  baseStationKey: string | null,
  activePairs: DuplicatePointPair[],
  method: ElevationEstimationMethod,
  huberDeltaM: number
): AdjustmentPassSummary {
  const errors: string[] = [];
  const warnings: string[] = [];
  const correctionsByStation: Record<string, number | null> = {};
  const residualsByPair: Record<string, number | null> = {};
  const effectiveWeightsByPair: Record<string, number> = {};

  for (const s of stations) correctionsByStation[s.key] = null;
  for (const p of activePairs) {
    residualsByPair[p.pairKey] = null;
    effectiveWeightsByPair[p.pairKey] = p.baseWeight;
  }

  if (!baseStationKey || !stations.some((s) => s.key === baseStationKey)) {
    errors.push('基準器械点が設定されていません。');
    return {
      method,
      ok: false,
      usedPairCount: 0,
      rmsM: null,
      weightedRmsM: null,
      maxAbsResidualM: null,
      iterations: 0,
      correctionsByStation,
      residualsByPair,
      effectiveWeightsByPair,
      connectedStationKeys: [],
      disconnectedStationKeys: stations.map((s) => s.key),
      errors,
      warnings,
    };
  }

  // BFS connectivity from base station across active pairs
  const adj = new Map<string, Set<string>>();
  for (const s of stations) adj.set(s.key, new Set());
  for (const p of activePairs) {
    if (!(p.baseWeight > 0)) continue;
    adj.get(p.stationAKey)?.add(p.stationBKey);
    adj.get(p.stationBKey)?.add(p.stationAKey);
  }

  const visited = new Set<string>([baseStationKey]);
  const queue: string[] = [baseStationKey];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  const connectedStationKeys = stations.filter((s) => visited.has(s.key)).map((s) => s.key);
  const disconnectedStationKeys = stations
    .filter((s) => !visited.has(s.key))
    .map((s) => s.key);

  if (disconnectedStationKeys.length > 0) {
    const names = disconnectedStationKeys
      .map((k) => stations.find((s) => s.key === k)?.name || k)
      .join('・');
    warnings.push(`ネットワーク未接続のため補正計算対象外: ${names}`);
  }

  correctionsByStation[baseStationKey] = 0;

  const connectedPairs = activePairs.filter(
    (p) => visited.has(p.stationAKey) && visited.has(p.stationBKey) && p.baseWeight > 0
  );

  if (stations.length <= 1) {
    warnings.push('器械点が1点のみのため、補正量は 0.000m 固定です。');
    return {
      method,
      ok: true,
      usedPairCount: 0,
      rmsM: null,
      weightedRmsM: null,
      maxAbsResidualM: null,
      iterations: 1,
      correctionsByStation,
      residualsByPair,
      effectiveWeightsByPair,
      connectedStationKeys,
      disconnectedStationKeys,
      errors,
      warnings,
    };
  }

  if (connectedPairs.length === 0) {
    errors.push('基準器械点と接続する有効な共通点がありません。ダブり点を確認・採用してください。');
    return {
      method,
      ok: false,
      usedPairCount: 0,
      rmsM: null,
      weightedRmsM: null,
      maxAbsResidualM: null,
      iterations: 0,
      correctionsByStation,
      residualsByPair,
      effectiveWeightsByPair,
      connectedStationKeys,
      disconnectedStationKeys,
      errors,
      warnings,
    };
  }

  if (connectedPairs.length === 1) {
    warnings.push('有効な共通点が1点のみのため検証不足です（残差は常に0.000mになります）。');
  }

  const unknownKeys = connectedStationKeys.filter((k) => k !== baseStationKey);
  const currentWeights: Record<string, number> = {};
  for (const p of connectedPairs) currentWeights[p.pairKey] = p.baseWeight;

  const maxIter = method === 'huber' ? 30 : 1;
  let prevSol: number[] = Array(unknownKeys.length).fill(0);
  let iterations = 0;
  let solved = false;

  for (let iter = 0; iter < maxIter; iter++) {
    iterations = iter + 1;
    const sol = solveNormalEquations(
      connectedStationKeys,
      baseStationKey,
      connectedPairs,
      currentWeights
    );
    if (!sol) {
      errors.push('正規方程式が特異行列となったため補正量を求められませんでした。');
      return {
        method,
        ok: false,
        usedPairCount: connectedPairs.length,
        rmsM: null,
        weightedRmsM: null,
        maxAbsResidualM: null,
        iterations,
        correctionsByStation,
        residualsByPair,
        effectiveWeightsByPair,
        connectedStationKeys,
        disconnectedStationKeys,
        errors,
        warnings,
      };
    }
    solved = true;

    const maxDelta = sol.reduce(
      (mx, val, i) => Math.max(mx, Math.abs(val - (prevSol[i] ?? 0))),
      0
    );
    prevSol = sol;

    // Assign current corrections
    unknownKeys.forEach((k, i) => {
      correctionsByStation[k] = sol[i];
    });

    // Update Huber weights for next iteration
    if (method === 'huber') {
      const k = Math.max(0.001, huberDeltaM);
      for (const p of connectedPairs) {
        const cA = correctionsByStation[p.stationAKey] ?? 0;
        const cB = correctionsByStation[p.stationBKey] ?? 0;
        const v = p.zA + cA - (p.zB + cB);
        const absV = Math.abs(v);
        const hw = absV <= k ? 1.0 : k / absV;
        currentWeights[p.pairKey] = p.baseWeight * hw;
        effectiveWeightsByPair[p.pairKey] = currentWeights[p.pairKey];
      }
      if (iter > 0 && maxDelta < 1e-9) break;
    }
  }

  if (!solved) {
    errors.push('最小二乗法の計算が収束しませんでした。');
  }

  // Final residuals & RMS
  let sumSq = 0;
  let sumWSq = 0;
  let sumW = 0;
  let maxAbs = 0;
  for (const p of connectedPairs) {
    const cA = correctionsByStation[p.stationAKey] ?? 0;
    const cB = correctionsByStation[p.stationBKey] ?? 0;
    const v = p.zA + cA - (p.zB + cB);
    residualsByPair[p.pairKey] = v;
    const w = effectiveWeightsByPair[p.pairKey] ?? p.baseWeight;
    sumSq += v * v;
    sumWSq += w * v * v;
    sumW += w;
    if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
  }

  const rmsM = connectedPairs.length > 0 ? Math.sqrt(sumSq / connectedPairs.length) : null;
  const weightedRmsM = sumW > 0 ? Math.sqrt(sumWSq / sumW) : null;

  return {
    method,
    ok: errors.length === 0,
    usedPairCount: connectedPairs.length,
    rmsM,
    weightedRmsM,
    maxAbsResidualM: connectedPairs.length > 0 ? maxAbs : null,
    iterations,
    correctionsByStation,
    residualsByPair,
    effectiveWeightsByPair,
    connectedStationKeys,
    disconnectedStationKeys,
    errors,
    warnings,
  };
}

/**
 * Full end-to-end calculation pipeline:
 * 1. Extract station-grouped observation data (non-destructive)
 * 2. Auto-detect duplicate points across stations (Z ignored)
 * 3. Compute OLS baseline pass & active pass (OLS or Huber)
 * 4. Flag outlier candidates without auto-deleting
 * 5. Compute separated corrected elevations (Z_corrected = Z_observed + C_station)
 */
export function computeElevationUnification(
  job: SurveyJob,
  rawConfig?: Partial<ElevationUnificationConfig>,
  extraCurrentSamples?: CrossSectionSample[]
): ElevationUnificationResult {
  const config = normalizeElevationUnificationConfig(rawConfig ?? job.elevationUnification);
  const {stations, observations} = extractStationsAndObservations(
    job,
    config,
    extraCurrentSamples
  );

  // Determine reference station (default: ST1 if present, else first station)
  let baseStation: UnifiedStationRecord | undefined;
  if (config.settings.baseStationKey) {
    baseStation = stations.find((s) => s.key === config.settings.baseStationKey);
  }
  if (!baseStation) {
    baseStation =
      stations.find((s) => /^ST-?1$/i.test(s.name.trim())) ?? stations[0];
  }
  const baseStationKey = baseStation?.key ?? null;
  const baseStationName = baseStation?.name ?? null;

  const detectedPairs = detectDuplicatePairs(observations, config);
  const activePairs = detectedPairs.filter((p) => p.active);

  const olsBaselinePass = runAdjustmentPass(
    stations,
    baseStationKey,
    activePairs,
    'ols',
    config.settings.huberDeltaM
  );
  const activePass =
    config.settings.estimationMethod === 'huber'
      ? runAdjustmentPass(
          stations,
          baseStationKey,
          activePairs,
          'huber',
          config.settings.huberDeltaM
        )
      : olsBaselinePass;

  // Compute robust scale for outlier detection
  const absRes = activePairs
    .map((p) => activePass.residualsByPair[p.pairKey])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    .map((v) => Math.abs(v))
    .sort((a, b) => a - b);

  const thresholdM = config.settings.outlierThresholdM;
  const medianAbs =
    absRes.length > 0
      ? absRes.length % 2 === 1
        ? absRes[(absRes.length - 1) / 2]
        : (absRes[absRes.length / 2 - 1] + absRes[absRes.length / 2]) / 2
      : 0;
  const madSigma = 1.4826 * medianAbs;
  const dynamicRule = absRes.length >= 4 && madSigma > 1e-4 ? 3.0 * madSigma : null;

  const duplicatePairs: DuplicatePointPair[] = detectedPairs.map((p) => {
    const res = activePass.residualsByPair[p.pairKey] ?? null;
    const olsRes = olsBaselinePass.residualsByPair[p.pairKey] ?? null;
    const effW = activePass.effectiveWeightsByPair[p.pairKey] ?? p.baseWeight;
    let isOutlier = false;
    let outlierReason: string | undefined;
    if (p.active && res !== null) {
      const absV = Math.abs(res);
      if (absV > thresholdM) {
        isOutlier = true;
        outlierReason = `残差が閾値超過 (${formatSignedMeters(res)} / 閾値 ±${thresholdM.toFixed(3)}m)`;
      } else if (dynamicRule !== null && absV > dynamicRule && absV > 0.005) {
        isOutlier = true;
        outlierReason = `残差が統計的に大きい (${formatSignedMeters(res)} / 3σ目安 ±${dynamicRule.toFixed(3)}m)`;
      }
    }
    return {
      ...p,
      effectiveWeight: effW,
      residualM: res,
      olsResidualM: olsRes,
      isOutlierCandidate: isOutlier,
      outlierReason,
    };
  });

  // Station summaries
  const stationCorrections: StationCorrectionResult[] = stations.map((s) => {
    const allForSt = duplicatePairs.filter(
      (p) => p.stationAKey === s.key || p.stationBKey === s.key
    );
    const activeForSt = allForSt.filter((p) => p.active);
    const corr = activePass.correctionsByStation[s.key] ?? null;
    const olsCorr = olsBaselinePass.correctionsByStation[s.key] ?? null;
    const connected = activePass.connectedStationKeys.includes(s.key);
    const isBase = s.key === baseStationKey;
    return {
      stationKey: s.key,
      stationName: s.name,
      stationZ: s.stationZ,
      hi: s.hi,
      obsCount: s.obsCount,
      commonPairCount: allForSt.length,
      activeCommonPairCount: activeForSt.length,
      isBase,
      connected,
      correctionM: corr,
      olsCorrectionM: olsCorr,
      correctedStationZ: corr !== null ? s.stationZ + corr : null,
      warning: !connected
        ? '未接続（補正対象外）'
        : !isBase && activeForSt.length === 1
        ? '共通点1点のみ（検証不足）'
        : undefined,
    };
  });

  // Corrected observations (strictly separate from original observedZ)
  const correctedObservations: CorrectedObservationResult[] = observations.map((o) => {
    const corr = activePass.correctionsByStation[o.stationKey] ?? null;
    const connected = activePass.connectedStationKeys.includes(o.stationKey);
    return {
      ...o,
      stationConnected: connected,
      appliedCorrectionM: corr,
      correctedZ: corr !== null ? o.observedZ + corr : null,
    };
  });

  // Collect structured warnings
  const warnings: ElevationUnificationWarning[] = [];
  for (const e of activePass.errors) {
    warnings.push({level: 'error', code: 'solve_error', message: e});
  }
  for (const w of activePass.warnings) {
    warnings.push({level: 'warn', code: 'network_warn', message: w});
  }
  const nameMismatchCount = duplicatePairs.filter(
    (p) => p.status === 'name_mismatch_warning'
  ).length;
  if (nameMismatchCount > 0) {
    warnings.push({
      level: 'warn',
      code: 'name_mismatch',
      message: `同一番号で水平座標差が許容差を超える点が ${nameMismatchCount} 件あります（自動確定していません）。`,
    });
  }
  const ambiguousCount = duplicatePairs.filter(
    (p) => p.status === 'ambiguous_candidate'
  ).length;
  if (ambiguousCount > 0) {
    warnings.push({
      level: 'warn',
      code: 'ambiguous_candidate',
      message: `複数候補が存在するダブり点が ${ambiguousCount} 件あります（確認して採用してください）。`,
    });
  }
  const outlierCandidateCount = duplicatePairs.filter((p) => p.isOutlierCandidate).length;
  if (outlierCandidateCount > 0) {
    warnings.push({
      level: 'warn',
      code: 'outlier',
      message: `残差が大きい外れ値候補が ${outlierCandidateCount} 件あります（自動削除はしません）。`,
    });
  }

  return {
    config,
    baseStationKey,
    baseStationName,
    stations,
    stationCorrections,
    rawObservations: observations,
    correctedObservations,
    duplicatePairs,
    activePass,
    olsBaselinePass,
    usedPairCount: activePass.usedPairCount,
    outlierCandidateCount,
    warnings,
    canApplyCorrection: activePass.ok && activePass.usedPairCount > 0,
  };
}

/**
 * Produces a non-destructive shallow copy of SurveyJob.points with unified Z elevations
 * applied solely for export (SIMA / CSV). Original job.points are NEVER modified.
 */
export function buildUnifiedPointsForExport(
  job: SurveyJob,
  result: ElevationUnificationResult
): SurveyPoint[] {
  const corrByPointId = new Map<string, number>();
  const corrByStationKey = new Map<string, number>();
  const corrByStationName = new Map<string, number>();

  for (const sc of result.stationCorrections) {
    if (sc.correctionM !== null) {
      corrByStationKey.set(sc.stationKey, sc.correctionM);
      corrByStationName.set(sc.stationName, sc.correctionM);
    }
  }
  for (const co of result.correctedObservations) {
    if (co.pointId && co.appliedCorrectionM !== null) {
      corrByPointId.set(co.pointId, co.appliedCorrectionM);
    }
  }

  return job.points.map((pt) => {
    let delta: number | undefined = corrByPointId.get(pt.id);
    if (delta === undefined && pt.stationSessionId) {
      delta = corrByStationKey.get(pt.stationSessionId);
    }
    if (delta === undefined && pt.stationName) {
      delta = corrByStationKey.get(`name:${pt.stationName}`) ?? corrByStationName.get(pt.stationName);
    }
    if (delta === undefined) return pt;
    return {
      ...pt,
      z: pt.z + delta,
    };
  });
}

// ============================================================================
// Sequential Color-Coded Station Merge Workflow (T1 -> T2 -> T3 ...)
// Never modifies raw job.points or job.observations.
// ============================================================================

export const STATION_COLOR_PALETTE: string[] = [
  '#2563EB', // T1 (base / unified group): Blue
  '#EA580C', // T2: Orange
  '#7C3AED', // T3: Violet
  '#0D9488', // T4: Teal
  '#DB2777', // T5: Pink
  '#DC2626', // T6: Red
  '#0891B2', // T7: Cyan
  '#65A30D', // T8: Lime
];

export const UNIFIED_BASE_COLOR = STATION_COLOR_PALETTE[0];

export interface SequentialStationStatus extends UnifiedStationRecord {
  /** Original distinct station color before merging */
  rawColor: string;
  /** Active display color: matches base station's color once aligned/merged */
  color: string;
  isBase: boolean;
  isAligned: boolean;
  /** 0 for base station, 1 for first merge step, 2 for second, etc., null if unaligned */
  stepOrder: number | null;
  correctionM: number | null;
  correctedStationZ: number | null;
}

export const SEQUENTIAL_METHOD_LABELS: Record<SequentialMergeMethod, string> = {
  mean: '平均',
  median: '中央値',
  huber: 'Huber',
};

export interface SequentialResolvedPair extends StationMergePair {
  refObs?: UnifiedObservationRecord;
  targetObs?: UnifiedObservationRecord;
  refRawZ: number | null;
  refCorrectionM: number | null;
  refAlignedZ: number | null;
  targetRawZ: number | null;
  /** refAlignedZ - targetRawZ (needed shift to raise/lower target to match ref) */
  diffM: number | null;
  /** (targetRawZ + stepDeltaZ) - refAlignedZ */
  residualM: number | null;
  horizontalDistM: number | null;
  /** User-configured relative weight (default 1.0) */
  baseWeight: number;
  /** Effective weight after robust Huber weighting */
  effectiveWeight: number;
  /** True if |residualM| exceeds outlier threshold or robust MAD rule */
  isOutlierCandidate: boolean;
  /** Human-readable reason when flagged as outlier */
  outlierReason?: string;
  /** True if horizontal distance between ref and target exceeds xyToleranceM */
  isXyWarning: boolean;
  valid: boolean;
}

export interface SequentialResolvedStep {
  id: string;
  stepOrder: number;
  targetStationKey: string;
  targetStationName: string;
  targetRawColor: string;
  refStationNames: string[];
  method: SequentialMergeMethod;
  pairs: SequentialResolvedPair[];
  activePairCount: number;
  deltaZM: number | null;
  /** Simple weighted mean ΔZ for comparison against median/Huber */
  meanDeltaZM: number | null;
  rmsM: number | null;
  maxAbsResidualM: number | null;
  /** max(diffM) - min(diffM) among active pairs */
  spreadM: number | null;
  outlierCount: number;
  xyWarningCount: number;
  hasErrorWarning: boolean;
  createdAt: string;
}

export interface SequentialClosureError {
  pairKey: string;
  stationAKey: string;
  stationAName: string;
  pointNameA: string;
  stationBKey: string;
  stationBName: string;
  pointNameB: string;
  alignedZA: number;
  alignedZB: number;
  /** alignedZA - alignedZB */
  residualM: number;
  horizontalDistM: number;
  matchReason: DuplicateMatchReason;
}

export interface SequentialCorrectedObs extends UnifiedObservationRecord {
  stationRawColor: string;
  stationColor: string;
  isAligned: boolean;
  appliedCorrectionM: number | null;
  correctedZ: number | null;
}

export interface SequentialPointMeta {
  rawZ: number;
  deltaZ: number;
  alignedZ: number;
  isAligned: boolean;
  isBase: boolean;
  color: string;
  rawColor: string;
  stationKey?: string;
  stationName?: string;
}

export interface SequentialMergeResult {
  config: ElevationUnificationConfig;
  baseStationKey: string | null;
  baseStationName: string | null;
  kbmTargetType: 'obs' | 'station';
  kbmObsId: string | null;
  kbmPointName: string | null;
  kbmBenchmarkZ: number | null;
  unifiedColor: string;
  stations: SequentialStationStatus[];
  alignedStationKeys: string[];
  unalignedStationKeys: string[];
  observations: UnifiedObservationRecord[];
  correctedObservations: SequentialCorrectedObs[];
  mergeStepsResolved: SequentialResolvedStep[];
  stationColorByKey: Record<string, string>;
  stationColorByName: Record<string, string>;
  stationRawColorByKey: Record<string, string>;
  stationCorrectionByKey: Record<string, number | null>;
  stationCorrectionByName: Record<string, number | null>;
  stationAlignedByKey: Record<string, boolean>;
  obsColorById: Record<string, string>;
  /** point.id -> hex display color (changes to unified base color once merged) */
  pointColorOverrides: Record<string, string>;
  /** point.id -> non-destructive aligned Z info for list/map badges */
  pointAlignedMetaById: Record<string, SequentialPointMeta>;
  mergedStepCount: number;
  canExportAligned: boolean;
  /** Cross-station pairs among already-aligned stations whose aligned Z differs beyond outlierThresholdM */
  closureErrors: SequentialClosureError[];
  maxClosureErrorM: number | null;
}

interface StepSolveResult {
  deltaZM: number;
  meanDeltaZM: number;
  rmsM: number;
  maxAbsResidualM: number;
  spreadM: number;
  outlierCount: number;
  xyWarningCount: number;
  hasErrorWarning: boolean;
}

function computeWeightedMedian(items: Array<{value: number; weight: number}>): number {
  const sorted = [...items].sort((a, b) => a.value - b.value);
  const totalW = sorted.reduce((s, x) => s + x.weight, 0);
  if (totalW <= 0) return sorted[0]?.value ?? 0;
  let acc = 0;
  for (const item of sorted) {
    acc += item.weight;
    if (acc >= totalW / 2 - 1e-12) {
      // Exact tie at midpoint: average with next element for standard even-count median
      if (Math.abs(acc - totalW / 2) <= 1e-12) {
        const idx = sorted.indexOf(item);
        const next = sorted[idx + 1];
        if (next) return (item.value + next.value) / 2;
      }
      return item.value;
    }
  }
  return sorted[sorted.length - 1].value;
}

function resolvePairBaseWeight(p: StationMergePair): number {
  if (typeof p.weight === 'number' && Number.isFinite(p.weight) && p.weight > 0) {
    return Math.min(10, Math.max(0.05, p.weight));
  }
  return 1.0;
}

/**
 * Evaluates a step's vertical shift ΔZ and populates per-pair residuals,
 * effective weights, outlier flags, and XY mismatch warnings.
 */
function solveSequentialStepPairs(
  resolvedDraft: SequentialResolvedPair[],
  method: SequentialMergeMethod,
  huberDeltaM: number,
  outlierThresholdM: number,
  xyToleranceM: number
): StepSolveResult | null {
  // Flag horizontal distance mismatches even for single or excluded pairs
  let xyWarningCount = 0;
  for (const p of resolvedDraft) {
    const isXyWarn = p.horizontalDistM !== null && p.horizontalDistM > xyToleranceM;
    p.isXyWarning = isXyWarn;
    p.isOutlierCandidate = false;
    p.outlierReason = undefined;
    p.effectiveWeight = p.baseWeight;
    if (!p.excluded && p.valid && isXyWarn) xyWarningCount += 1;
  }

  const activeValid = resolvedDraft.filter(
    (p) => !p.excluded && p.valid && p.diffM !== null
  );
  if (activeValid.length === 0) return null;

  const baseSumW = activeValid.reduce((s, p) => s + p.baseWeight, 0);
  const meanDeltaZM =
    baseSumW > 0
      ? activeValid.reduce((s, p) => s + p.baseWeight * (p.diffM ?? 0), 0) / baseSumW
      : activeValid.reduce((s, p) => s + (p.diffM ?? 0), 0) / activeValid.length;

  let deltaZM = meanDeltaZM;
  if (activeValid.length >= 2) {
    if (method === 'median') {
      deltaZM = computeWeightedMedian(
        activeValid.map((p) => ({value: p.diffM ?? 0, weight: p.baseWeight}))
      );
      for (const p of activeValid) {
        p.effectiveWeight = p.baseWeight;
      }
    } else if (method === 'huber') {
      const k = Math.max(0.001, huberDeltaM);
      // Start from robust weighted median so a gross outlier cannot poison iteration 0
      let est = computeWeightedMedian(
        activeValid.map((p) => ({value: p.diffM ?? 0, weight: p.baseWeight}))
      );
      for (let iter = 0; iter < 30; iter++) {
        let sumW = 0;
        let sumWDiff = 0;
        for (const p of activeValid) {
          const diff = p.diffM ?? 0;
          const absR = Math.abs(est - diff);
          const hw = absR <= k ? 1.0 : k / absR;
          const effW = p.baseWeight * hw;
          p.effectiveWeight = effW;
          sumW += effW;
          sumWDiff += effW * diff;
        }
        if (sumW <= 0) break;
        const nextEst = sumWDiff / sumW;
        if (Math.abs(nextEst - est) < 1e-9) {
          est = nextEst;
          break;
        }
        est = nextEst;
      }
      deltaZM = est;
      // Final effective weight update at converged deltaZM
      for (const p of activeValid) {
        const absR = Math.abs((p.targetRawZ ?? 0) + deltaZM - (p.refAlignedZ ?? 0));
        const hw = absR <= k ? 1.0 : k / absR;
        p.effectiveWeight = p.baseWeight * hw;
      }
    }
  }

  let sumSq = 0;
  let maxAbs = 0;
  let minDiff = Infinity;
  let maxDiff = -Infinity;
  const absResiduals: number[] = [];

  for (const p of activeValid) {
    const diff = p.diffM ?? 0;
    if (diff < minDiff) minDiff = diff;
    if (diff > maxDiff) maxDiff = diff;
    const res = (p.targetRawZ ?? 0) + deltaZM - (p.refAlignedZ ?? 0);
    p.residualM = res;
    const absR = Math.abs(res);
    absResiduals.push(absR);
    sumSq += res * res;
    if (absR > maxAbs) maxAbs = absR;
  }

  const rmsM = Math.sqrt(sumSq / activeValid.length);
  const spreadM = activeValid.length >= 2 ? maxDiff - minDiff : 0;

  // Robust MAD rule (when 3+ pairs exist)
  const sortedAbs = [...absResiduals].sort((a, b) => a - b);
  const medAbs =
    sortedAbs.length > 0
      ? sortedAbs.length % 2 === 1
        ? sortedAbs[(sortedAbs.length - 1) / 2]
        : (sortedAbs[sortedAbs.length / 2 - 1] + sortedAbs[sortedAbs.length / 2]) / 2
      : 0;
  const madSigma = 1.4826 * medAbs;
  const madLimit = activeValid.length >= 3 && madSigma > 1e-4 ? 3.0 * madSigma : null;

  let outlierCount = 0;
  if (activeValid.length >= 2) {
    for (const p of activeValid) {
      const res = p.residualM ?? 0;
      const absR = Math.abs(res);
      if (absR > outlierThresholdM) {
        p.isOutlierCandidate = true;
        p.outlierReason = `残差が許容差超過 (${formatSignedMeters(res)} / ±${outlierThresholdM.toFixed(3)}m)`;
        outlierCount += 1;
      } else if (madLimit !== null && absR > madLimit && absR > 0.005) {
        p.isOutlierCandidate = true;
        p.outlierReason = `他の組より誤差が大きい (${formatSignedMeters(res)} / 目安 ±${madLimit.toFixed(3)}m)`;
        outlierCount += 1;
      }
    }
  }

  const hasErrorWarning = outlierCount > 0 || xyWarningCount > 0;
  return {
    deltaZM,
    meanDeltaZM,
    rmsM,
    maxAbsResidualM: maxAbs,
    spreadM,
    outlierCount,
    xyWarningCount,
    hasErrorWarning,
  };
}

function pickDefaultBaseStation(
  stations: UnifiedStationRecord[],
  preferredKey?: string
): UnifiedStationRecord | undefined {
  if (preferredKey) {
    const found = stations.find((s) => s.key === preferredKey);
    if (found) return found;
  }
  return (
    stations.find((s) => /^[ST]-?1$/i.test(s.name.trim())) ??
    stations.find((s) => /^T-?1$/i.test(s.name.trim())) ??
    stations.find((s) => /^ST-?1$/i.test(s.name.trim())) ??
    stations[0]
  );
}

/**
 * Computes sequential station elevation alignment (T1 -> T2 -> T3 ...).
 * Each station starts with its own distinct color. Once a station is merged
 * into the already-aligned group using 1 or more duplicate point pairs, its
 * height correction is computed against the *aligned* elevations of the group
 * (e.g. T1 or T1+T2), and its display color unifies with the base group color.
 * Raw observation elevations are NEVER mutated.
 */
export function computeSequentialMerge(
  job: SurveyJob,
  rawConfig?: Partial<ElevationUnificationConfig>,
  extraCurrentSamples?: CrossSectionSample[]
): SequentialMergeResult {
  const config = normalizeElevationUnificationConfig(rawConfig ?? job.elevationUnification);
  const {stations: rawStations, observations} = extractStationsAndObservations(
    job,
    config,
    extraCurrentSamples
  );

  const baseStation = pickDefaultBaseStation(rawStations, config.settings.baseStationKey);
  const baseStationKey = baseStation?.key ?? null;
  const baseStationName = baseStation?.name ?? null;

  // Assign deterministic distinct raw color to every station (base gets index 0 = Blue)
  const rawColorByKey: Record<string, string> = {};
  const customColors = config.stationColors ?? {};
  const orderedForColor = baseStation
    ? [baseStation, ...rawStations.filter((s) => s.key !== baseStation.key)]
    : rawStations;
  orderedForColor.forEach((s, idx) => {
    rawColorByKey[s.key] =
      customColors[s.key] || STATION_COLOR_PALETTE[idx % STATION_COLOR_PALETTE.length];
  });
  const unifiedColor = baseStationKey
    ? rawColorByKey[baseStationKey] || UNIFIED_BASE_COLOR
    : UNIFIED_BASE_COLOR;

  const obsById = new Map<string, UnifiedObservationRecord>();
  for (const o of observations) obsById.set(o.id, o);

  const stationByKey = new Map<string, UnifiedStationRecord>();
  for (const s of rawStations) stationByKey.set(s.key, s);

  const alignedSet = new Set<string>();
  const correctionByKey: Record<string, number | null> = {};
  const stepOrderByKey: Record<string, number | null> = {};
  for (const s of rawStations) {
    correctionByKey[s.key] = null;
    stepOrderByKey[s.key] = null;
  }

  const rawKbmObs =
    config.settings.kbmTargetType !== 'station' && config.settings.kbmObsId
      ? obsById.get(config.settings.kbmObsId) ?? null
      : null;
  const kbmTargetType: 'obs' | 'station' = rawKbmObs
    ? 'obs'
    : config.settings.kbmTargetType === 'station'
    ? 'station'
    : 'station';
  const kbmObsId = rawKbmObs?.id ?? null;
  const kbmPointName =
    rawKbmObs?.pointName ??
    (config.settings.kbmTargetType === 'station' ? baseStationName : config.settings.kbmPointName ?? baseStationName);
  const kbmBenchmarkZ =
    typeof config.settings.kbmBenchmarkZ === 'number' &&
    Number.isFinite(config.settings.kbmBenchmarkZ)
      ? config.settings.kbmBenchmarkZ
      : null;

  let baseCorrection = 0;
  if (baseStationKey && kbmBenchmarkZ !== null) {
    if (rawKbmObs && rawKbmObs.stationKey === baseStationKey) {
      baseCorrection = kbmBenchmarkZ - rawKbmObs.observedZ;
    } else if (baseStation) {
      baseCorrection = kbmBenchmarkZ - baseStation.stationZ;
    }
  }

  if (baseStationKey) {
    alignedSet.add(baseStationKey);
    correctionByKey[baseStationKey] = baseCorrection;
    stepOrderByKey[baseStationKey] = 0;
  }

  const mergeStepsResolved: SequentialResolvedStep[] = [];
  let orderCounter = 0;

  for (const step of config.mergeSteps ?? []) {
    if (!baseStationKey) break;
    if (!stationByKey.has(step.targetStationKey)) continue;
    if (alignedSet.has(step.targetStationKey)) continue; // already aligned or is base

    const stepMethod: SequentialMergeMethod =
      step.method ?? config.settings.sequentialMethod ?? 'mean';
    const resolvedDraft: SequentialResolvedPair[] = step.pairs.map((p) => {
      const refObs = obsById.get(p.refObsId);
      const targetObs = obsById.get(p.targetObsId);
      const baseWeight = resolvePairBaseWeight(p);
      const horiz =
        refObs && targetObs
          ? Math.hypot(refObs.x - targetObs.x, refObs.y - targetObs.y)
          : null;
      const isXyWarning = horiz !== null && horiz > config.settings.xyToleranceM;
      const refValid = Boolean(refObs && alignedSet.has(refObs.stationKey));
      const targetValid = Boolean(targetObs && targetObs.stationKey === step.targetStationKey);
      if (!refValid || !targetValid || !refObs || !targetObs) {
        return {
          ...p,
          refObs,
          targetObs,
          refRawZ: refObs ? refObs.observedZ : null,
          refCorrectionM: refObs ? correctionByKey[refObs.stationKey] : null,
          refAlignedZ: null,
          targetRawZ: targetObs ? targetObs.observedZ : null,
          diffM: null,
          residualM: null,
          horizontalDistM: horiz,
          baseWeight,
          effectiveWeight: baseWeight,
          isOutlierCandidate: false,
          isXyWarning,
          valid: false,
        };
      }
      const refCorr = correctionByKey[refObs.stationKey] ?? 0;
      const refAlignedZ = refObs.observedZ + refCorr;
      const targetRawZ = targetObs.observedZ;
      return {
        ...p,
        refObs,
        targetObs,
        refRawZ: refObs.observedZ,
        refCorrectionM: refCorr,
        refAlignedZ,
        targetRawZ,
        diffM: refAlignedZ - targetRawZ,
        residualM: null,
        horizontalDistM: horiz,
        baseWeight,
        effectiveWeight: baseWeight,
        isOutlierCandidate: false,
        isXyWarning,
        valid: true,
      };
    });

    const solve = solveSequentialStepPairs(
      resolvedDraft,
      stepMethod,
      config.settings.huberDeltaM,
      config.settings.outlierThresholdM,
      config.settings.xyToleranceM
    );

    const activeValid = resolvedDraft.filter((p) => !p.excluded && p.valid && p.diffM !== null);
    if (solve && activeValid.length > 0) {
      orderCounter += 1;
      alignedSet.add(step.targetStationKey);
      correctionByKey[step.targetStationKey] = solve.deltaZM;
      stepOrderByKey[step.targetStationKey] = orderCounter;
    }

    const refNames = Array.from(
      new Set(
        activeValid
          .map((p) => p.refObs?.stationName || p.refStationName)
          .filter(Boolean)
      )
    );

    mergeStepsResolved.push({
      id: step.id,
      stepOrder: activeValid.length > 0 ? orderCounter : -1,
      targetStationKey: step.targetStationKey,
      targetStationName:
        stationByKey.get(step.targetStationKey)?.name || step.targetStationName,
      targetRawColor: rawColorByKey[step.targetStationKey] || '#64748B',
      refStationNames: refNames,
      method: stepMethod,
      pairs: resolvedDraft,
      activePairCount: activeValid.length,
      deltaZM: solve ? solve.deltaZM : null,
      meanDeltaZM: solve ? solve.meanDeltaZM : null,
      rmsM: solve ? solve.rmsM : null,
      maxAbsResidualM: solve ? solve.maxAbsResidualM : null,
      spreadM: solve ? solve.spreadM : null,
      outlierCount: solve ? solve.outlierCount : 0,
      xyWarningCount: solve ? solve.xyWarningCount : 0,
      hasErrorWarning: solve ? solve.hasErrorWarning : false,
      createdAt: step.createdAt,
    });
  }

  const stationColorByKey: Record<string, string> = {};
  const stationColorByName: Record<string, string> = {};
  const stationCorrectionByName: Record<string, number | null> = {};
  const stationAlignedByKey: Record<string, boolean> = {};

  const stations: SequentialStationStatus[] = rawStations.map((s) => {
    const isBase = s.key === baseStationKey;
    const isAligned = alignedSet.has(s.key);
    const rawColor = rawColorByKey[s.key] || '#64748B';
    const color = isAligned ? unifiedColor : rawColor;
    const corr = correctionByKey[s.key] ?? null;

    stationColorByKey[s.key] = color;
    stationColorByName[s.name] = color;
    stationCorrectionByName[s.name] = corr;
    stationAlignedByKey[s.key] = isAligned;

    return {
      ...s,
      rawColor,
      color,
      isBase,
      isAligned,
      stepOrder: stepOrderByKey[s.key] ?? null,
      correctionM: corr,
      correctedStationZ: corr !== null ? s.stationZ + corr : null,
    };
  });

  const obsColorById: Record<string, string> = {};
  const correctedObservations: SequentialCorrectedObs[] = observations.map((o) => {
    const isAligned = alignedSet.has(o.stationKey);
    const rawColor = rawColorByKey[o.stationKey] || '#64748B';
    const color = isAligned ? unifiedColor : rawColor;
    const corr = correctionByKey[o.stationKey] ?? null;
    obsColorById[o.id] = color;
    return {
      ...o,
      stationRawColor: rawColor,
      stationColor: color,
      isAligned,
      appliedCorrectionM: corr,
      correctedZ: corr !== null ? o.observedZ + corr : null,
    };
  });

  // Build point-level color overrides and non-destructive aligned Z map
  const pointColorOverrides: Record<string, string> = {};
  const pointAlignedMetaById: Record<string, SequentialPointMeta> = {};
  const obsByPointId = new Map<string, SequentialCorrectedObs>();
  for (const co of correctedObservations) {
    if (co.pointId && !obsByPointId.has(co.pointId)) {
      obsByPointId.set(co.pointId, co);
    }
  }
  const stByKeyMap = new Map<string, SequentialStationStatus>();
  const stByNameMap = new Map<string, SequentialStationStatus>();
  for (const st of stations) {
    stByKeyMap.set(st.key, st);
    stByNameMap.set(st.name, st);
  }

  for (const pt of job.points) {
    let matchedSt: SequentialStationStatus | undefined;
    const linkedObs = obsByPointId.get(pt.id);
    if (linkedObs) {
      matchedSt = stByKeyMap.get(linkedObs.stationKey);
    }
    if (!matchedSt && pt.stationSessionId) {
      matchedSt = stByKeyMap.get(pt.stationSessionId);
    }
    if (!matchedSt && pt.stationName) {
      matchedSt =
        stByKeyMap.get(`name:${pt.stationName}`) ?? stByNameMap.get(pt.stationName);
    }
    // Also match station point itself by name when it matches a registered station name
    if (!matchedSt && (pt.type === 'station' || pt.type === 'control')) {
      matchedSt = stByNameMap.get(pt.name);
    }
    if (!matchedSt) continue;
    pointColorOverrides[pt.id] = matchedSt.color;
    if (matchedSt.correctionM !== null) {
      pointAlignedMetaById[pt.id] = {
        rawZ: pt.z,
        deltaZ: matchedSt.correctionM,
        alignedZ: pt.z + matchedSt.correctionM,
        isAligned: matchedSt.isAligned,
        isBase: matchedSt.isBase,
        color: matchedSt.color,
        rawColor: matchedSt.rawColor,
        stationKey: matchedSt.key,
        stationName: matchedSt.name,
      };
    } else {
      pointAlignedMetaById[pt.id] = {
        rawZ: pt.z,
        deltaZ: 0,
        alignedZ: pt.z,
        isAligned: false,
        isBase: false,
        color: matchedSt.color,
        rawColor: matchedSt.rawColor,
        stationKey: matchedSt.key,
        stationName: matchedSt.name,
      };
    }
  }

  const alignedStationKeys = stations.filter((s) => s.isAligned).map((s) => s.key);
  const unalignedStationKeys = stations.filter((s) => !s.isAligned).map((s) => s.key);
  const mergedStepCount = mergeStepsResolved.filter((s) => s.activePairCount > 0).length;

  // Check for cross-station closure errors among already-aligned stations
  const alignedObsForCheck = correctedObservations.filter(
    (o) => o.isAligned && o.correctedZ !== null
  );
  const closureErrors: SequentialClosureError[] = [];
  if (alignedStationKeys.length >= 3 && alignedObsForCheck.length >= 2) {
    const excludedPairKeySet = new Set<string>(config.excludedPairKeys);
    for (const st of mergeStepsResolved) {
      for (const p of st.pairs) {
        if (p.excluded) {
          excludedPairKeySet.add(makeCanonicalPairKey(p.refObsId, p.targetObsId));
        }
      }
    }
    const seenClosure = new Set<string>();
    const tolXY = config.settings.xyToleranceM;
    const tolZ = config.settings.outlierThresholdM;
    for (let i = 0; i < alignedObsForCheck.length; i++) {
      for (let j = i + 1; j < alignedObsForCheck.length; j++) {
        const a = alignedObsForCheck[i];
        const b = alignedObsForCheck[j];
        if (a.stationKey === b.stationKey) continue;
        const pKey = makeCanonicalPairKey(a.id, b.id);
        if (seenClosure.has(pKey) || excludedPairKeySet.has(pKey)) continue;
        const nameA = a.pointName.trim();
        const nameB = b.pointName.trim();
        const dXY = Math.hypot(a.x - b.x, a.y - b.y);
        const sameName = nameA.length > 0 && nameA === nameB && dXY <= Math.max(tolXY * 3, 0.1);
        const nearXY = dXY <= tolXY;
        if (!sameName && !nearXY) continue;
        const zA = a.correctedZ ?? a.observedZ;
        const zB = b.correctedZ ?? b.observedZ;
        const res = zA - zB;
        if (Math.abs(res) <= tolZ) continue;
        seenClosure.add(pKey);
        closureErrors.push({
          pairKey: pKey,
          stationAKey: a.stationKey,
          stationAName: a.stationName,
          pointNameA: a.pointName,
          stationBKey: b.stationKey,
          stationBName: b.stationName,
          pointNameB: b.pointName,
          alignedZA: zA,
          alignedZB: zB,
          residualM: res,
          horizontalDistM: dXY,
          matchReason: sameName ? 'same_name' : 'xy_near',
        });
      }
    }
    closureErrors.sort((x, y) => Math.abs(y.residualM) - Math.abs(x.residualM));
  }
  const maxClosureErrorM =
    closureErrors.length > 0 ? Math.abs(closureErrors[0].residualM) : null;

  return {
    config,
    baseStationKey,
    baseStationName,
    kbmTargetType,
    kbmObsId,
    kbmPointName,
    kbmBenchmarkZ,
    unifiedColor,
    stations,
    alignedStationKeys,
    unalignedStationKeys,
    observations,
    correctedObservations,
    mergeStepsResolved,
    stationColorByKey,
    stationColorByName,
    stationRawColorByKey: rawColorByKey,
    stationCorrectionByKey: correctionByKey,
    stationCorrectionByName,
    stationAlignedByKey,
    obsColorById,
    pointColorOverrides,
    pointAlignedMetaById,
    mergedStepCount,
    canExportAligned: mergedStepCount > 0 || alignedStationKeys.length > 0,
    closureErrors,
    maxClosureErrorM,
  };
}

export interface SequentialMergePreview {
  method: SequentialMergeMethod;
  pairs: SequentialResolvedPair[];
  activePairCount: number;
  deltaZM: number | null;
  meanDeltaZM: number | null;
  rmsM: number | null;
  maxAbsResidualM: number | null;
  spreadM: number | null;
  outlierCount: number;
  xyWarningCount: number;
  hasErrorWarning: boolean;
  ok: boolean;
}

/**
 * Calculates preview ΔZ, residual per pair, outlier flags, and RMS for draft pairs
 * between an unmerged target station and the currently aligned group (T1 or T1+T2...).
 */
export function previewSequentialMergeStep(
  seq: SequentialMergeResult,
  targetStationKey: string,
  draftPairs: StationMergePair[],
  methodOverride?: SequentialMergeMethod
): SequentialMergePreview {
  const method: SequentialMergeMethod =
    methodOverride ?? seq.config.settings.sequentialMethod ?? 'mean';
  const obsById = new Map<string, UnifiedObservationRecord>();
  for (const o of seq.observations) obsById.set(o.id, o);

  const xyTol = seq.config.settings.xyToleranceM;
  const resolved: SequentialResolvedPair[] = draftPairs.map((p) => {
    const refObs = obsById.get(p.refObsId);
    const targetObs = obsById.get(p.targetObsId);
    const baseWeight = resolvePairBaseWeight(p);
    const horiz =
      refObs && targetObs
        ? Math.hypot(refObs.x - targetObs.x, refObs.y - targetObs.y)
        : null;
    const isXyWarning = horiz !== null && horiz > xyTol;
    const refValid = Boolean(refObs && seq.stationAlignedByKey[refObs.stationKey]);
    const targetValid = Boolean(targetObs && targetObs.stationKey === targetStationKey);
    if (!refValid || !targetValid || !refObs || !targetObs) {
      return {
        ...p,
        refObs,
        targetObs,
        refRawZ: refObs ? refObs.observedZ : null,
        refCorrectionM: refObs ? seq.stationCorrectionByKey[refObs.stationKey] : null,
        refAlignedZ: null,
        targetRawZ: targetObs ? targetObs.observedZ : null,
        diffM: null,
        residualM: null,
        horizontalDistM: horiz,
        baseWeight,
        effectiveWeight: baseWeight,
        isOutlierCandidate: false,
        isXyWarning,
        valid: false,
      };
    }
    const refCorr = seq.stationCorrectionByKey[refObs.stationKey] ?? 0;
    const refAlignedZ = refObs.observedZ + refCorr;
    const targetRawZ = targetObs.observedZ;
    return {
      ...p,
      refObs,
      targetObs,
      refRawZ: refObs.observedZ,
      refCorrectionM: refCorr,
      refAlignedZ,
      targetRawZ,
      diffM: refAlignedZ - targetRawZ,
      residualM: null,
      horizontalDistM: horiz,
      baseWeight,
      effectiveWeight: baseWeight,
      isOutlierCandidate: false,
      isXyWarning,
      valid: true,
    };
  });

  const solve = solveSequentialStepPairs(
    resolved,
    method,
    seq.config.settings.huberDeltaM,
    seq.config.settings.outlierThresholdM,
    xyTol
  );
  const activeValid = resolved.filter((p) => !p.excluded && p.valid && p.diffM !== null);
  if (!solve || activeValid.length === 0) {
    return {
      method,
      pairs: resolved,
      activePairCount: 0,
      deltaZM: null,
      meanDeltaZM: null,
      rmsM: null,
      maxAbsResidualM: null,
      spreadM: null,
      outlierCount: 0,
      xyWarningCount: 0,
      hasErrorWarning: false,
      ok: false,
    };
  }

  return {
    method,
    pairs: resolved,
    activePairCount: activeValid.length,
    deltaZM: solve.deltaZM,
    meanDeltaZM: solve.meanDeltaZM,
    rmsM: solve.rmsM,
    maxAbsResidualM: solve.maxAbsResidualM,
    spreadM: solve.spreadM,
    outlierCount: solve.outlierCount,
    xyWarningCount: solve.xyWarningCount,
    hasErrorWarning: solve.hasErrorWarning,
    ok: true,
  };
}

/**
 * Finds suggested duplicate-point pairs between an unmerged target station and
 * ANY observation in the currently aligned group (e.g. T1, or T1+T2).
 * Uses exact point name match first, then XY proximity (ignoring Z).
 */
export function findDuplicateCandidatesForStep(
  seq: SequentialMergeResult,
  targetStationKey: string,
  xyToleranceM?: number
): StationMergePair[] {
  const tol = xyToleranceM ?? seq.config.settings.xyToleranceM;
  const alignedObs = seq.correctedObservations.filter((o) => o.isAligned);
  const targetObs = seq.correctedObservations.filter(
    (o) => o.stationKey === targetStationKey
  );
  if (alignedObs.length === 0 || targetObs.length === 0) return [];

  const usedTargetIds = new Set<string>();
  const usedRefIds = new Set<string>();
  const out: StationMergePair[] = [];
  let seqIdx = 0;

  // Pass 1: exact name match (choose closest XY if multiple aligned obs share the same name)
  for (const t of targetObs) {
    const tName = t.pointName.trim();
    if (!tName) continue;
    const matches = alignedObs
      .filter((r) => !usedRefIds.has(r.id) && r.pointName.trim() === tName)
      .sort(
        (a, b) =>
          Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y)
      );
    if (matches.length > 0) {
      const r = matches[0];
      usedTargetIds.add(t.id);
      usedRefIds.add(r.id);
      seqIdx += 1;
      out.push({
        id: `cand_${Date.now()}_${seqIdx}_${t.id}`,
        refObsId: r.id,
        refStationKey: r.stationKey,
        refStationName: r.stationName,
        refPointName: r.pointName,
        targetObsId: t.id,
        targetStationKey: t.stationKey,
        targetStationName: t.stationName,
        targetPointName: t.pointName,
      });
    }
  }

  // Pass 2: XY proximity match within tolerance for remaining unpaired points
  const xyCandidates: Array<{
    t: SequentialCorrectedObs;
    r: SequentialCorrectedObs;
    d: number;
  }> = [];
  for (const t of targetObs) {
    if (usedTargetIds.has(t.id)) continue;
    for (const r of alignedObs) {
      if (usedRefIds.has(r.id)) continue;
      const d = Math.hypot(r.x - t.x, r.y - t.y);
      if (d <= tol) xyCandidates.push({t, r, d});
    }
  }
  xyCandidates.sort((a, b) => a.d - b.d);
  for (const c of xyCandidates) {
    if (usedTargetIds.has(c.t.id) || usedRefIds.has(c.r.id)) continue;
    usedTargetIds.add(c.t.id);
    usedRefIds.add(c.r.id);
    seqIdx += 1;
    out.push({
      id: `cand_${Date.now()}_${seqIdx}_${c.t.id}`,
      refObsId: c.r.id,
      refStationKey: c.r.stationKey,
      refStationName: c.r.stationName,
      refPointName: c.r.pointName,
      targetObsId: c.t.id,
      targetStationKey: c.t.stationKey,
      targetStationName: c.t.stationName,
      targetPointName: c.t.pointName,
    });
  }

  return out;
}

/**
 * Produces a non-destructive shallow copy of SurveyJob.points with sequential
 * unified Z elevations applied solely for separate export (SIMA / CSV).
 * Original job.points and job.observations are NEVER mutated.
 */
export function buildUnifiedPointsFromSequential(
  job: SurveyJob,
  seq: SequentialMergeResult
): SurveyPoint[] {
  const corrByPointId = new Map<string, number>();
  for (const co of seq.correctedObservations) {
    if (co.pointId && co.appliedCorrectionM !== null) {
      corrByPointId.set(co.pointId, co.appliedCorrectionM);
    }
  }

  return job.points.map((pt) => {
    let delta: number | undefined = corrByPointId.get(pt.id);
    if (delta === undefined && pt.stationSessionId) {
      const v = seq.stationCorrectionByKey[pt.stationSessionId];
      if (v !== null && v !== undefined) delta = v;
    }
    if (delta === undefined && pt.stationName) {
      const v =
        seq.stationCorrectionByKey[`name:${pt.stationName}`] ??
        seq.stationCorrectionByName[pt.stationName];
      if (v !== null && v !== undefined) delta = v;
    }
    if (delta === undefined) return pt;
    return {
      ...pt,
      z: pt.z + delta,
    };
  });
}

export function exportSequentialAlignedObsCSV(seq: SequentialMergeResult): string {
  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';
  const fC = (v: number) => (isRound ? fmtCoord(v, calc) : v.toFixed(4));
  const fH = (v: number) => (isRound ? fmtHeight(v, calc) : v.toFixed(4));

  const header =
    '器械点,状態,観測点,X(N),Y(E),高さ統一後Z(m),適用補正量(m),元の標高Z(参考)(m),器械点標高(m),器械高HI(m),観測日時,コード';
  const rows = seq.correctedObservations.map((o) =>
    [
      csvCell(o.stationName),
      o.isAligned ? '統一済' : '未結合',
      csvCell(o.pointName),
      fC(o.x),
      fC(o.y),
      o.correctedZ !== null ? fH(o.correctedZ) : '',
      o.appliedCorrectionM !== null ? o.appliedCorrectionM.toFixed(4) : '',
      fH(o.observedZ),
      fH(o.stationZ),
      fH(o.hi),
      csvCell(o.observedAt),
      csvCell(o.code || ''),
    ].join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportSequentialRawObsCSV(seq: SequentialMergeResult): string {
  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';
  const fC = (v: number) => (isRound ? fmtCoord(v, calc) : v.toFixed(4));
  const fH = (v: number) => (isRound ? fmtHeight(v, calc) : v.toFixed(4));
  const fD = (v: number) => (isRound ? fmtDist(v, calc) : v.toFixed(4));

  const header =
    '器械点,観測点,X(N),Y(E),観測標高Z(m),器械点標高(m),器械高HI(m),プリズム高HT(m),斜距離SD(m),天頂角(度),観測日時,コード';
  const rows = seq.observations.map((o) =>
    [
      csvCell(o.stationName),
      csvCell(o.pointName),
      fC(o.x),
      fC(o.y),
      fH(o.observedZ),
      fH(o.stationZ),
      fH(o.hi),
      fH(o.ht),
      fD(o.sd),
      radToDeg(o.vaRad).toFixed(4),
      csvCell(o.observedAt),
      csvCell(o.code || ''),
    ].join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportSequentialStationCorrectionsCSV(seq: SequentialMergeResult): string {
  const header =
    '結合順,器械点,状態,観測点数,元器械点標高(m),器械高HI(m),高さ補正量ΔZ(m),統一後器械点標高(m),表示色';
  const rows = seq.stations.map((s) =>
    [
      s.isBase ? '基準(0)' : s.stepOrder !== null ? String(s.stepOrder) : '',
      csvCell(s.name),
      s.isBase ? '基準' : s.isAligned ? '統一済' : '未結合',
      s.obsCount,
      s.stationZ.toFixed(4),
      s.hi.toFixed(4),
      s.correctionM !== null ? s.correctionM.toFixed(4) : '',
      s.correctedStationZ !== null ? s.correctedStationZ.toFixed(4) : '',
      s.color,
    ].join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportSequentialMergeHistoryCSV(seq: SequentialMergeResult): string {
  const header =
    '結合順,対象器械点,計算方式,適用補正量ΔZ(m),RMS(m),最大残差(m),基準側器械点,基準側点名,基準側統一済Z(m),結合側点名,結合側元Z(m),高低差ΔZ_i(m),残差(m),水平差(m),重み,有効重み,外れ値判定,除外';
  const rows: string[] = [];
  for (const step of seq.mergeStepsResolved) {
    for (const p of step.pairs) {
      rows.push(
        [
          step.stepOrder > 0 ? String(step.stepOrder) : '',
          csvCell(step.targetStationName),
          csvCell(SEQUENTIAL_METHOD_LABELS[step.method]),
          step.deltaZM !== null ? step.deltaZM.toFixed(4) : '',
          step.rmsM !== null ? step.rmsM.toFixed(4) : '',
          step.maxAbsResidualM !== null ? step.maxAbsResidualM.toFixed(4) : '',
          csvCell(p.refObs?.stationName || p.refStationName),
          csvCell(p.refObs?.pointName || p.refPointName),
          p.refAlignedZ !== null ? p.refAlignedZ.toFixed(4) : '',
          csvCell(p.targetObs?.pointName || p.targetPointName),
          p.targetRawZ !== null ? p.targetRawZ.toFixed(4) : '',
          p.diffM !== null ? p.diffM.toFixed(4) : '',
          p.residualM !== null ? p.residualM.toFixed(4) : '',
          p.horizontalDistM !== null ? p.horizontalDistM.toFixed(4) : '',
          p.baseWeight.toFixed(2),
          p.effectiveWeight.toFixed(2),
          p.isOutlierCandidate ? '誤差大' : '',
          p.excluded ? '除外' : '',
        ].join(',')
      );
    }
  }
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

function csvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportUnificationRawObsCSV(result: ElevationUnificationResult): string {
  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';
  const fC = (v: number) => (isRound ? fmtCoord(v, calc) : v.toFixed(4));
  const fH = (v: number) => (isRound ? fmtHeight(v, calc) : v.toFixed(4));
  const fD = (v: number) => (isRound ? fmtDist(v, calc) : v.toFixed(4));

  const header = '器械点,観測点,X(N),Y(E),観測標高Z(m),器械点標高(m),器械高HI(m),プリズム高HT(m),斜距離SD(m),天頂角(度),観測日時,コード';
  const rows = result.rawObservations.map((o) =>
    [
      csvCell(o.stationName),
      csvCell(o.pointName),
      fC(o.x),
      fC(o.y),
      fH(o.observedZ),
      fH(o.stationZ),
      fH(o.hi),
      fH(o.ht),
      fD(o.sd),
      radToDeg(o.vaRad).toFixed(4),
      csvCell(o.observedAt),
      csvCell(o.code || ''),
    ].join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportUnificationCorrectedObsCSV(
  result: ElevationUnificationResult
): string {
  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';
  const fC = (v: number) => (isRound ? fmtCoord(v, calc) : v.toFixed(4));
  const fH = (v: number) => (isRound ? fmtHeight(v, calc) : v.toFixed(4));

  const header =
    '器械点,観測点,X(N),Y(E),元の標高Z(m),適用高さ補正量(m),補正後標高Z(m),接続状態,器械点標高(m),器械高HI(m),観測日時,コード';
  const rows = result.correctedObservations.map((o) =>
    [
      csvCell(o.stationName),
      csvCell(o.pointName),
      fC(o.x),
      fC(o.y),
      fH(o.observedZ),
      o.appliedCorrectionM !== null ? o.appliedCorrectionM.toFixed(4) : '',
      o.correctedZ !== null ? fH(o.correctedZ) : '',
      o.stationConnected ? '接続済' : '未接続(対象外)',
      fH(o.stationZ),
      fH(o.hi),
      csvCell(o.observedAt),
      csvCell(o.code || ''),
    ].join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportUnificationStationCorrectionsCSV(
  result: ElevationUnificationResult
): string {
  const header =
    '器械点,基準,接続状態,観測点数,共通点数,使用共通点数,器械点標高(m),器械高(m),補正量(m),標準最小二乗補正量(m),補正後器械点標高(m),警告';
  const rows = result.stationCorrections.map((s) =>
    [
      csvCell(s.stationName),
      s.isBase ? '基準(固定0)' : '',
      s.connected ? '接続済' : '未接続',
      s.obsCount,
      s.commonPairCount,
      s.activeCommonPairCount,
      s.stationZ.toFixed(4),
      s.hi.toFixed(4),
      s.correctionM !== null ? s.correctionM.toFixed(4) : '',
      s.olsCorrectionM !== null ? s.olsCorrectionM.toFixed(4) : '',
      s.correctedStationZ !== null ? s.correctedStationZ.toFixed(4) : '',
      csvCell(s.warning || ''),
    ].join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportUnificationDuplicatePairsCSV(
  result: ElevationUnificationResult
): string {
  const statusLabel: Record<DuplicatePairStatus, string> = {
    auto_confirmed: '自動確定',
    xy_candidate: 'XY近接候補',
    name_mismatch_warning: '同番号・座標差警告',
    ambiguous_candidate: '複数候補(要確認)',
  };
  const header =
    '点番号,器械点A,点名A,器械点B,点名B,水平差(m),高さの差(A-B)(m),判定区分,採用状態,重み,有効重み,補正後残差(m),外れ値候補,警告メモ';
  const rows = result.duplicatePairs.map((p) =>
    [
      csvCell(p.displayLabel),
      csvCell(p.stationAName),
      csvCell(p.pointNameA),
      csvCell(p.stationBName),
      csvCell(p.pointNameB),
      p.horizontalDistM.toFixed(4),
      p.deltaZRawM.toFixed(4),
      csvCell(statusLabel[p.status]),
      p.active ? '採用中' : '除外',
      p.baseWeight.toFixed(3),
      p.effectiveWeight.toFixed(3),
      p.residualM !== null ? p.residualM.toFixed(4) : '',
      p.isOutlierCandidate ? '候補' : '',
      csvCell(p.outlierReason || p.warningMessage || ''),
    ].join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportUnificationResultSummaryCSV(
  result: ElevationUnificationResult
): string {
  const lines: string[] = [];
  lines.push('項目,値');
  lines.push(`基準器械点,${csvCell(result.baseStationName || '')}`);
  lines.push(
    `推定方式,${result.config.settings.estimationMethod === 'huber' ? 'Huberロバスト推定' : '最小二乗法(標準)'}`
  );
  lines.push(`水平距離許容差(m),${result.config.settings.xyToleranceM.toFixed(4)}`);
  lines.push(`Huber閾値(m),${result.config.settings.huberDeltaM.toFixed(4)}`);
  lines.push(`外れ値候補閾値(m),${result.config.settings.outlierThresholdM.toFixed(4)}`);
  lines.push(`使用共通点数,${result.usedPairCount}`);
  lines.push(`外れ値候補数,${result.outlierCandidateCount}`);
  lines.push(`RMS(m),${result.activePass.rmsM !== null ? result.activePass.rmsM.toFixed(4) : ''}`);
  lines.push(
    `最大残差絶対値(m),${
      result.activePass.maxAbsResidualM !== null
        ? result.activePass.maxAbsResidualM.toFixed(4)
        : ''
    }`
  );
  lines.push(
    `標準OLS RMS(m),${
      result.olsBaselinePass.rmsM !== null ? result.olsBaselinePass.rmsM.toFixed(4) : ''
    }`
  );
  lines.push('');
  lines.push('【器械点別高さ補正量】');
  lines.push('器械点,補正量(m),標準OLS補正量(m),接続状態');
  for (const s of result.stationCorrections) {
    lines.push(
      `${csvCell(s.stationName)},${s.correctionM !== null ? s.correctionM.toFixed(4) : ''},${
        s.olsCorrectionM !== null ? s.olsCorrectionM.toFixed(4) : ''
      },${s.connected ? '接続済' : '未接続'}`
    );
  }
  lines.push('');
  lines.push('【共通点残差一覧】');
  lines.push('点番号,器械点A,器械点B,元高さ差(m),補正後残差(m),標準OLS残差(m),外れ値候補');
  for (const p of result.duplicatePairs.filter((x) => x.active)) {
    lines.push(
      `${csvCell(p.displayLabel)},${csvCell(p.stationAName)},${csvCell(
        p.stationBName
      )},${p.deltaZRawM.toFixed(4)},${p.residualM !== null ? p.residualM.toFixed(4) : ''},${
        p.olsResidualM !== null ? p.olsResidualM.toFixed(4) : ''
      },${p.isOutlierCandidate ? '候補' : ''}`
    );
  }
  if (result.warnings.length > 0) {
    lines.push('');
    lines.push('【警告・エラー】');
    lines.push('種別,内容');
    for (const w of result.warnings) {
      lines.push(`${w.level},${csvCell(w.message)}`);
    }
  }
  return '\uFEFF' + lines.join('\r\n');
}
