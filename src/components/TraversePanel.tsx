import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  Download,
  HelpCircle,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  RawObservation,
  RoundObservationRecord,
  StationSetup,
  SurveyPoint,
  TraverseCalculatedPoint,
  TraverseMethod,
  TraverseRecord,
} from '../types/survey';
import {
  calcAzimuthAndDist,
  formatDMS,
  normalizeRad,
  radToArcSec,
  signedAngleDiffRad,
} from '../utils/surveyMath';
import {triggerFileDownload} from '../utils/simaExchange';
import {
  IconTravClosed,
  IconTravConnecting,
  IconTravOpen,
  IconTravRadial,
  IconTravThreePoint,
  IconTravTwoPoint,
} from './SokurimoIcons';

interface TraversePanelProps {
  points: SurveyPoint[];
  observations: RawObservation[];
  rounds?: RoundObservationRecord[];
  station?: StationSetup;
  stationHistory?: StationSetup[];
  history: TraverseRecord[];
  scaleFactor: number;
  onRegisterCalculatedPoints: (
    pts: Array<Omit<SurveyPoint, 'id' | 'createdAt'>>,
    record: TraverseRecord
  ) => void;
}

type ObsSourceFilter = 'all' | 'round' | 'obs';

interface ObservedTraverseLeg {
  id: string;
  source: 'round' | 'obs';
  sourceLabel: string;
  stationName: string;
  backsightName?: string;
  toName: string;
  turnRad: number;
  hd: number;
  vd: number;
  createdAt: string;
  roundCount?: number;
}

const METHOD_META: Array<{
  id: TraverseMethod;
  label: string;
  desc: string;
  knownPointsHint: string;
  guideDetail: string;
  renderIcon: () => React.ReactNode;
}> = [
  {
    id: 'closed',
    label: '閉合',
    desc: '既知点から出発し出発点へ閉合調整',
    knownPointsHint: '既知点 1〜2点（始点＋後視点）',
    guideDetail:
      '既知点から出発して複数の測点を経由し、元の出発点へ戻ってくるループ路線です。閉合差の点検・配賦ができるため、既知点が少ない現場や区画・外周測量に向いています。',
    renderIcon: () => <IconTravClosed className="w-11 h-11" />,
  },
  {
    id: 'open',
    label: '開放',
    desc: '新点へ順次展開（調整なし）',
    knownPointsHint: '既知点 2点（始点＋後視点）',
    guideDetail:
      '既知点から出発して新点へ順に伸ばしていく路線です。終点で既知点に結合・閉合しないため誤差点検や閉合差の調整は行われず、現況の延長や仮点展開などに使います。',
    renderIcon: () => <IconTravOpen className="w-11 h-11" />,
  },
  {
    id: 'connecting',
    label: '結合',
    desc: '既知点から別の既知点へ結合配賦',
    knownPointsHint: '既知点 3〜4点（始点・後視点・終点＋任意で終点方位点）',
    guideDetail:
      '始点で後視点を視準して方向角を定めて出発し、別の既知点（終点）へ取り付く標準的な結合トラバースです。終点側の結合方位点も指定すれば角閉合差の点検・均等配賦も行えます。',
    renderIcon: () => <IconTravConnecting className="w-11 h-11" />,
  },
  {
    id: 'two_point',
    label: '2点結合',
    desc: '2既知点間の方向・距離結合',
    knownPointsHint: '既知点 2点のみ（始点・終点、後視点なし可）',
    guideDetail:
      '現場に始点と終点の2点しか既知点がない（後視点が視通できない）ときに使います。後視点を「自動（始点→終点結合方位）」にすると、仮方位で計算した路線全体を2既知点間の方位に合わせて回転し、座標閉合差を配賦します（角点検は不可）。',
    renderIcon: () => <IconTravTwoPoint className="w-11 h-11" />,
  },
  {
    id: 'three_point',
    label: '3点結合',
    desc: '3既知点ネットワーク結合計算',
    knownPointsHint: '既知点 3点以上（始点・終点・第3点検点）',
    guideDetail:
      '結合トラバースの結果に対し、路線途中または近傍の第3既知点との座標較差（ΔX・ΔY・合成較差）をあわせて点検できる計算です。',
    renderIcon: () => <IconTravThreePoint className="w-11 h-11" />,
  },
  {
    id: 'radial',
    label: '放射座標',
    desc: '観測点から複数新点を一括放射展開',
    knownPointsHint: '既知点 2点（器械点＋後視点）',
    guideDetail:
      '1つの器械点から観測した複数の目標点データをまとめて放射展開し、一括で座標計算・登録します（調整なし）。',
    renderIcon: () => <IconTravRadial className="w-11 h-11" />,
  },
];

function circularMeanRad(angles: number[]): number {
  if (angles.length === 0) return 0;
  let sumSin = 0;
  let sumCos = 0;
  for (const a of angles) {
    sumSin += Math.sin(a);
    sumCos += Math.cos(a);
  }
  return normalizeRad(Math.atan2(sumSin, sumCos));
}

function getBacksightCircleHa(st?: StationSetup | null): number {
  if (!st) return 0;
  if (st.backsightObs && Number.isFinite(st.backsightObs.haRad)) {
    return normalizeRad(st.backsightObs.haRad);
  }
  if (Number.isFinite(st.backsightAzimuthRad) && Number.isFinite(st.backsightZeroOffsetRad)) {
    return normalizeRad(st.backsightAzimuthRad - st.backsightZeroOffsetRad);
  }
  return 0;
}

function isVerifyBacksightTargetName(name: string): boolean {
  return name.startsWith('#') || name.startsWith('＃');
}

export const TraversePanel: React.FC<TraversePanelProps> = ({
  points,
  observations,
  rounds = [],
  station,
  stationHistory = [],
  history,
  scaleFactor: defaultScale,
  onRegisterCalculatedPoints,
}) => {
  const [selectedMethod, setSelectedMethod] = useState<TraverseMethod | null>(null);
  const [showGuide, setShowGuide] = useState<boolean>(false);
  const [sourceFilter, setSourceFilter] = useState<ObsSourceFilter>('all');

  const [startPtId, setStartPtId] = useState<string>(points[0]?.id ?? '');
  const [bsPtId, setBsPtId] = useState<string>(points[1]?.id ?? points[0]?.id ?? '');
  const [endPtId, setEndPtId] = useState<string>(
    points[2]?.id ?? points[1]?.id ?? points[0]?.id ?? ''
  );
  const [thirdPtId, setThirdPtId] = useState<string>(
    points[2]?.id ?? points[0]?.id ?? ''
  );
  const [startHOverride, setStartHOverride] = useState<string>(
    points[0] ? points[0].z.toFixed(3) : ''
  );
  const [scaleInput, setScaleInput] = useState<string>(defaultScale.toFixed(6));
  const [adjustmentMode, setAdjustmentMode] = useState<'compass' | 'transit'>('compass');
  const [distributeAngleError, setDistributeAngleError] = useState<boolean>(true);
  const [closingBsPtId, setClosingBsPtId] = useState<string>('__NONE__');

  const [legs, setLegs] = useState<ObservedTraverseLeg[]>([]);
  const [autoDetectedClosingAngleRad, setAutoDetectedClosingAngleRad] = useState<number | null>(
    null
  );
  const [autoImportNote, setAutoImportNote] = useState<string | null>(null);
  const [computed, setComputed] = useState<TraverseRecord | null>(null);
  const [registeredNotice, setRegisteredNotice] = useState<string | null>(null);
  const [calcError, setCalcError] = useState<string | null>(null);

  useEffect(() => {
    setScaleInput(defaultScale.toFixed(6));
  }, [defaultScale]);

  useEffect(() => {
    if (!showGuide) return;
    const handleBack = (e: Event) => {
      e.preventDefault();
      setShowGuide(false);
    };
    window.addEventListener('s5-android-back', handleBack);
    return () => window.removeEventListener('s5-android-back', handleBack);
  }, [showGuide]);

  // Map station sessions and names to their StationSetup metadata for exact backsight circle offset
  const stationSetupLookup = useMemo(() => {
    const bySession = new Map<string, StationSetup>();
    const byName = new Map<string, StationSetup>();
    const all: StationSetup[] = [...stationHistory];
    if (station) all.push(station);
    for (const st of all) {
      if (st.sessionId) bySession.set(st.sessionId, st);
      if (st.stationName) byName.set(st.stationName, st);
    }
    return {bySession, byName};
  }, [station, stationHistory]);

  // Extract unified observed legs from 電子野帳 (rounds) and 現況観測 (observations)
  const allObservedEdges = useMemo<ObservedTraverseLeg[]>(() => {
    const result: ObservedTraverseLeg[] = [];

    // 1. 電子野帳 (対回観測) — grouped & circular-averaged per target within each round record
    for (const rec of rounds) {
      if (!rec.entries || rec.entries.length === 0) continue;
      const stSetup =
        (rec.stationSessionId ? stationSetupLookup.bySession.get(rec.stationSessionId) : undefined) ??
        stationSetupLookup.byName.get(rec.stationName) ??
        station;
      const bsName = rec.backsightName || stSetup?.backsightName;

      const byTarget = new Map<string, typeof rec.entries>();
      for (const e of rec.entries) {
        const key = e.targetName.trim();
        if (!key) continue;
        const arr = byTarget.get(key) ?? [];
        arr.push(e);
        byTarget.set(key, arr);
      }

      // If backsight itself was observed in this round record, use its exact averaged meanHaRad
      let bsCircleHa = getBacksightCircleHa(stSetup);
      if (bsName) {
        const bsEntries =
          byTarget.get(bsName) ??
          byTarget.get(`#${bsName}`) ??
          byTarget.get(`＃${bsName}`);
        if (bsEntries && bsEntries.length > 0) {
          bsCircleHa = circularMeanRad(bsEntries.map((e) => e.meanHaRad));
        }
      }

      const effHi = stSetup && !stSetup.hiUnset ? stSetup.hi : 0;

      for (const [targetName, entries] of byTarget.entries()) {
        if (targetName === rec.stationName) continue;
        const avgHa = circularMeanRad(entries.map((e) => e.meanHaRad));
        const avgHd =
          entries.reduce((sum, e) => {
            const ppm = e.ppm ?? 0;
            const prismMm = e.prismConstMm ?? 0;
            const sdCorr = e.meanSd * (1 + ppm * 1e-6) + prismMm / 1000;
            return sum + Math.abs(sdCorr * Math.sin(e.meanVaRad));
          }, 0) / entries.length;
        const avgVd =
          entries.reduce((sum, e) => {
            if (
              typeof e.targetZ === 'number' &&
              Number.isFinite(e.targetZ) &&
              stSetup &&
              Number.isFinite(stSetup.stationZ)
            ) {
              return sum + (e.targetZ - stSetup.stationZ);
            }
            const effHt = e.htUnset ? 0 : e.ht;
            const ppm = e.ppm ?? 0;
            const prismMm = e.prismConstMm ?? 0;
            const sdCorr = e.meanSd * (1 + ppm * 1e-6) + prismMm / 1000;
            const hdRaw = Math.abs(sdCorr * Math.sin(e.meanVaRad));
            const crCorr = ((1 - 0.13) * hdRaw * hdRaw) / (2 * 6371000);
            return sum + (sdCorr * Math.cos(e.meanVaRad) + crCorr + effHi - effHt);
          }, 0) / entries.length;

        const cleanTarget = isVerifyBacksightTargetName(targetName)
          ? targetName.slice(1)
          : targetName;

        result.push({
          id: `rd_${rec.id}_${targetName}`,
          source: 'round',
          sourceLabel: `電子野帳 (${entries.length}対回)`,
          stationName: rec.stationName,
          backsightName: bsName,
          toName: cleanTarget,
          turnRad: normalizeRad(avgHa - bsCircleHa),
          hd: Number(Math.max(0, avgHd).toFixed(4)),
          vd: Number(avgVd.toFixed(4)),
          createdAt: rec.createdAt,
          roundCount: entries.length,
        });
      }
    }

    // 2. 現況観測 (単回/2面観測) — observations are newest-first in job.observations, iterate chronologically
    const chronoObs = [...observations].reverse();
    const baseScale = defaultScale > 0 ? defaultScale : 1;
    for (const obs of chronoObs) {
      if (obs.sd <= 0 && obs.hd <= 0) continue;
      const stName = obs.stationName || station?.stationName || '';
      if (!stName || !obs.targetName) continue;
      const stSetup =
        (obs.stationSessionId ? stationSetupLookup.bySession.get(obs.stationSessionId) : undefined) ??
        stationSetupLookup.byName.get(stName) ??
        station;
      const bsName = obs.backsightName || stSetup?.backsightName;
      const f1Ha =
        obs.face === 2 ? normalizeRad(obs.haRad - Math.PI) : normalizeRad(obs.haRad);
      const bsCircleHa = getBacksightCircleHa(stSetup);
      const cleanTarget = isVerifyBacksightTargetName(obs.targetName)
        ? obs.targetName.slice(1)
        : obs.targetName;
      if (cleanTarget === stName) continue;

      let groundHd: number;
      if (obs.sd > 0) {
        const ppm = obs.ppm ?? 0;
        const prismMm = obs.prismConstMm ?? 0;
        const sdCorr = obs.sd * (1 + ppm * 1e-6) + prismMm / 1000;
        groundHd = Math.abs(sdCorr * Math.sin(obs.vaRad));
      } else {
        groundHd = obs.hd / baseScale;
      }

      result.push({
        id: `obs_${obs.id}`,
        source: 'obs',
        sourceLabel: obs.twoFaceCheck ? '現況観測 (2面)' : '現況観測',
        stationName: stName,
        backsightName: bsName,
        toName: cleanTarget,
        turnRad: normalizeRad(f1Ha - bsCircleHa),
        hd: Number(Math.max(0, groundHd).toFixed(4)),
        vd: Number(obs.vd.toFixed(4)),
        createdAt: obs.timestamp,
      });
    }

    return result;
  }, [rounds, observations, station, stationSetupLookup, defaultScale]);

  const roundEdgeCount = useMemo(
    () => allObservedEdges.filter((e) => e.source === 'round').length,
    [allObservedEdges]
  );
  const obsEdgeCount = useMemo(
    () => allObservedEdges.filter((e) => e.source === 'obs').length,
    [allObservedEdges]
  );

  const filteredObservedEdges = useMemo(() => {
    if (sourceFilter === 'all') return allObservedEdges;
    return allObservedEdges.filter((e) => e.source === sourceFilter);
  }, [allObservedEdges, sourceFilter]);

  // Keep selected point IDs synchronized whenever job or imported points change
  useEffect(() => {
    if (points.length === 0) {
      setStartPtId('');
      setBsPtId('');
      setEndPtId('');
      setThirdPtId('');
      return;
    }
    if (!points.some((p) => p.id === startPtId)) {
      const firstObservedStationName =
        allObservedEdges[0]?.stationName ?? station?.stationName ?? '';
      const defStart =
        points.find((p) => p.name === firstObservedStationName) ?? points[0];
      setStartPtId(defStart.id);
      setStartHOverride(defStart.z.toFixed(3));
    }
    if (bsPtId !== '__AUTO__' && !points.some((p) => p.id === bsPtId)) {
      const firstBsName =
        allObservedEdges[0]?.backsightName ?? station?.backsightName ?? '';
      const defBs =
        points.find((p) => p.name === firstBsName) ?? points[1] ?? points[0];
      setBsPtId(defBs.id);
    }
    if (!points.some((p) => p.id === endPtId)) {
      setEndPtId((points[2] ?? points[1] ?? points[0]).id);
    }
    if (!points.some((p) => p.id === thirdPtId)) {
      setThirdPtId((points[2] ?? points[0]).id);
    }
  }, [points, startPtId, bsPtId, endPtId, thirdPtId, allObservedEdges, station]);

  const startPt = points.find((p) => p.id === startPtId) ?? points[0] ?? null;
  const bsPt =
    bsPtId === '__AUTO__'
      ? null
      : points.find((p) => p.id === bsPtId) ?? points[1] ?? startPt;
  const endPt = points.find((p) => p.id === endPtId) ?? points[1] ?? startPt;
  const thirdPt = points.find((p) => p.id === thirdPtId) ?? null;

  const initialAzRad = useMemo(() => {
    if (!startPt || !bsPt || startPt.id === bsPt.id) return 0;
    return calcAzimuthAndDist(startPt.x, startPt.y, startPt.z, bsPt.x, bsPt.y, bsPt.z)
      .azimuthRad;
  }, [startPt, bsPt]);

  // Automatic observation-to-route assembly from 電子野帳 & 現況観測
  const autoAssembleFromObservations = useCallback(
    (
      method: TraverseMethod,
      stPoint: SurveyPoint | null,
      bsPoint: SurveyPoint | null,
      edPoint: SurveyPoint | null,
      edges: ObservedTraverseLeg[]
    ) => {
      setComputed(null);
      setCalcError(null);
      setRegisteredNotice(null);

      if (!stPoint || edges.length === 0) {
        setLegs([]);
        setAutoDetectedClosingAngleRad(null);
        setAutoImportNote(
          edges.length === 0
            ? '電子野帳または現況観測のデータがありません'
            : '始点を選択してください'
        );
        return;
      }

      // Deduplicate edges per (stationName -> toName), preferring 電子野帳 (round) over 現況観測 (obs), and latest entry
      const dedupBestEdge = (list: ObservedTraverseLeg[], preferredBs?: string) => {
        const bestByKey = new Map<string, ObservedTraverseLeg>();
        for (const e of list) {
          const key = `${e.stationName}__${e.toName}`;
          const prev = bestByKey.get(key);
          if (!prev) {
            bestByKey.set(key, e);
            continue;
          }
          const score = (x: ObservedTraverseLeg) =>
            (x.source === 'round' ? 10 : 0) +
            (preferredBs && x.backsightName === preferredBs ? 5 : 0);
          if (score(e) >= score(prev)) {
            bestByKey.set(key, e);
          }
        }
        return Array.from(bestByKey.values());
      };

      // 1. 放射座標: all targets observed from startPt (excluding backsight & self)
      if (method === 'radial') {
        const fromSt = edges.filter(
          (e) =>
            e.stationName === stPoint.name &&
            e.toName !== stPoint.name &&
            (!bsPoint || e.toName !== bsPoint.name)
        );
        const picked = dedupBestEdge(fromSt, bsPoint?.name);
        setLegs(picked);
        setAutoDetectedClosingAngleRad(null);
        setAutoImportNote(
          picked.length > 0
            ? `${stPoint.name} からの観測データ ${picked.length}点を自動取込しました`
            : `${stPoint.name} からの観測データが見つかりません（始点を観測した器械点に合わせてください）`
        );
        return;
      }

      // Build adjacency map by stationName (preferring 電子野帳)
      const byStation = new Map<string, ObservedTraverseLeg[]>();
      for (const e of edges) {
        const arr = byStation.get(e.stationName) ?? [];
        arr.push(e);
        byStation.set(e.stationName, arr);
      }

      const pickOutgoing = (
        curSt: string,
        prevBs: string | undefined,
        allowReturnToStart: boolean
      ) => {
        const raw = byStation.get(curSt) ?? [];
        const candidates = raw.filter((e) => {
          if (e.toName === curSt) return false;
          if (prevBs && e.toName === prevBs && !(allowReturnToStart && e.toName === stPoint.name)) {
            return false;
          }
          return true;
        });
        return dedupBestEdge(candidates, prevBs);
      };

      const needsTarget =
        method === 'connecting' || method === 'two_point' || method === 'three_point';
      const goalName =
        method === 'closed'
          ? stPoint.name
          : needsTarget && edPoint && edPoint.name !== stPoint.name
          ? edPoint.name
          : null;

      let chosenPath: ObservedTraverseLeg[] = [];

      // 2. Search for a complete station-to-station chain from stPoint -> ... -> goalName
      if (goalName) {
        interface Node {
          cur: string;
          prevBs: string | undefined;
          path: ObservedTraverseLeg[];
          visited: Set<string>;
        }
        const queue: Node[] = [
          {
            cur: stPoint.name,
            prevBs: bsPoint?.name,
            path: [],
            visited: new Set([stPoint.name]),
          },
        ];
        let bestPath: ObservedTraverseLeg[] | null = null;
        let safety = 0;
        while (queue.length > 0 && safety < 250) {
          safety += 1;
          const node = queue.shift()!;
          if (node.path.length >= 16) continue;
          const allowLoopClose = method === 'closed' && node.path.length >= 2;
          const outs = pickOutgoing(node.cur, node.prevBs, allowLoopClose);
          // Prefer 電子野帳 first
          outs.sort((a, b) => (b.source === 'round' ? 1 : 0) - (a.source === 'round' ? 1 : 0));

          for (const edge of outs) {
            if (edge.toName === goalName) {
              if (method !== 'closed' || node.path.length >= 2) {
                bestPath = [...node.path, edge];
                break;
              }
              continue;
            }
            if (node.visited.has(edge.toName)) continue;
            // Only expand into stations that actually have outgoing observations
            if (!byStation.has(edge.toName)) continue;
            const nextVisited = new Set(node.visited);
            nextVisited.add(edge.toName);
            queue.push({
              cur: edge.toName,
              prevBs: node.cur,
              path: [...node.path, edge],
              visited: nextVisited,
            });
          }
          if (bestPath) break;
        }
        if (bestPath) {
          chosenPath = bestPath;
        }
      }

      // 3. Fallback / Open traverse: greedily follow station-to-station observations from stPoint
      if (chosenPath.length === 0) {
        const visited = new Set<string>([stPoint.name]);
        let cur = stPoint.name;
        let prevBs = bsPoint?.name;
        for (let step = 0; step < 16; step++) {
          const outs = pickOutgoing(cur, prevBs, method === 'closed' && step >= 2);
          if (outs.length === 0) break;
          // Prefer edge whose target has outgoing observations (continues the traverse chain), then 電子野帳
          outs.sort((a, b) => {
            const aChain = byStation.has(a.toName) && !visited.has(a.toName) ? 1 : 0;
            const bChain = byStation.has(b.toName) && !visited.has(b.toName) ? 1 : 0;
            if (bChain !== aChain) return bChain - aChain;
            return (b.source === 'round' ? 1 : 0) - (a.source === 'round' ? 1 : 0);
          });
          const next = outs.find((e) => !visited.has(e.toName) || (method === 'closed' && e.toName === stPoint.name && step >= 2));
          if (!next) break;
          chosenPath.push(next);
          if (method === 'closed' && next.toName === stPoint.name) break;
          visited.add(next.toName);
          prevBs = cur;
          cur = next.toName;
        }
      }

      // Detect optional closing angle for closed loop returning to startPt -> backsight
      let detectedClosingRad: number | null = null;
      if (
        method === 'closed' &&
        chosenPath.length >= 2 &&
        chosenPath[chosenPath.length - 1].toName === stPoint.name &&
        bsPoint
      ) {
        const lastStationName = chosenPath[chosenPath.length - 1].stationName;
        const closingObs = (byStation.get(stPoint.name) ?? []).find(
          (e) => e.backsightName === lastStationName && e.toName === bsPoint.name
        );
        if (closingObs) {
          detectedClosingRad = closingObs.turnRad;
        }
      }

      setLegs(chosenPath);
      setAutoDetectedClosingAngleRad(detectedClosingRad);

      if (chosenPath.length > 0) {
        const routeStr = [stPoint.name, ...chosenPath.map((l) => l.toName)].join(' → ');
        const reachedGoal = goalName && chosenPath[chosenPath.length - 1].toName === goalName;
        setAutoImportNote(
          reachedGoal
            ? `観測データから路線を自動取込しました (${routeStr})`
            : `始点 ${stPoint.name} からの観測 ${chosenPath.length}測線を自動取込しました (${routeStr})`
        );
      } else {
        setAutoImportNote(
          `${stPoint.name} からの観測データが見つかりません。始点を観測済みの器械点に変更するか、下の「観測データを追加」から選んでください。`
        );
      }
    },
    []
  );

  // Auto-import whenever method, key points, source filter, or underlying observations change
  useEffect(() => {
    if (!selectedMethod) return;
    autoAssembleFromObservations(
      selectedMethod,
      startPt,
      bsPt,
      endPt,
      filteredObservedEdges
    );
  }, [
    selectedMethod,
    startPt?.id,
    bsPt?.id,
    endPt?.id,
    filteredObservedEdges,
    autoAssembleFromObservations,
  ]);

  // Selectable recorded observations not yet in legs (for optional manual append from recorded data only)
  const remainingRecordedEdges = useMemo(() => {
    const usedIds = new Set(legs.map((l) => l.id));
    return filteredObservedEdges.filter((e) => !usedIds.has(e.id));
  }, [filteredObservedEdges, legs]);

  const runCalculation = () => {
    setCalcError(null);
    if (!startPt || legs.length === 0 || !selectedMethod) {
      setCalcError('始点と1本以上の観測データが必要です');
      return;
    }

    const sf = parseFloat(scaleInput) || 1.0;
    const parsedStartH = startHOverride.trim() === '' ? NaN : parseFloat(startHOverride);
    const hasValidStartH = !Number.isNaN(parsedStartH);
    const baseZ = hasValidStartH ? parsedStartH : startPt.z;

    const useTwoPtAutoAzimuth =
      selectedMethod === 'two_point' &&
      endPt &&
      endPt.id !== startPt.id &&
      (!bsPt || bsPt.id === startPt.id);

    const closingBsPt =
      closingBsPtId !== '__NONE__' ? points.find((p) => p.id === closingBsPtId) ?? null : null;

    let targetClosingAzRad: number | null = null;
    if (!useTwoPtAutoAzimuth) {
      if (selectedMethod === 'closed' && autoDetectedClosingAngleRad !== null) {
        targetClosingAzRad = initialAzRad;
      } else if (
        (selectedMethod === 'connecting' || selectedMethod === 'three_point') &&
        endPt &&
        closingBsPt &&
        closingBsPt.id !== endPt.id
      ) {
        targetClosingAzRad = calcAzimuthAndDist(
          endPt.x,
          endPt.y,
          endPt.z,
          closingBsPt.x,
          closingBsPt.y,
          closingBsPt.z
        ).azimuthRad;
      }
    }

    const computeAngularError = (azStartRad: number) => {
      if (targetClosingAzRad === null || legs.length === 0) {
        return {misclosureSec: 0, perLegCorrRad: 0};
      }
      let prevAz = normalizeRad(azStartRad + Math.PI);
      let lastAz = azStartRad;
      for (let i = 0; i < legs.length; i++) {
        const turnRad = legs[i].turnRad;
        lastAz =
          i === 0
            ? normalizeRad(azStartRad + turnRad)
            : normalizeRad(prevAz + Math.PI + turnRad);
        prevAz = lastAz;
      }
      const observedClosingAz =
        selectedMethod === 'closed' && autoDetectedClosingAngleRad !== null
          ? normalizeRad(lastAz + Math.PI + autoDetectedClosingAngleRad)
          : lastAz;
      const angleStationCount = selectedMethod === 'closed' ? legs.length + 1 : legs.length;
      const diffRad = signedAngleDiffRad(observedClosingAz, targetClosingAzRad);
      return {
        misclosureSec: Math.round(radToArcSec(diffRad) * 10) / 10,
        perLegCorrRad: distributeAngleError ? -diffRad / angleStationCount : 0,
      };
    };

    const runForward = (azStartRad: number, perLegAngleCorrRad: number) => {
      let curX = startPt.x;
      let curY = startPt.y;
      let curZ = baseZ;
      let prevAz = normalizeRad(azStartRad + Math.PI);
      let totalLen = 0;
      let sumAbsDx = 0;
      let sumAbsDy = 0;

      const list: Array<{
        name: string;
        az: number;
        dx: number;
        dy: number;
        rawX: number;
        rawY: number;
        rawZ: number;
        hd: number;
      }> = [];

      for (let i = 0; i < legs.length; i++) {
        const leg = legs[i];
        const clockwiseTurnRad = leg.turnRad;
        const az =
          selectedMethod === 'radial'
            ? normalizeRad(azStartRad + clockwiseTurnRad)
            : i === 0
            ? normalizeRad(azStartRad + clockwiseTurnRad + perLegAngleCorrRad)
            : normalizeRad(prevAz + Math.PI + clockwiseTurnRad + perLegAngleCorrRad);

        const hdScaled = Math.max(0, leg.hd) * sf;
        totalLen += hdScaled;

        const ddx = hdScaled * Math.cos(az);
        const ddy = hdScaled * Math.sin(az);
        sumAbsDx += Math.abs(ddx);
        sumAbsDy += Math.abs(ddy);

        const nx = selectedMethod === 'radial' ? startPt.x + ddx : curX + ddx;
        const ny = selectedMethod === 'radial' ? startPt.y + ddy : curY + ddy;
        const nz = selectedMethod === 'radial' ? baseZ + leg.vd : curZ + leg.vd;

        list.push({
          name: leg.toName || `TR-${i + 1}`,
          az,
          dx: ddx,
          dy: ddy,
          rawX: nx,
          rawY: ny,
          rawZ: nz,
          hd: hdScaled,
        });

        if (selectedMethod !== 'radial') {
          curX = nx;
          curY = ny;
          curZ = nz;
          prevAz = az;
        }
      }
      return {list, endX: curX, endY: curY, endZ: curZ, totalLen, sumAbsDx, sumAbsDy};
    };

    let effectiveStartAz = initialAzRad;
    const angInfo = computeAngularError(effectiveStartAz);
    let pass = runForward(effectiveStartAz, angInfo.perLegCorrRad);

    if (useTwoPtAutoAzimuth && endPt) {
      const targetChord = calcAzimuthAndDist(
        startPt.x,
        startPt.y,
        startPt.z,
        endPt.x,
        endPt.y,
        endPt.z
      );
      const rawChord = calcAzimuthAndDist(
        startPt.x,
        startPt.y,
        baseZ,
        pass.endX,
        pass.endY,
        pass.endZ
      );
      if (rawChord.hd > 1e-6 && targetChord.hd > 1e-6) {
        effectiveStartAz = normalizeRad(targetChord.azimuthRad - rawChord.azimuthRad);
        pass = runForward(effectiveStartAz, 0);
      }
    }

    const {
      list: rawResults,
      endX: curX,
      endY: curY,
      endZ: curZ,
      totalLen,
      sumAbsDx,
      sumAbsDy,
    } = pass;

    let closureDx = 0;
    let closureDy = 0;
    let closureDz = 0;
    if (selectedMethod === 'closed') {
      closureDx = curX - startPt.x;
      closureDy = curY - startPt.y;
      closureDz = hasValidStartH ? curZ - baseZ : 0;
    } else if (
      (selectedMethod === 'connecting' ||
        selectedMethod === 'two_point' ||
        selectedMethod === 'three_point') &&
      endPt
    ) {
      closureDx = curX - endPt.x;
      closureDy = curY - endPt.y;
      closureDz = hasValidStartH ? curZ - endPt.z : 0;
    }

    const closureDist = Math.hypot(closureDx, closureDy);
    const ratio =
      closureDist > 1e-6 && totalLen > 0 ? Math.round(totalLen / closureDist) : 0;
    const closingRatioText =
      selectedMethod === 'open' || selectedMethod === 'radial'
        ? '補正なし'
        : closureDist <= 1e-5
        ? '完全閉合'
        : `1 / ${ratio.toLocaleString()}`;

    let cumDist = 0;
    let cumAbsDx = 0;
    let cumAbsDy = 0;
    const isAdjustedMode =
      selectedMethod !== 'open' && selectedMethod !== 'radial' && totalLen > 0;
    const adjustedPoints: TraverseCalculatedPoint[] = rawResults.map((r) => {
      cumDist += r.hd;
      cumAbsDx += Math.abs(r.dx);
      cumAbsDy += Math.abs(r.dy);
      const weightX = !isAdjustedMode
        ? 0
        : adjustmentMode === 'transit' && sumAbsDx > 1e-6
        ? cumAbsDx / sumAbsDx
        : cumDist / totalLen;
      const weightY = !isAdjustedMode
        ? 0
        : adjustmentMode === 'transit' && sumAbsDy > 1e-6
        ? cumAbsDy / sumAbsDy
        : cumDist / totalLen;
      const weightZ = !isAdjustedMode ? 0 : cumDist / totalLen;
      return {
        name: r.name,
        azimuthRad: r.az,
        rawX: r.rawX,
        rawY: r.rawY,
        rawZ: r.rawZ,
        adjX: r.rawX - closureDx * weightX,
        adjY: r.rawY - closureDy * weightY,
        adjZ: hasValidStartH ? r.rawZ - closureDz * weightZ : 0,
        hd: r.hd,
      };
    });

    let thirdPointCheck: TraverseRecord['thirdPointCheck'] | undefined;
    if (selectedMethod === 'three_point' && thirdPt && adjustedPoints.length > 0) {
      const matched =
        adjustedPoints.find((p) => p.name === thirdPt.name) ??
        adjustedPoints.reduce((best, cur) =>
          Math.hypot(cur.adjX - thirdPt.x, cur.adjY - thirdPt.y) <
          Math.hypot(best.adjX - thirdPt.x, best.adjY - thirdPt.y)
            ? cur
            : best
        );
      const dX = matched.adjX - thirdPt.x;
      const dY = matched.adjY - thirdPt.y;
      thirdPointCheck = {
        name: `${thirdPt.name} (対 ${matched.name})`,
        dX,
        dY,
        distMm: Math.round(Math.hypot(dX, dY) * 1000 * 10) / 10,
      };
    }

    const record: TraverseRecord = {
      id: `trav_${Date.now()}`,
      method: selectedMethod,
      startPointName: startPt.name,
      backsightName: useTwoPtAutoAzimuth
        ? `${endPt?.name ?? ''}(2点結合方位)`
        : bsPt?.name ?? startPt.name,
      endPointName:
        selectedMethod === 'connecting' ||
        selectedMethod === 'two_point' ||
        selectedMethod === 'three_point'
          ? endPt?.name
          : undefined,
      closingRatioText,
      closureDx,
      closureDy,
      closureDist,
      totalLength: totalLen,
      scaleFactor: sf,
      adjustmentMode,
      angleMisclosureSec: targetClosingAzRad !== null ? angInfo.misclosureSec : undefined,
      angleAdjusted: targetClosingAzRad !== null && distributeAngleError,
      thirdPointCheck,
      points: adjustedPoints,
      createdAt: new Date().toLocaleString('ja-JP', {hour12: false}),
    };
    setComputed(record);
    setRegisteredNotice(null);
  };

  const exportTraverseReportCsv = (rec: TraverseRecord) => {
    const methodLabel = METHOD_META.find((m) => m.id === rec.method)?.label ?? rec.method;
    const lines = [
      `トラバース計算書,${methodLabel},作成日時,${rec.createdAt}`,
      `始点,${rec.startPointName},後視点,${rec.backsightName},終点,${rec.endPointName ?? '-'}`,
      `補正方式,${rec.adjustmentMode === 'transit' ? 'トランジット則' : 'コンパス則'},縮尺係数,${rec.scaleFactor},総路線長(m),${rec.totalLength.toFixed(4)}`,
      `閉合差ΔX(mm),${(rec.closureDx * 1000).toFixed(2)},閉合差ΔY(mm),${(rec.closureDy * 1000).toFixed(2)},合成閉合差(mm),${(rec.closureDist * 1000).toFixed(2)},閉合比,${rec.closingRatioText}`,
      ...(rec.angleMisclosureSec !== undefined
        ? [
            `角閉合差(秒),${rec.angleMisclosureSec},角度事前配賦,${rec.angleAdjusted ? 'あり' : 'なし'}`,
          ]
        : []),
      '',
      '点名,方向角,距離(m),生X(m),生Y(m),生Z(m),補正X(m),補正Y(m),補正Z(m)',
      ...rec.points.map(
        (p) =>
          `${p.name},${formatDMS(p.azimuthRad)},${p.hd.toFixed(4)},${p.rawX.toFixed(4)},${p.rawY.toFixed(4)},${p.rawZ.toFixed(4)},${p.adjX.toFixed(4)},${p.adjY.toFixed(4)},${p.adjZ.toFixed(4)}`
      ),
    ];
    triggerFileDownload(
      `traverse_${rec.startPointName}_${methodLabel}.csv`,
      '\uFEFF' + lines.join('\r\n'),
      'text/csv;charset=utf-8'
    );
  };

  const renderGuideModal = () =>
    showGuide && (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="トラバース計算の説明"
        className="fixed inset-0 z-50 bg-slate-900/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        onClick={() => setShowGuide(false)}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl bg-white border border-slate-200 text-slate-900 max-h-[86dvh] flex flex-col overflow-hidden shadow-2xl pb-safe"
        >
          <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#CA8A04]" />
              <span className="text-sm font-extrabold text-slate-900">
                トラバース計算の説明
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              aria-label="閉じる"
              className="w-8 h-8 rounded-lg hover:bg-slate-200 flex items-center justify-center text-slate-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs leading-relaxed">
            {/* Auto import overview */}
            <div className="rounded-xl bg-amber-50/80 border border-amber-200 p-3 space-y-1">
              <div className="font-extrabold text-[#92400E]">
                観測データからの自動取込
              </div>
              <p className="text-slate-700">
                「電子野帳（対回観測）」や「現況観測」で記録した角度・距離データを器械点の移動順に自動でつないで取り込みます。同じ測線に両方のデータがある場合は、精度の高い<strong>電子野帳（対回平均）</strong>を自動で優先します。
              </p>
            </div>

            {/* 6 Methods */}
            <div className="space-y-2">
              <div className="font-extrabold text-slate-900 text-[13px]">
                1. 計算種別（路線の組み方）
              </div>
              <div className="space-y-1.5">
                {METHOD_META.map((m) => {
                  const isCurrent = selectedMethod === m.id;
                  return (
                    <div
                      key={`guide_${m.id}`}
                      className={`rounded-xl border p-2.5 space-y-1 ${
                        isCurrent
                          ? 'bg-[#FEFCE8] border-[#CA8A04]'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-extrabold text-slate-900 flex items-center gap-1.5">
                          <span>{m.label}</span>
                          {isCurrent && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FACC15] text-slate-950 text-[10px] font-extrabold leading-none">
                              選択中
                            </span>
                          )}
                        </span>
                        <span className="text-[10.5px] font-bold text-slate-500">
                          {m.knownPointsHint}
                        </span>
                      </div>
                      <p className="text-slate-700 text-[11.5px]">{m.guideDetail}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Key difference callout: 結合 vs 2点結合 */}
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 space-y-1">
              <div className="font-extrabold text-sky-900">
                「結合」と「2点結合」の違い
              </div>
              <p className="text-slate-700 text-[11.5px]">
                <strong>結合</strong>は始点で後視点を視準できる（既知点3〜4点）通常の結合で、角閉合差の点検も行えます。
                <strong>2点結合</strong>は始点・終点の2点しか既知点がない（後視点がない）ときに使い、路線全体を始点→終点の方位へ自動回転して結合します。
              </p>
            </div>

            {/* Adjustment modes */}
            <div className="space-y-1.5">
              <div className="font-extrabold text-slate-900 text-[13px]">
                2. 誤差調整（配賦）方式
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5 text-[11.5px] text-slate-700">
                <div>
                  <strong className="text-slate-900">コンパス則（ボージッチ則）</strong>：
                  各測線の<strong>辺長に比例</strong>してΔX・ΔYの閉合差を配賦します。角度と距離の精度が同程度のTS測量で標準的に使用します。
                </div>
                <div>
                  <strong className="text-slate-900">トランジット則</strong>：
                  各測線の<strong>|ΔX|・|ΔY|の大きさ</strong>に比例して配賦します。距離より測角精度が高い路線に向きます。
                </div>
                <div>
                  <strong className="text-slate-900">角誤差均等配賦</strong>：
                  終点側の結合方位点（または閉合時の後視観測）がある場合、生じた角閉合差を各測点へ均等に割り振ってから座標計算します。
                </div>
              </div>
            </div>
          </div>

          <div className="p-3 bg-white border-t border-slate-200 shrink-0">
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[42px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-xs"
            >
              閉じる
            </button>
          </div>
        </div>
      </div>
    );

  if (!selectedMethod) {
    return (
      <div className="h-full flex flex-col bg-[#F8FAFC] text-slate-900">
        <div className="bg-white border-b border-slate-200 text-slate-900 px-3 py-2 flex items-center justify-between gap-2 shrink-0 min-h-[44px]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base font-bold truncate">トラバース計算</span>
            <span className="text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600 whitespace-nowrap">
              観測 {allObservedEdges.length}件
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowGuide(true)}
            className="min-h-[32px] px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#92400E] text-xs font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>説明</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          <div className="grid grid-cols-3 gap-2.5">
            {METHOD_META.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setSelectedMethod(m.id);
                  if (m.id === 'two_point') {
                    setBsPtId('__AUTO__');
                  } else if (bsPtId === '__AUTO__') {
                    const defBs =
                      points.find((p) => p.name === station?.backsightName) ??
                      points[1] ??
                      points[0];
                    if (defBs) setBsPtId(defBs.id);
                  }
                  setComputed(null);
                  setRegisteredNotice(null);
                  setCalcError(null);
                }}
                className="min-h-[104px] rounded-2xl bg-white hover:bg-[#FEFCE8] border-2 border-slate-200 hover:border-[#CA8A04] p-2.5 flex flex-col items-center justify-center gap-2 shadow-sm active:scale-95 transition-all"
              >
                <div className="flex items-center justify-center">{m.renderIcon()}</div>
                <span className="text-xs font-extrabold text-slate-900 whitespace-nowrap">
                  {m.label}
                </span>
              </button>
            ))}
          </div>

          <div className="bg-white rounded-lg border border-slate-300 p-3 space-y-2">
            <div className="text-xs font-bold text-slate-700 border-b border-slate-200 pb-1.5">
              計算履歴 ({history.length}件 · タップで結果再表示)
            </div>
            {history.length === 0 ? (
              <div className="py-4 px-2 text-center text-[11px] sm:text-xs text-slate-500 whitespace-nowrap truncate">
                保存された計算履歴はまだありません
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {history.map((h) => {
                  const label = METHOD_META.find((m) => m.id === h.method)?.label ?? h.method;
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => {
                        setSelectedMethod(h.method);
                        setComputed(h);
                        setRegisteredNotice('保存済みの計算履歴を表示しています');
                      }}
                      className="w-full py-2 text-left text-xs space-y-0.5 hover:bg-amber-50 px-1 rounded transition-colors"
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span>
                          [{label}] {h.startPointName} → {h.points.length}点
                        </span>
                        <span className="font-mono text-[#92400E]">{h.closingRatioText}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 flex justify-between">
                        <span>
                          延長 {h.totalLength.toFixed(2)}m · 閉合差{' '}
                          {(h.closureDist * 1000).toFixed(1)}mm
                        </span>
                        <span>{h.createdAt}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {renderGuideModal()}
      </div>
    );
  }

  const activeMeta = METHOD_META.find((m) => m.id === selectedMethod)!;

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] text-slate-900">
      <div className="bg-white border-b border-slate-200 text-slate-900 px-3 py-2 flex items-center justify-between gap-2 shrink-0 min-h-[44px]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setSelectedMethod(null)}
            className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold flex items-center gap-0.5 shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>一覧</span>
          </button>
          <span className="text-sm sm:text-base font-bold truncate">
            トラバース・{activeMeta.label}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="min-h-[32px] px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#92400E] text-xs font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <HelpCircle className="w-3.5 h-3.5" />
          <span>説明</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 text-xs">
        {points.length === 0 ? (
          <div className="bg-white rounded-lg border border-slate-300 p-4 text-center space-y-1">
            <div className="font-bold text-slate-700">既知座標がありません</div>
            <div className="text-[11px] text-slate-500">
              「データ管理」または「入出力」から座標点を取り込んでください。
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-slate-300 p-3 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">始点</label>
                <select
                  value={startPtId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setStartPtId(nextId);
                    const p = points.find((pt) => pt.id === nextId);
                    if (p) setStartHOverride(p.z.toFixed(3));
                  }}
                  className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-bold text-sm sm:text-xs"
                >
                  {points.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {selectedMethod === 'two_point' ? '後視点 (2点のみ時は自動方位)' : '後視点'}
                </label>
                <select
                  value={bsPtId}
                  onChange={(e) => setBsPtId(e.target.value)}
                  className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-bold text-sm sm:text-xs"
                >
                  {selectedMethod === 'two_point' && (
                    <option value="__AUTO__">自動 (始点→終点結合方位)</option>
                  )}
                  {points.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(selectedMethod === 'connecting' ||
                selectedMethod === 'two_point' ||
                selectedMethod === 'three_point') && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    終点 (結合先)
                  </label>
                  <select
                    value={endPtId}
                    onChange={(e) => setEndPtId(e.target.value)}
                    className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-bold text-sm sm:text-xs"
                  >
                    {points.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedMethod === 'three_point' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    第3既知点 (点検点)
                  </label>
                  <select
                    value={thirdPtId}
                    onChange={(e) => setThirdPtId(e.target.value)}
                    className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-bold text-sm sm:text-xs"
                  >
                    {points.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  始点H (空欄で高さ計算除外)
                </label>
                <input
                  type="number"
                  step="0.001"
                  placeholder="空欄可"
                  value={startHOverride}
                  onChange={(e) => setStartHOverride(e.target.value)}
                  className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-mono tabular-nums font-bold text-sm sm:text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">縮尺係数</label>
                <input
                  type="number"
                  step="0.00001"
                  value={scaleInput}
                  onChange={(e) => setScaleInput(e.target.value)}
                  className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-mono tabular-nums font-bold text-sm sm:text-xs"
                />
              </div>

              {(selectedMethod === 'connecting' || selectedMethod === 'three_point') && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    終点側 結合方位点 (角検査用)
                  </label>
                  <select
                    value={closingBsPtId}
                    onChange={(e) => setClosingBsPtId(e.target.value)}
                    className="w-full h-11 px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-bold text-sm sm:text-xs"
                  >
                    <option value="__NONE__">指定なし (座標のみ配賦)</option>
                    {points.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {selectedMethod !== 'open' && selectedMethod !== 'radial' && (
              <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-slate-600">補正法:</span>
                  <button
                    type="button"
                    onClick={() => setAdjustmentMode('compass')}
                    className={`min-h-[34px] px-2.5 rounded-lg font-bold border ${
                      adjustmentMode === 'compass'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    コンパス則
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjustmentMode('transit')}
                    className={`min-h-[34px] px-2.5 rounded-lg font-bold border ${
                      adjustmentMode === 'transit'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    トランジット則
                  </button>
                </div>
                <label className="flex items-center gap-1 cursor-pointer font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={distributeAngleError}
                    onChange={(e) => setDistributeAngleError(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#CA8A04]"
                  />
                  <span>角誤差均等配賦</span>
                </label>
              </div>
            )}

            <div className="text-[11px] font-mono text-slate-500">
              基準方向角:{' '}
              {bsPtId === '__AUTO__' && startPt && endPt
                ? `${formatDMS(
                    calcAzimuthAndDist(
                      startPt.x,
                      startPt.y,
                      startPt.z,
                      endPt.x,
                      endPt.y,
                      endPt.z
                    ).azimuthRad
                  )} (2点結合)`
                : formatDMS(initialAzRad)}
            </div>
          </div>
        )}

        {/* Auto-Imported Observation Route (電子野帳 / 現況観測) */}
        <div className="bg-white rounded-xl border border-slate-300 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-bold text-slate-800">
              {selectedMethod === 'radial'
                ? '自動取込された放射観測データ'
                : '自動取込された観測路線'}
              {legs.length > 0 ? ` (${legs.length}測線)` : ''}
            </span>
            <div className="flex items-center gap-1.5">
              {roundEdgeCount > 0 && obsEdgeCount > 0 && (
                <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                  {(
                    [
                      {id: 'all', label: 'すべて'},
                      {id: 'round', label: `野帳(${roundEdgeCount})`},
                      {id: 'obs', label: `現況(${obsEdgeCount})`},
                    ] as const
                  ).map((sf) => (
                    <button
                      key={sf.id}
                      type="button"
                      onClick={() => setSourceFilter(sf.id)}
                      className={`min-h-[26px] px-1.5 rounded text-[10px] font-bold whitespace-nowrap ${
                        sourceFilter === sf.id
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {sf.label}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() =>
                  autoAssembleFromObservations(
                    selectedMethod,
                    startPt,
                    bsPt,
                    endPt,
                    filteredObservedEdges
                  )
                }
                className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>自動再取込</span>
              </button>
            </div>
          </div>

          {autoImportNote && (
            <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-700">
              {autoImportNote}
            </div>
          )}

          {legs.length === 0 ? (
            <div className="py-4 px-2.5 text-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 space-y-1">
              <div className="font-bold text-slate-700 text-xs whitespace-nowrap">取り込める観測データがありません</div>
              <div className="text-[11px] text-slate-500 whitespace-nowrap truncate">
                電子野帳・現況観測で記録すると自動取込されます
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
              {legs.map((leg, idx) => (
                <div
                  key={`${leg.id}_${idx}`}
                  className="px-2.5 py-2 bg-white flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[11px] font-bold text-slate-400">
                        #{idx + 1}
                      </span>
                      <span className="font-mono text-xs font-extrabold text-slate-900">
                        {leg.stationName} → {leg.toName}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold leading-none ${
                          leg.source === 'round'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-sky-50 text-sky-800 border border-sky-200'
                        }`}
                      >
                        {leg.sourceLabel}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>挟角 {formatDMS(leg.turnRad)}</span>
                      <span>HD {leg.hd.toFixed(3)}m</span>
                      <span>
                        高低 {leg.vd >= 0 ? '+' : ''}
                        {leg.vd.toFixed(3)}m
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setLegs((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label="この測線を除外"
                    className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-red-600 rounded-lg shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {remainingRecordedEdges.length > 0 && (
            <div className="flex items-center gap-1.5 pt-0.5">
              <Plus className="w-3.5 h-3.5 text-[#CA8A04] shrink-0" />
              <select
                value=""
                onChange={(e) => {
                  const found = remainingRecordedEdges.find((x) => x.id === e.target.value);
                  if (found) setLegs((prev) => [...prev, found]);
                }}
                aria-label="記録済み観測データから測線を追加"
                className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-amber-300 bg-amber-50/70 text-[#92400E] text-[11px] font-bold"
              >
                <option value="">記録済みの観測データから測線を追加…</option>
                {remainingRecordedEdges.map((e) => (
                  <option key={e.id} value={e.id}>
                    [{e.source === 'round' ? '野帳' : '現況'}] {e.stationName} → {e.toName} (HD{' '}
                    {e.hd.toFixed(2)}m)
                  </option>
                ))}
              </select>
            </div>
          )}

          {calcError && (
            <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 font-bold">
              {calcError}
            </div>
          )}

          <button
            type="button"
            onClick={runCalculation}
            disabled={!startPt || legs.length === 0}
            className="w-full min-h-[48px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] disabled:opacity-50 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-1.5 shadow"
          >
            <Calculator className="w-4 h-4" />
            <span>計算実行</span>
          </button>
        </div>

        {/* Computed Output */}
        {computed && (
          <div className="bg-white rounded-xl border border-slate-300 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-200 pb-2">
              <span className="font-bold text-slate-800">計算結果 ({activeMeta.label})</span>
              <span className="font-mono tabular-nums font-bold text-[#92400E]">
                閉合精度: {computed.closingRatioText}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-2.5 rounded-lg bg-slate-50 font-mono tabular-nums text-xs">
              <div>
                <div className="text-[11px] text-slate-500">総距離</div>
                <div className="font-bold">{computed.totalLength.toFixed(3)} m</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">閉合差 ΔX/ΔY</div>
                <div className="font-bold">
                  {(computed.closureDx * 1000).toFixed(1)} /{' '}
                  {(computed.closureDy * 1000).toFixed(1)}mm
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">合成誤差</div>
                <div className="font-bold">{(computed.closureDist * 1000).toFixed(1)} mm</div>
              </div>
            </div>

            {computed.angleMisclosureSec !== undefined && (
              <div className="px-2.5 py-2 rounded-lg bg-amber-50 border border-amber-200 font-mono tabular-nums text-[11px] flex flex-wrap items-center justify-between gap-1">
                <span>
                  角閉合差: {computed.angleMisclosureSec >= 0 ? '+' : ''}
                  {computed.angleMisclosureSec}″
                </span>
                <span
                  className={`font-bold ${
                    Math.abs(computed.angleMisclosureSec) <=
                    60 * Math.sqrt(Math.max(1, computed.points.length))
                      ? 'text-emerald-700'
                      : 'text-red-700'
                  }`}
                >
                  {computed.angleAdjusted ? '均等配賦済 · ' : ''}
                  {Math.abs(computed.angleMisclosureSec) <=
                  60 * Math.sqrt(Math.max(1, computed.points.length))
                    ? '4級基準点内'
                    : '角較差注意'}
                </span>
              </div>
            )}

            {computed.thirdPointCheck && (
              <div className="px-2.5 py-2 rounded-lg bg-amber-50 border border-amber-200 font-mono tabular-nums text-[11px] flex flex-wrap items-center justify-between gap-1">
                <span>第3点点検 ({computed.thirdPointCheck.name})</span>
                <span className="font-bold text-amber-900">
                  較差 {computed.thirdPointCheck.distMm} mm (ΔX{' '}
                  {(computed.thirdPointCheck.dX * 1000).toFixed(1)} / ΔY{' '}
                  {(computed.thirdPointCheck.dY * 1000).toFixed(1)})
                </span>
              </div>
            )}

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
              {computed.points.map((pt) => (
                <div
                  key={pt.name}
                  className="px-2.5 py-2 font-mono tabular-nums text-xs flex flex-col sm:flex-row sm:justify-between gap-0.5"
                >
                  <span className="font-bold text-slate-900">{pt.name}</span>
                  <span className="text-slate-700">
                    X {pt.adjX.toFixed(4)} · Y {pt.adjY.toFixed(4)}
                  </span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => exportTraverseReportCsv(computed)}
                className="min-h-[46px] rounded-lg border border-[#CA8A04] bg-[#FEF9C3] hover:bg-[#FEF08A] text-[#92400E] font-bold text-xs flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>計算書CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onRegisterCalculatedPoints(
                    computed.points.map((p) => ({
                      name: p.name,
                      x: Number(p.adjX.toFixed(4)),
                      y: Number(p.adjY.toFixed(4)),
                      z: Number(p.adjZ.toFixed(4)),
                      code: `トラバース(${activeMeta.label})`,
                      type: 'control',
                    })),
                    computed
                  );
                  setRegisteredNotice(
                    `${computed.points.length}点の補正座標を現場に登録しました`
                  );
                }}
                className="sm:col-span-2 min-h-[46px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>補正座標を一括登録 & 履歴保存</span>
              </button>
            </div>

            {registeredNotice && (
              <div className="flex items-center gap-1.5 text-emerald-700 font-bold text-xs">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{registeredNotice}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {renderGuideModal()}
    </div>
  );
};
