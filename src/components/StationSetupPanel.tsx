import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Compass,
  Crosshair,
  Eye,
  EyeOff,
  History,
  ListChecks,
  Map as MapIcon,
  Navigation,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  BackgroundMapType,
  GisLayer,
  MapOverlayConfig,
  PointType,
  ResectionInput,
  S5Telemetry,
  SoundSettings,
  StationSetup,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {
  calcAzimuthAndDist,
  calcPPM,
  calcPointFromPolar,
  degToRad,
  formatDMS,
  normalizeRad,
  radToArcSec,
  signedAngleDiffRad,
  solveResection,
} from '../utils/surveyMath';
import {applyRule, fmtCoord, fmtDist, fmtHeight, getActiveCalc} from '../utils/rounding';
import {SurveyPlanMap} from './SurveyPlanMap';
import {
  IconManualSetupIllust,
  IconResectionIllust,
  IconStationSetupIllust,
} from './SokurimoIcons';
import {
  playErrorBeep,
  playSuccessBeep,
  triggerSetupRangeFeedback,
  triggerSetupToleranceErrorFeedback,
} from '../utils/soundEngine';

interface StationSetupPanelProps {
  points: SurveyPoint[];
  lines?: SurveyLine[];
  station: StationSetup;
  previousStationName?: string | null;
  telemetry: S5Telemetry;
  simPrism?: {x: number; y: number; z: number};
  isSimulator?: boolean;
  zone?: number;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  scaleFactor: number;
  prismConstMm?: number;
  curvatureRefraction?: boolean;
  tempC?: number;
  pressureHpa?: number;
  onSetAtmosphere?: (tempC: number, pressureHpa: number) => void;
  ht: number;
  htUnset?: boolean;
  backsightToleranceMm?: number;
  tiltToleranceSec?: number;
  soundSettings?: SoundSettings;
  onMeasureSingle: () => Promise<S5Telemetry>;
  onCancelMeasure?: () => void;
  onApplyStation: (setup: StationSetup) => void;
  onApplyHorizontalZero?: (currentDisplayedF1Ha: number) => void;
  onReturnToObserve?: () => void;
  onGoToObserve?: () => void;
  returnLabel?: string;
  onMoveSimPrism?: (x: number, y: number, z?: number) => void;
  onTurnToAngles?: (haRad: number, vaRad: number) => void;
  onTurnToPoint?: (pt: SurveyPoint) => void;
  gisLayers?: GisLayer[];
  gisMaxDisplaySpanM?: number;
  onPromoteGisFeature?: (
    pt: Omit<SurveyPoint, 'id' | 'createdAt'>,
    action: 'register' | 'station' | 'backsight'
  ) => SurveyPoint;
  onRegisterPoint?: (pt: {
    name: string;
    x: number;
    y: number;
    z: number;
    code: string;
    type: PointType;
  }) => SurveyPoint | void;
  obsAbortSeq?: number;
  onObservingChange?: (active: boolean) => void;
  pendingOverlapForCrossSection?: boolean;
  hiddenPointCount?: number;
  onHidePoint?: (pointId: string) => void;
  onOpenPointVisibility?: () => void;
}

interface PendingSetupResult {
  setup: StationSetup;
  measHaRad: number;
  rawMeasHaRad: number;
  calcAzimuthRad: number;
  zeroSet: boolean;
  measVaRad: number;
  measSd: number;
  measSd1: number;
  measSd2?: number;
  dHdMm: number;
  dZMm: number;
  dAzSec: number;
  withinTol: boolean;
  elevMode: 'use_hi' | 'auto_calc';
  isManual?: boolean;
  measHd?: number;
  measVd?: number;
}

const HI_HISTORY_KEY = 's5_hi_history_v1';
const HT_HISTORY_KEY = 's5_ht_history_v1';

function loadNumericHistory(key: string, fallback: number[]): number[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      }
    }
  } catch {
    // ignore
  }
  return fallback;
}

function saveNumericHistory(key: string, list: number[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list.slice(0, 10)));
  } catch {
    // ignore
  }
}

function buildDefaultResectionPointName(existingPoints: SurveyPoint[]): string {
  const now = new Date();
  const base = `FS-${now.getHours()}${String(now.getMinutes()).padStart(2, '0')}`;
  if (!existingPoints.some((p) => p.name === base)) return base;
  let seq = 2;
  while (existingPoints.some((p) => p.name === `${base}-${seq}`)) {
    seq += 1;
  }
  return `${base}-${seq}`;
}

export const StationSetupPanel: React.FC<StationSetupPanelProps> = ({
  points,
  lines = [],
  station,
  previousStationName = null,
  telemetry,
  simPrism = {x: 0, y: 0, z: 0},
  isSimulator = false,
  zone = 2,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  mapOverlay = null,
  scaleFactor,
  prismConstMm = 0,
  curvatureRefraction = true,
  tempC,
  pressureHpa,
  onSetAtmosphere,
  ht,
  htUnset = true,
  backsightToleranceMm = 15,
  soundSettings,
  onMeasureSingle,
  onCancelMeasure,
  onApplyStation,
  onApplyHorizontalZero,
  onReturnToObserve,
  onGoToObserve,
  returnLabel = '観測画面へ戻る',
  onMoveSimPrism,
  onTurnToAngles,
  onTurnToPoint,
  gisLayers = [],
  gisMaxDisplaySpanM = 2500,
  onPromoteGisFeature,
  onRegisterPoint,
  obsAbortSeq = 0,
  onObservingChange,
  pendingOverlapForCrossSection = false,
  hiddenPointCount = 0,
  onHidePoint,
  onOpenPointVisibility,
}) => {
  const [activePage, setActivePage] = useState<'form' | 'map_picker'>('form');
  const [method, setMethod] = useState<'known_backsight' | 'resection' | 'manual'>(
    station.method
  );
  const [stationPtId, setStationPtId] = useState<string>(
    points.find((p) => p.name === station.stationName)?.id ?? points[0]?.id ?? ''
  );
  const [bsPtId, setBsPtId] = useState<string>(
    points.find((p) => p.name === station.backsightName)?.id ?? points[1]?.id ?? ''
  );
  const [hiInput, setHiInput] = useState<string>(
    station.hiUnset || !station.isOriented || station.hi <= 0 ? '1.500' : fmtHeight(station.hi)
  );
  const [hiUnset, setHiUnset] = useState<boolean>(
    station.isOriented ? Boolean(station.hiUnset) : station.hiUnset !== false
  );
  const [bsHtInput, setBsHtInput] = useState<string>(
    htUnset || ht <= 0 ? '1.500' : fmtHeight(ht)
  );
  const [bsHtUnset, setBsHtUnset] = useState<boolean>(htUnset);
  const [tempInput, setTempInput] = useState<string>(() =>
    (tempC ?? telemetry.tempC ?? 20.0).toFixed(1)
  );
  const [pressInput, setPressInput] = useState<string>(() =>
    (pressureHpa ?? telemetry.pressureHpa ?? 1013.2).toFixed(1)
  );

  useEffect(() => {
    if (typeof tempC === 'number' && Number.isFinite(tempC)) {
      setTempInput(tempC.toFixed(1));
    }
  }, [tempC]);

  useEffect(() => {
    if (typeof pressureHpa === 'number' && Number.isFinite(pressureHpa)) {
      setPressInput(pressureHpa.toFixed(1));
    }
  }, [pressureHpa]);

  const parsedTempC = parseFloat(tempInput);
  const parsedPressureHpa = parseFloat(pressInput);
  const effectiveTempC = Number.isFinite(parsedTempC)
    ? parsedTempC
    : tempC ?? telemetry.tempC ?? 20.0;
  const effectivePressureHpa = Number.isFinite(parsedPressureHpa)
    ? parsedPressureHpa
    : pressureHpa ?? telemetry.pressureHpa ?? 1013.2;
  const currentPpm = calcPPM(effectiveTempC, effectivePressureHpa);

  const commitAtmosphere = (nextT = tempInput, nextP = pressInput) => {
    if (!onSetAtmosphere) return;
    const tVal = parseFloat(nextT);
    const pVal = parseFloat(nextP);
    if (!Number.isFinite(tVal) || !Number.isFinite(pVal)) return;
    if (tVal < -40 || tVal > 70 || pVal < 500 || pVal > 1200) return;
    onSetAtmosphere(tVal, pVal);
  };
  const [hiHistory, setHiHistory] = useState<number[]>(() =>
    loadNumericHistory(HI_HISTORY_KEY, [1.5, 1.45, 1.55])
  );
  const [htHistory, setHtHistory] = useState<number[]>(() =>
    loadNumericHistory(HT_HISTORY_KEY, [1.5, 1.6, 1.8, 0.0])
  );
  const [openHistoryFor, setOpenHistoryFor] = useState<'hi' | 'ht' | 'res_hi' | 'res_ht' | null>(null);
  const [knownElevMode, setKnownElevMode] = useState<'use_hi' | 'auto_calc'>('use_hi');
  const [resectionElevMode, setResectionElevMode] = useState<'use_hi' | 'auto_calc'>('auto_calc');
  const [resectionConfirmStep, setResectionConfirmStep] = useState<0 | 1 | 2>(0);
  const [resectionPointName, setResectionPointName] = useState<string>(() =>
    buildDefaultResectionPointName(points)
  );
  const [resectionRegisterCoord, setResectionRegisterCoord] = useState<boolean>(true);
  const [bsNotice, setBsNotice] = useState<string | null>(null);
  const [setupCompletion, setSetupCompletion] = useState<{
    title: string;
    detail: string;
  } | null>(null);
  const completionBannerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (setupCompletion) {
      completionBannerRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    }
  }, [setupCompletion]);
  const [mapPickTarget, setMapPickTarget] = useState<'station' | 'backsight'>('station');
  const [coordPickerTarget, setCoordPickerTarget] = useState<'station' | 'backsight' | 'resection' | null>(null);
  const [pendingResult, setPendingResult] = useState<PendingSetupResult | null>(null);
  const [backsightShotPhase, setBacksightShotPhase] = useState<null | 1 | 2>(null);
  const [isObservingLocal, setIsObservingLocal] = useState(false);
  const bsCancelRef = useRef(false);
  const onObservingChangeRef = useRef(onObservingChange);
  onObservingChangeRef.current = onObservingChange;
  useEffect(() => {
    if (!obsAbortSeq) return;
    bsCancelRef.current = true;
    setBacksightShotPhase(null);
    setIsObservingLocal(false);
  }, [obsAbortSeq]);
  useEffect(() => {
    onObservingChangeRef.current?.(isObservingLocal || backsightShotPhase !== null);
    return () => {
      onObservingChangeRef.current?.(false);
    };
  }, [isObservingLocal, backsightShotPhase]);
  const [zeroSetBacksight, setZeroSetBacksight] = useState<boolean>(true);
  const [twoShotBacksight, setTwoShotBacksight] = useState<boolean>(true);
  const [lastKnownSetup, setLastKnownSetup] = useState<StationSetup | null>(
    station.isOriented ? station : null
  );

  const recordHiHtHistory = (hiVal?: number, htVal?: number) => {
    if (typeof hiVal === 'number' && Number.isFinite(hiVal) && hiVal >= 0) {
      const rounded = Number(hiVal.toFixed(3));
      setHiHistory((prev) => {
        const next = [rounded, ...prev.filter((v) => Math.abs(v - rounded) > 1e-4)].slice(0, 10);
        saveNumericHistory(HI_HISTORY_KEY, next);
        return next;
      });
    }
    if (typeof htVal === 'number' && Number.isFinite(htVal) && htVal >= 0) {
      const rounded = Number(htVal.toFixed(3));
      setHtHistory((prev) => {
        const next = [rounded, ...prev.filter((v) => Math.abs(v - rounded) > 1e-4)].slice(0, 10);
        saveNumericHistory(HT_HISTORY_KEY, next);
        return next;
      });
    }
  };

  const deleteHistoryItem = (kind: 'hi' | 'ht', val: number) => {
    if (kind === 'hi') {
      setHiHistory((prev) => {
        const next = prev.filter((v) => Math.abs(v - val) > 1e-4);
        saveNumericHistory(HI_HISTORY_KEY, next);
        return next;
      });
    } else {
      setHtHistory((prev) => {
        const next = prev.filter((v) => Math.abs(v - val) > 1e-4);
        saveNumericHistory(HT_HISTORY_KEY, next);
        return next;
      });
    }
  };

  const prevStationNameRef = useRef(station.stationName);
  const prevBacksightNameRef = useRef(station.backsightName);

  useEffect(() => {
    if (station.isOriented) {
      setLastKnownSetup(station);
    }
  }, [station]);

  useEffect(() => {
    if (station.stationName !== prevStationNameRef.current) {
      prevStationNameRef.current = station.stationName;
      const st = points.find((p) => p.name === station.stationName);
      if (st) setStationPtId(st.id);
    }
    if (station.backsightName !== prevBacksightNameRef.current) {
      prevBacksightNameRef.current = station.backsightName;
      const bs = points.find((p) => p.name === station.backsightName);
      if (bs) setBsPtId(bs.id);
    }
  }, [station.stationName, station.backsightName, points]);

  const [manualName, setManualName] = useState<string>(station.stationName || 'ST-1');
  const [manualX, setManualX] = useState<string>(fmtCoord(station.stationX));
  const [manualY, setManualY] = useState<string>(fmtCoord(station.stationY));
  const [manualZ, setManualZ] = useState<string>(fmtHeight(station.stationZ));
  const [manualAzDeg, setManualAzDeg] = useState<string>('0');

  const [resectionTargetId, setResectionTargetId] = useState<string>(points[0]?.id ?? '');
  const [resectionHt, setResectionHt] = useState<string>(
    htUnset || ht <= 0 ? '1.500' : fmtHeight(ht)
  );
  const [resectionHtUnset, setResectionHtUnset] = useState<boolean>(htUnset);
  const [resectionObs, setResectionObs] = useState<ResectionInput[]>(
    station.resectionObs ?? []
  );

  useEffect(() => {
    if (points.length === 0) {
      setStationPtId('');
      setBsPtId('');
      setResectionTargetId('');
      return;
    }
    if (!points.some((p) => p.id === stationPtId)) {
      const defSt = points.find((p) => p.name === station.stationName) ?? points[0];
      setStationPtId(defSt.id);
    }
    if (!points.some((p) => p.id === bsPtId) || bsPtId === stationPtId) {
      const alt =
        points.find((p) => p.name === station.backsightName && p.id !== stationPtId) ??
        points.find((p) => p.id !== stationPtId) ??
        points[0];
      setBsPtId(alt.id);
    }
    if (!points.some((p) => p.id === resectionTargetId)) {
      setResectionTargetId(points[0].id);
    }
  }, [points, station.stationName, station.backsightName, stationPtId, bsPtId, resectionTargetId]);

  const stPt = points.find((p) => p.id === stationPtId) ?? null;
  const bsPt = points.find((p) => p.id === bsPtId) ?? null;
  const prevStationNameCandidate = useMemo(() => {
    if (
      stPt &&
      station.stationName &&
      station.stationName !== stPt.name &&
      (station.isOriented || Boolean(previousStationName))
    ) {
      return station.stationName;
    }
    if (previousStationName && previousStationName !== stPt?.name) {
      return previousStationName;
    }
    return null;
  }, [stPt, station.stationName, station.isOriented, previousStationName]);

  const prevStationPt = useMemo(
    () =>
      prevStationNameCandidate
        ? points.find((p) => p.name === prevStationNameCandidate) ?? null
        : null,
    [prevStationNameCandidate, points]
  );

  const prevStationMapBadges = useMemo(() => {
    if (method !== 'known_backsight' || !prevStationPt || prevStationPt.id === stationPtId) {
      return undefined;
    }
    return {
      [prevStationPt.id]: {
        label: '前回器械点',
        color: '#7C3AED',
      },
    };
  }, [method, prevStationPt, stationPtId]);

  const openMapPicker = (target: 'station' | 'backsight') => {
    setMapPickTarget(target);
    setActivePage('map_picker');
  };

  const handleSelectPointFromMap = (pt: SurveyPoint) => {
    if (method === 'known_backsight') {
      if (mapPickTarget === 'station') {
        setStationPtId(pt.id);
        if (bsPtId === pt.id) {
          const alt = points.find((p) => p.id !== pt.id);
          if (alt) setBsPtId(alt.id);
        }
        setMapPickTarget('backsight');
        setBsNotice(`図面から器械点「${pt.name}」を選択しました（続けて後視点を選択できます）`);
      } else {
        if (pt.id === stationPtId) {
          setBsNotice('器械点と同じ点は後視点に選択できません');
          return;
        }
        setBsPtId(pt.id);
        setBsNotice(`図面から後視点「${pt.name}」を選択しました`);
      }
    } else if (method === 'resection') {
      setResectionTargetId(pt.id);
      setBsNotice(`図面から後方交会 既知点「${pt.name}」を選択しました`);
    } else if (method === 'manual') {
      setManualName(pt.name);
      setManualX(fmtCoord(pt.x));
      setManualY(fmtCoord(pt.y));
      setManualZ(fmtHeight(pt.z));
      setBsNotice(`図面から点「${pt.name}」の座標を読み込みました`);
    }
  };

  const bsCalc = useMemo(() => {
    if (!stPt || !bsPt || stPt.id === bsPt.id) return null;
    return calcAzimuthAndDist(stPt.x, stPt.y, stPt.z, bsPt.x, bsPt.y, bsPt.z);
  }, [stPt, bsPt]);

  const resectionSolution = useMemo(() => {
    const rawHi = parseFloat(hiInput);
    const effHi =
      resectionElevMode === 'auto_calc' || hiUnset
        ? 0
        : Number.isFinite(rawHi)
        ? rawHi
        : 1.5;
    return solveResection(
      resectionObs,
      effHi,
      scaleFactor,
      prismConstMm,
      curvatureRefraction
    );
  }, [resectionObs, hiInput, hiUnset, resectionElevMode, scaleFactor, prismConstMm, curvatureRefraction]);

  const handleAimSimAtBacksight = () => {
    if (!stPt || !bsPt || !bsCalc) return;
    if (onMoveSimPrism) {
      onMoveSimPrism(bsPt.x, bsPt.y, bsPt.z);
    }
    if (onTurnToAngles) {
      const hi = hiUnset ? 0 : Number.isFinite(parseFloat(hiInput)) ? parseFloat(hiInput) : 1.5;
      const bsHt = bsHtUnset ? 0 : parseFloat(bsHtInput) || 0;
      const rawVd = bsPt.z + bsHt - (stPt.z + hi);
      const groundHd = bsCalc.hd / (scaleFactor > 0 ? scaleFactor : 1);
      const va = normalizeRad(Math.atan2(groundHd, rawVd));
      const ha = normalizeRad(bsCalc.azimuthRad - station.backsightZeroOffsetRad);
      onTurnToAngles(ha, va);
    }
    setBsNotice(`DEMO: 後視点「${bsPt.name}」へプリズム配置・自動視準しました`);
  };

  const handleObserveBacksight = async () => {
    if (!stPt || !bsPt || !bsCalc) return;
    commitAtmosphere();
    bsCancelRef.current = false;
    setIsObservingLocal(true);
    setBacksightShotPhase(twoShotBacksight ? 1 : null);
    setBsNotice(
      twoShotBacksight
        ? `後視「${bsPt.name}」測距 1/2回目 測定中...`
        : `後視「${bsPt.name}」測距中...`
    );

    let meas1: S5Telemetry;
    let meas2: S5Telemetry | null = null;
    try {
      meas1 = await onMeasureSingle();
      const err1 =
        meas1.lastMeasureError ||
        (!Number.isFinite(meas1.sd) || meas1.sd <= 0.001
          ? '有効な測距値(SD)を取得できませんでした'
          : '');
      if (bsCancelRef.current || err1) {
        setBacksightShotPhase(null);
        if (!bsCancelRef.current && !err1.includes('中止')) {
          playErrorBeep(soundSettings);
        }
        setBsNotice(
          bsCancelRef.current || err1.includes('中止')
            ? '後視観測を中止しました'
            : twoShotBacksight
            ? `測距エラー (1回目): ${err1}`
            : `測距エラー: ${err1}`
        );
        return;
      }

      if (twoShotBacksight) {
        playSuccessBeep(soundSettings);
        setBacksightShotPhase(2);
        setBsNotice(`距離1: ${fmtDist(meas1.sd)}m 完了 · 測距 2/2回目 測定中...`);

        const res2 = await onMeasureSingle();
        setBacksightShotPhase(null);
        const err2 =
          res2.lastMeasureError ||
          (!Number.isFinite(res2.sd) || res2.sd <= 0.001
            ? '有効な測距値(SD)を取得できませんでした'
            : '');
        if (bsCancelRef.current || err2) {
          if (!bsCancelRef.current && !err2.includes('中止')) {
            playErrorBeep(soundSettings);
          }
          setBsNotice(
            bsCancelRef.current || err2.includes('中止')
              ? '後視観測を中止しました'
              : `測距エラー (2回目): ${err2}`
          );
          return;
        }
        meas2 = res2;
      } else {
        setBacksightShotPhase(null);
      }
    } finally {
      setIsObservingLocal(false);
    }

    const rawHi = parseFloat(hiInput);
    const inputHi = hiUnset ? 0 : Number.isFinite(rawHi) ? rawHi : 1.5;
    const bsHt = bsHtUnset ? 0 : parseFloat(bsHtInput) || 0;

    const ha1 = meas1.face === 1 ? meas1.haRad : normalizeRad(meas1.haRad - Math.PI);
    const va1 = meas1.face === 1 ? meas1.vaRad : normalizeRad(Math.PI * 2 - meas1.vaRad);
    const ha2 = meas2
      ? meas2.face === 1
        ? meas2.haRad
        : normalizeRad(meas2.haRad - Math.PI)
      : ha1;
    const va2 = meas2
      ? meas2.face === 1
        ? meas2.vaRad
        : normalizeRad(Math.PI * 2 - meas2.vaRad)
      : va1;

    const f1Ha = meas2 ? normalizeRad(ha1 + signedAngleDiffRad(ha2, ha1) / 2) : ha1;
    const f1Va = meas2 ? normalizeRad(va1 + signedAngleDiffRad(va2, va1) / 2) : va1;
    const avgSd = meas2 ? (meas1.sd + meas2.sd) / 2 : meas1.sd;
    const avgPpm = meas2 ? (meas1.ppm + meas2.ppm) / 2 : meas1.ppm;

    const zeroOffsetRad = zeroSetBacksight
      ? bsCalc.azimuthRad
      : normalizeRad(bsCalc.azimuthRad - f1Ha);
    const displayHaRad = zeroSetBacksight ? 0 : f1Ha;
    const polarObs = calcPointFromPolar({
      stationX: stPt.x,
      stationY: stPt.y,
      stationZ: stPt.z,
      hi: 0,
      ht: 0,
      haRad: f1Ha,
      vaRad: f1Va,
      sd: avgSd,
      zeroOffsetRad: bsCalc.azimuthRad - f1Ha,
      scaleFactor,
      prismConstMm,
      ppm: avgPpm,
      face: 1,
      curvatureRefraction,
    });
    const measHd = polarObs.hd;
    const measVd = polarObs.vd;

    const calc = getActiveCalc();
    const rawAutoHi = bsPt.z + bsHt - measVd - stPt.z;
    const effHi =
      knownElevMode === 'auto_calc'
        ? calc.coordMode === 'round'
          ? applyRule(rawAutoHi, calc.height, calc)
          : Number(rawAutoHi.toFixed(4))
        : inputHi;
    const calcBsZ = stPt.z + effHi + measVd - bsHt;

    const dHd = measHd - bsCalc.hd;
    const dZ = calcBsZ - bsPt.z;
    const dAzSec = Math.round(
      radToArcSec(
        signedAngleDiffRad(bsCalc.azimuthRad, normalizeRad(displayHaRad + zeroOffsetRad))
      )
    );

    const newSetup: StationSetup = {
      isOriented: true,
      method: 'known_backsight',
      stationName: stPt.name,
      stationX: stPt.x,
      stationY: stPt.y,
      stationZ: stPt.z,
      hi: effHi,
      hiUnset: knownElevMode === 'use_hi' && hiUnset ? true : undefined,
      backsightName: bsPt.name,
      backsightX: bsPt.x,
      backsightY: bsPt.y,
      backsightZ: bsPt.z,
      backsightAzimuthRad: bsCalc.azimuthRad,
      backsightZeroOffsetRad: zeroOffsetRad,
      residuals: {
        dX: dHd * Math.cos(bsCalc.azimuthRad),
        dY: dHd * Math.sin(bsCalc.azimuthRad),
        dZ,
        dHzSec: dAzSec,
      },
      backsightObs: {
        haRad: displayHaRad,
        vaRad: f1Va,
        sd: avgSd,
        sd1: meas1.sd,
        sd2: meas2 ? meas2.sd : undefined,
        haRad1: zeroSetBacksight ? 0 : ha1,
        vaRad1: va1,
        haRad2: meas2
          ? zeroSetBacksight
            ? normalizeRad(signedAngleDiffRad(ha2, ha1))
            : ha2
          : undefined,
        vaRad2: meas2 ? va2 : undefined,
        ht: bsHt,
        htUnset: bsHtUnset ? true : undefined,
      },
    };

    const dHdMm = Math.round(dHd * 1000 * 10) / 10;
    const dZMm = Math.round(dZ * 1000 * 10) / 10;
    const withinTol = Math.abs(dHdMm) <= backsightToleranceMm;
    setBsNotice(null);
    setPendingResult({
      setup: newSetup,
      measHaRad: displayHaRad,
      rawMeasHaRad: f1Ha,
      calcAzimuthRad: bsCalc.azimuthRad,
      zeroSet: zeroSetBacksight,
      measVaRad: f1Va,
      measSd: avgSd,
      measSd1: meas1.sd,
      measSd2: meas2 ? meas2.sd : undefined,
      dHdMm,
      dZMm,
      dAzSec,
      withinTol,
      elevMode: knownElevMode,
    });
    if (!withinTol) {
      triggerSetupToleranceErrorFeedback(
        soundSettings,
        `後視点 ${bsPt.name}、許容差を超過しています`
      );
    } else {
      triggerSetupRangeFeedback(soundSettings, `後視点 ${bsPt.name} の測距が完了しました`);
    }
  };

  const handleConfirmPendingResult = () => {
    if (!pendingResult) return;
    recordHiHtHistory(
      pendingResult.elevMode === 'use_hi' && !pendingResult.setup.hiUnset
        ? pendingResult.setup.hi
        : undefined,
      bsHtUnset ? undefined : parseFloat(bsHtInput) || 0
    );
    if (pendingResult.elevMode === 'auto_calc') {
      setHiUnset(false);
      setHiInput(fmtHeight(pendingResult.setup.hi));
    }
    if (pendingResult.zeroSet) {
      onApplyHorizontalZero?.(pendingResult.rawMeasHaRad);
    }
    onApplyStation(pendingResult.setup);
    setBsNotice(null);
    setSetupCompletion({
      title: pendingResult.isManual
        ? `器械設置完了（${pendingResult.setup.stationName}・${pendingResult.setup.backsightName}）`
        : `器械設置完了（${pendingResult.setup.stationName}→${pendingResult.setup.backsightName}・${
            pendingResult.zeroSet ? '後視0セット' : '水平角維持'
          }）`,
      detail: pendingResult.isManual
        ? `HD ${fmtDist(pendingResult.measHd ?? 0)}m · X ${fmtCoord(pendingResult.setup.stationX)} · Y ${fmtCoord(pendingResult.setup.stationY)}`
        : `水平較差 ${pendingResult.dHdMm.toFixed(1)}mm`,
    });
    setPendingResult(null);
  };

  const handleClearStationSetup = () => {
    onApplyStation({
      ...station,
      isOriented: false,
      residuals: undefined,
    });
    setSetupCompletion(null);
    setBsNotice('器械設置を解除しました');
  };

  const handleRestorePreviousSetup = () => {
    if (!lastKnownSetup) return;
    onApplyStation({...lastKnownSetup, isOriented: true});
    setSetupCompletion({
      title: `器械設置完了（${lastKnownSetup.stationName}${
        lastKnownSetup.backsightName ? `→${lastKnownSetup.backsightName}` : ''
      }・前回設置を復元）`,
      detail: `X ${fmtCoord(lastKnownSetup.stationX)} · Y ${fmtCoord(lastKnownSetup.stationY)}`,
    });
    setBsNotice(null);
  };

  const handleApplyManualStation = () => {
    const x = parseFloat(manualX);
    const y = parseFloat(manualY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      setBsNotice('器械点の X・Y 座標を数値で入力してください');
      return;
    }
    const parsedZ = parseFloat(manualZ);
    const z = Number.isFinite(parsedZ) ? parsedZ : 0;
    const parsedAz = parseFloat(manualAzDeg);
    const azDeg = Number.isFinite(parsedAz) ? parsedAz : 0;
    const hi = hiUnset ? 0 : Number.isFinite(parseFloat(hiInput)) ? parseFloat(hiInput) : 1.5;
    if (!hiUnset) recordHiHtHistory(hi);
    const f1Ha =
      telemetry.face === 1 ? telemetry.haRad : normalizeRad(telemetry.haRad - Math.PI);
    const azRad = degToRad(azDeg);
    const zeroOffsetRad = zeroSetBacksight ? azRad : normalizeRad(azRad - f1Ha);
    if (zeroSetBacksight) {
      onApplyHorizontalZero?.(f1Ha);
    }

    const stLabel = manualName.trim() || 'ST-1';
    onApplyStation({
      isOriented: true,
      method: 'known_backsight',
      stationName: stLabel,
      stationX: x,
      stationY: y,
      stationZ: z,
      hi,
      hiUnset: hiUnset ? true : undefined,
      backsightName: `任意角(${azDeg}°${zeroSetBacksight ? ' · 0セット' : ''})`,
      backsightAzimuthRad: azRad,
      backsightZeroOffsetRad: zeroOffsetRad,
    });
    setBsNotice(null);
    setSetupCompletion({
      title: `器械設置完了（${stLabel}・任意角 ${azDeg}°${zeroSetBacksight ? '・0セット' : ''}）`,
      detail: `X ${fmtCoord(x)} · Y ${fmtCoord(y)}`,
    });
  };

  const handleObserveManualStation = async () => {
    const x = parseFloat(manualX);
    const y = parseFloat(manualY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      setBsNotice('器械点の X・Y 座標を数値で入力してください');
      return;
    }
    const parsedZ = parseFloat(manualZ);
    const z = Number.isFinite(parsedZ) ? parsedZ : 0;
    const parsedAz = parseFloat(manualAzDeg);
    const azDeg = Number.isFinite(parsedAz) ? parsedAz : 0;
    const rawHi = parseFloat(hiInput);
    const inputHi = hiUnset ? 0 : Number.isFinite(rawHi) ? rawHi : 1.5;
    const bsHt = bsHtUnset ? 0 : parseFloat(bsHtInput) || 0;
    const stLabel = manualName.trim() || 'ST-1';
    commitAtmosphere();

    bsCancelRef.current = false;
    setIsObservingLocal(true);
    setBacksightShotPhase(twoShotBacksight ? 1 : null);
    setBsNotice(
      twoShotBacksight
        ? `任意座標後視 (${azDeg}°) 測距 1/2回目 測定中...`
        : `任意座標後視 (${azDeg}°) 測距中...`
    );

    let meas1: S5Telemetry;
    let meas2: S5Telemetry | null = null;
    try {
      meas1 = await onMeasureSingle();
      const err1 =
        meas1.lastMeasureError ||
        (!Number.isFinite(meas1.sd) || meas1.sd <= 0.001
          ? '有効な測距値(SD)を取得できませんでした'
          : '');
      if (bsCancelRef.current || err1) {
        setBacksightShotPhase(null);
        if (!bsCancelRef.current && !err1.includes('中止')) {
          playErrorBeep(soundSettings);
        }
        setBsNotice(
          bsCancelRef.current || err1.includes('中止')
            ? '後視観測を中止しました'
            : twoShotBacksight
            ? `測距エラー (1回目): ${err1}`
            : `測距エラー: ${err1}`
        );
        return;
      }

      if (twoShotBacksight) {
        playSuccessBeep(soundSettings);
        setBacksightShotPhase(2);
        setBsNotice(`距離1: ${fmtDist(meas1.sd)}m 完了 · 測距 2/2回目 測定中...`);

        const res2 = await onMeasureSingle();
        setBacksightShotPhase(null);
        const err2 =
          res2.lastMeasureError ||
          (!Number.isFinite(res2.sd) || res2.sd <= 0.001
            ? '有効な測距値(SD)を取得できませんでした'
            : '');
        if (bsCancelRef.current || err2) {
          if (!bsCancelRef.current && !err2.includes('中止')) {
            playErrorBeep(soundSettings);
          }
          setBsNotice(
            bsCancelRef.current || err2.includes('中止')
              ? '後視観測を中止しました'
              : `測距エラー (2回目): ${err2}`
          );
          return;
        }
        meas2 = res2;
      } else {
        setBacksightShotPhase(null);
      }
    } finally {
      setIsObservingLocal(false);
    }

    const ha1 = meas1.face === 1 ? meas1.haRad : normalizeRad(meas1.haRad - Math.PI);
    const va1 = meas1.face === 1 ? meas1.vaRad : normalizeRad(Math.PI * 2 - meas1.vaRad);
    const ha2 = meas2
      ? meas2.face === 1
        ? meas2.haRad
        : normalizeRad(meas2.haRad - Math.PI)
      : ha1;
    const va2 = meas2
      ? meas2.face === 1
        ? meas2.vaRad
        : normalizeRad(Math.PI * 2 - meas2.vaRad)
      : va1;

    const f1Ha = meas2 ? normalizeRad(ha1 + signedAngleDiffRad(ha2, ha1) / 2) : ha1;
    const f1Va = meas2 ? normalizeRad(va1 + signedAngleDiffRad(va2, va1) / 2) : va1;
    const avgSd = meas2 ? (meas1.sd + meas2.sd) / 2 : meas1.sd;
    const avgPpm = meas2 ? (meas1.ppm + meas2.ppm) / 2 : meas1.ppm;

    const azRad = normalizeRad(degToRad(azDeg));
    const zeroOffsetRad = zeroSetBacksight ? azRad : normalizeRad(azRad - f1Ha);
    const displayHaRad = zeroSetBacksight ? 0 : f1Ha;
    const polarObs = calcPointFromPolar({
      stationX: x,
      stationY: y,
      stationZ: z,
      hi: 0,
      ht: 0,
      haRad: f1Ha,
      vaRad: f1Va,
      sd: avgSd,
      zeroOffsetRad: azRad - f1Ha,
      scaleFactor,
      prismConstMm,
      ppm: avgPpm,
      face: 1,
      curvatureRefraction,
    });

    const calc = getActiveCalc();
    const rawBsZ = z + inputHi + polarObs.vd - bsHt;
    const bsX = calc.coordMode === 'round' ? applyRule(polarObs.x, calc.coord, calc) : polarObs.x;
    const bsY = calc.coordMode === 'round' ? applyRule(polarObs.y, calc.coord, calc) : polarObs.y;
    const bsZ = calc.coordMode === 'round' ? applyRule(rawBsZ, calc.height, calc) : rawBsZ;

    const newSetup: StationSetup = {
      isOriented: true,
      method: 'known_backsight',
      stationName: stLabel,
      stationX: x,
      stationY: y,
      stationZ: z,
      hi: inputHi,
      hiUnset: hiUnset ? true : undefined,
      backsightName: `任意角(${azDeg}°${zeroSetBacksight ? ' · 0セット' : ''})`,
      backsightX: bsX,
      backsightY: bsY,
      backsightZ: bsZ,
      backsightAzimuthRad: azRad,
      backsightZeroOffsetRad: zeroOffsetRad,
      backsightObs: {
        haRad: displayHaRad,
        vaRad: f1Va,
        sd: avgSd,
        sd1: meas1.sd,
        sd2: meas2 ? meas2.sd : undefined,
        haRad1: zeroSetBacksight ? 0 : ha1,
        vaRad1: va1,
        haRad2: meas2
          ? zeroSetBacksight
            ? normalizeRad(signedAngleDiffRad(ha2, ha1))
            : ha2
          : undefined,
        vaRad2: meas2 ? va2 : undefined,
        ht: bsHt,
        htUnset: bsHtUnset ? true : undefined,
      },
    };

    setBsNotice(null);
    setPendingResult({
      setup: newSetup,
      measHaRad: displayHaRad,
      rawMeasHaRad: f1Ha,
      calcAzimuthRad: azRad,
      zeroSet: zeroSetBacksight,
      measVaRad: f1Va,
      measSd: avgSd,
      measSd1: meas1.sd,
      measSd2: meas2 ? meas2.sd : undefined,
      dHdMm: 0,
      dZMm: 0,
      dAzSec: 0,
      withinTol: true,
      elevMode: 'use_hi',
      isManual: true,
      measHd: polarObs.hd,
      measVd: polarObs.vd,
    });
    triggerSetupRangeFeedback(soundSettings, '後視方向の測距が完了しました');
  };

  const handleAddResectionPoint = async () => {
    const pt = points.find((p) => p.id === resectionTargetId);
    if (!pt) return;
    commitAtmosphere();
    bsCancelRef.current = false;
    setIsObservingLocal(true);
    let meas: S5Telemetry;
    try {
      meas = await onMeasureSingle();
    } finally {
      setIsObservingLocal(false);
    }
    const resErr =
      meas.lastMeasureError ||
      (!Number.isFinite(meas.sd) || meas.sd <= 0.001
        ? '有効な測距値(SD)を取得できませんでした'
        : '');
    if (bsCancelRef.current || resErr) {
      if (!bsCancelRef.current && !resErr.includes('中止')) {
        playErrorBeep(soundSettings);
      }
      setBsNotice(
        bsCancelRef.current || resErr.includes('中止')
          ? resErr || '観測を中止しました'
          : `測距エラー: ${resErr}`
      );
      return;
    }
    const f1Ha = meas.face === 1 ? meas.haRad : normalizeRad(meas.haRad - Math.PI);
    const f1Va = meas.face === 1 ? meas.vaRad : normalizeRad(Math.PI * 2 - meas.vaRad);
    const htVal = resectionHtUnset ? 0 : parseFloat(resectionHt) || 0;
    if (!resectionHtUnset) recordHiHtHistory(undefined, htVal);

    const newObs: ResectionInput = {
      id: `res_${Date.now()}`,
      pointId: pt.id,
      pointName: pt.name,
      x: pt.x,
      y: pt.y,
      z: pt.z,
      haRad: f1Ha,
      vaRad: f1Va,
      sd: meas.sd,
      ht: htVal,
      htUnset: resectionHtUnset ? true : undefined,
      prismConstMm,
      ppm: meas.ppm,
    };
    const nextObs = [...resectionObs.filter((o) => o.pointId !== pt.id), newObs];
    setResectionObs(nextObs);
    const rawHi = parseFloat(hiInput);
    const effHi =
      resectionElevMode === 'auto_calc' || hiUnset
        ? 0
        : Number.isFinite(rawHi)
        ? rawHi
        : 1.5;
    const nextSol =
      nextObs.length >= 2
        ? solveResection(
            nextObs,
            effHi,
            scaleFactor,
            prismConstMm,
            curvatureRefraction
          )
        : null;
    if (nextSol && nextSol.rmsXY * 1000 > backsightToleranceMm) {
      triggerSetupToleranceErrorFeedback(
        soundSettings,
        `${pt.name} の測距が完了しました。許容差を超過しています`
      );
    } else {
      triggerSetupRangeFeedback(
        soundSettings,
        nextObs.length >= 2
          ? `${pt.name} の測距が完了しました。計算できます`
          : `${pt.name} の測距が完了しました`
      );
    }
  };

  const handleApplyResection = () => {
    if (!resectionSolution) return;
    const rawHi = parseFloat(hiInput);
    const effHi =
      resectionElevMode === 'auto_calc' || hiUnset
        ? 0
        : Number.isFinite(rawHi)
        ? rawHi
        : 1.5;
    const effectiveSol =
      solveResection(
        resectionObs,
        effHi,
        scaleFactor,
        prismConstMm,
        curvatureRefraction
      ) ?? resectionSolution;
    if (resectionElevMode === 'use_hi' && !hiUnset) {
      recordHiHtHistory(effHi);
    }
    const firstObs = resectionObs[0];
    const calc = getActiveCalc();
    const regX = applyRule(effectiveSol.stationX, calc.coord, calc);
    const regY = applyRule(effectiveSol.stationY, calc.coord, calc);
    const regZ = applyRule(effectiveSol.stationZ, calc.height, calc);
    const fsName = resectionPointName.trim() || buildDefaultResectionPointName(points);
    const bsAzRad = firstObs
      ? calcAzimuthAndDist(regX, regY, regZ, firstObs.x, firstObs.y, firstObs.z).azimuthRad
      : 0;
    const resCount = effectiveSol.pointResiduals.length;
    const rmsX =
      resCount > 0
        ? Math.sqrt(effectiveSol.pointResiduals.reduce((s, r) => s + r.dX * r.dX, 0) / resCount)
        : effectiveSol.rmsXY;
    const rmsY =
      resCount > 0
        ? Math.sqrt(effectiveSol.pointResiduals.reduce((s, r) => s + r.dY * r.dY, 0) / resCount)
        : effectiveSol.rmsXY;
    onApplyStation({
      isOriented: true,
      method: 'resection',
      stationName: fsName,
      stationX: regX,
      stationY: regY,
      stationZ: regZ,
      hi: effHi,
      hiUnset: resectionElevMode === 'auto_calc' || hiUnset ? true : undefined,
      backsightName: firstObs?.pointName,
      backsightX: firstObs?.x,
      backsightY: firstObs?.y,
      backsightZ: firstObs?.z,
      backsightAzimuthRad: bsAzRad,
      backsightZeroOffsetRad: effectiveSol.zeroOffsetRad,
      residuals: {
        dX: rmsX,
        dY: rmsY,
        dZ: effectiveSol.rmsZ,
        dHzSec: 0,
      },
      resectionObs,
    });
    let registeredCoord = false;
    if (resectionRegisterCoord && onRegisterPoint) {
      onRegisterPoint({
        name: fsName,
        x: regX,
        y: regY,
        z: regZ,
        code: '後方交会',
        type: 'control',
      });
      registeredCoord = true;
    }
    setResectionConfirmStep(0);
    setBsNotice(null);
    setSetupCompletion({
      title: `器械設置完了（後方交会 ${fsName} · ${resectionObs.length}点${registeredCoord ? ' · 座標登録済' : ''}）`,
      detail: `平面RMS ${(effectiveSol.rmsXY * 1000).toFixed(1)}mm · X ${fmtCoord(regX)} · Y ${fmtCoord(regY)}`,
    });
  };

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Page Switcher: 設置入力 ⇔ 図面で選択 */}
      <div className="bg-white border-b border-slate-200 px-1.5 sm:px-2 py-0.5 sm:py-1 grid grid-cols-2 gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setActivePage('form')}
          className={`min-h-[28px] sm:min-h-[30px] rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
            activePage === 'form'
              ? 'bg-[#FACC15] border border-[#CA8A04] text-slate-950'
              : 'bg-slate-100 border border-slate-300 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <ListChecks className="w-3.5 h-3.5" />
          <span>器械設置設定</span>
        </button>
        <button
          type="button"
          onClick={() => setActivePage('map_picker')}
          className={`min-h-[28px] sm:min-h-[30px] rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
            activePage === 'map_picker'
              ? 'bg-[#FACC15] border border-[#CA8A04] text-slate-950'
              : 'bg-slate-100 border border-slate-300 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <MapIcon className="w-3.5 h-3.5" />
          <span>図面から選択</span>
        </button>
      </div>

      {activePage === 'map_picker' ? (
        <div className="flex-1 min-h-0 flex flex-col bg-white text-slate-900">
          <div className="bg-slate-50 border-b border-slate-200 px-2 py-1 flex items-center justify-between gap-1.5 shrink-0">
            {method === 'known_backsight' ? (
              <div className="flex items-center gap-1 min-w-0">
                <button
                  type="button"
                  onClick={() => setMapPickTarget('station')}
                  className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-extrabold whitespace-nowrap truncate ${
                    mapPickTarget === 'station'
                      ? 'bg-[#FACC15] border border-[#CA8A04] text-slate-950'
                      : 'bg-white border border-slate-300 text-slate-700'
                  }`}
                >
                  ① 器械 ({stPt?.name ?? '未'})
                </button>
                <button
                  type="button"
                  onClick={() => setMapPickTarget('backsight')}
                  className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-extrabold whitespace-nowrap truncate ${
                    mapPickTarget === 'backsight'
                      ? 'bg-emerald-600 border border-emerald-700 text-white'
                      : 'bg-white border border-slate-300 text-slate-700'
                  }`}
                >
                  ② 後視 ({bsPt?.name ?? '未'})
                </button>
              </div>
            ) : (
              <div className="text-[11px] font-bold text-[#92400E] truncate">
                {method === 'resection'
                  ? `後方交会 選択: ${points.find((p) => p.id === resectionTargetId)?.name ?? '未選択'}`
                  : `読込先座標: ${manualName}`}
              </div>
            )}

            <button
              type="button"
              onClick={() => setActivePage('form')}
              className="min-h-[32px] px-2.5 rounded-lg bg-white border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>戻る</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 p-0">
            <SurveyPlanMap
              points={points}
              lines={lines}
              station={station}
              telemetry={telemetry}
              simPrism={simPrism}
              stakeoutTargetId={null}
              isSimulator={isSimulator}
              zone={zone}
              backgroundMap={backgroundMap}
              onChangeBackgroundMap={onChangeBackgroundMap}
              mapOverlay={mapOverlay}
              gisLayers={gisLayers}
              gisMaxDisplaySpanM={gisMaxDisplaySpanM}
              onPromoteGisFeature={
                onPromoteGisFeature
                  ? (ptData, action) => {
                      const saved = onPromoteGisFeature(ptData, 'register');
                      if (action === 'station') {
                        setStationPtId(saved.id);
                        setBsNotice(`GIS点「${saved.name}」を既知点登録し器械点に選択しました`);
                      } else if (action === 'backsight') {
                        setBsPtId(saved.id);
                        setBsNotice(`GIS点「${saved.name}」を既知点登録し後視点に選択しました`);
                      } else {
                        handleSelectPointFromMap(saved);
                      }
                    }
                  : undefined
              }
              compactToolbar={true}
              hidePointPopup={true}
              highlightStationId={method === 'resection' ? resectionTargetId : stationPtId}
              highlightBacksightId={method === 'known_backsight' ? bsPtId : null}
              highlightResectionIds={
                method === 'resection' ? resectionObs.map((o) => o.pointId) : undefined
              }
              pickedPointBadges={prevStationMapBadges}
              onSelectPoint={handleSelectPointFromMap}
              onTurnToPoint={onTurnToPoint}
              onMoveSimPrism={() => {}}
              onAddLine={() => {}}
              className="h-full border-x-0 rounded-none"
            />
          </div>

          <div className="px-2 py-1.5 bg-white border-t border-slate-200 space-y-1.5 shrink-0">
            {bsNotice && (
              <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-xs font-bold text-emerald-800 whitespace-normal break-words flex items-center justify-between gap-2 shadow-2xs">
                <span>{bsNotice}</span>
                <button
                  type="button"
                  onClick={() => setBsNotice(null)}
                  aria-label="閉じる"
                  className="p-0.5 text-emerald-700 hover:text-emerald-950 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => setActivePage('form')}
              className="w-full min-h-[42px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {method === 'known_backsight'
                  ? `選択確定 (器械:${stPt?.name ?? '-'} / 後視:${bsPt?.name ?? '-'})`
                  : '入力画面へ戻る'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-1.5 sm:p-2 space-y-1 sm:space-y-1.5">
            {telemetry.prismLocked &&
              telemetry.edmMode !== 'DR' &&
              telemetry.trackingMode !== 'MANUAL' && (
                <div className="rounded-lg bg-emerald-50 border border-emerald-400 px-2.5 py-1 flex items-center justify-between gap-2 text-[11px] font-extrabold text-emerald-900">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0" />
                    <span className="truncate">プリズム捕捉中（自動追尾ロック）</span>
                  </div>
                  <span className="font-mono text-[10px] text-emerald-800 shrink-0">
                    キャッチ中
                  </span>
                </div>
              )}
            {/* Quick Station Method Bar */}
            <div className="grid grid-cols-3 gap-1 sm:gap-1.5">
              <button
                type="button"
                onClick={() => setMethod('known_backsight')}
                className={`min-h-[34px] sm:min-h-[42px] py-0.5 sm:py-1 px-1.5 rounded-xl text-xs font-extrabold border-2 flex items-center justify-center gap-1 transition-colors ${
                  method === 'known_backsight'
                    ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950 shadow-sm'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-[#FEFCE8] hover:border-[#EAB308]'
                }`}
              >
                <IconStationSetupIllust className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                <span className="whitespace-nowrap">既知点</span>
              </button>
              <button
                type="button"
                onClick={() => setMethod('resection')}
                className={`min-h-[34px] sm:min-h-[42px] py-0.5 sm:py-1 px-1.5 rounded-xl text-xs font-extrabold border-2 flex items-center justify-center gap-1 transition-colors ${
                  method === 'resection'
                    ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950 shadow-sm'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-[#FEFCE8] hover:border-[#EAB308]'
                }`}
              >
                <IconResectionIllust className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                <span className="whitespace-nowrap">後方交会</span>
              </button>
              <button
                type="button"
                onClick={() => setMethod('manual')}
                className={`min-h-[34px] sm:min-h-[42px] py-0.5 sm:py-1 px-1.5 rounded-xl text-xs font-extrabold border-2 flex items-center justify-center gap-1 transition-colors ${
                  method === 'manual'
                    ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950 shadow-sm'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-[#FEFCE8] hover:border-[#EAB308]'
                }`}
              >
                <IconManualSetupIllust className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                <span className="whitespace-nowrap">任意座標</span>
              </button>
            </div>

            {/* 前回の器械設置 & 器械設置の解除 */}
            <div className="grid grid-cols-2 gap-1 sm:gap-1.5 text-[11px]">
              <button
                type="button"
                disabled={!lastKnownSetup}
                onClick={handleRestorePreviousSetup}
                className="min-h-[28px] sm:min-h-[34px] px-2 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 border border-slate-300 text-slate-800 font-bold flex items-center justify-center gap-1 shadow-2xs whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                <span>前回の器械設置</span>
              </button>
              <button
                type="button"
                disabled={!station.isOriented}
                onClick={handleClearStationSetup}
                className="min-h-[28px] sm:min-h-[34px] px-2 rounded-lg bg-white hover:bg-red-50 disabled:opacity-40 border border-slate-300 text-slate-700 font-bold flex items-center justify-center gap-1 shadow-2xs whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5 text-red-600 shrink-0" />
                <span>器械設置の解除</span>
              </button>
            </div>

            {/* 気象・大気補正 (気温・気圧) */}
            <div className="rounded-xl bg-white border border-slate-200 px-2 py-1 sm:px-2.5 sm:py-1.5 space-y-1 shadow-2xs text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-700 text-[10.5px] sm:text-[11px]">
                  気象補正 (気温・気圧)
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 font-mono text-[10px] font-extrabold text-[#92400E] tabular-nums">
                    {currentPpm >= 0 ? `+${currentPpm.toFixed(1)}` : currentPpm.toFixed(1)} ppm
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setTempInput('20.0');
                      setPressInput('1013.2');
                      onSetAtmosphere?.(20.0, 1013.2);
                    }}
                    className="text-[10px] font-bold text-slate-500 hover:text-slate-800 underline"
                  >
                    標準値
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-lg px-2 h-7 sm:h-8">
                  <span className="text-[10.5px] font-bold text-slate-600 shrink-0">気温</span>
                  <input
                    type="number"
                    step="0.5"
                    value={tempInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTempInput(val);
                      commitAtmosphere(val, pressInput);
                    }}
                    onBlur={() => commitAtmosphere()}
                    aria-label="気温 (°C)"
                    className="w-full min-w-0 bg-transparent font-mono text-xs font-extrabold text-slate-900 text-right focus:outline-none"
                  />
                  <span className="text-[10.5px] font-mono text-slate-500 shrink-0">℃</span>
                </div>
                <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-lg px-2 h-7 sm:h-8">
                  <span className="text-[10.5px] font-bold text-slate-600 shrink-0">気圧</span>
                  <input
                    type="number"
                    step="0.5"
                    value={pressInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPressInput(val);
                      commitAtmosphere(tempInput, val);
                    }}
                    onBlur={() => commitAtmosphere()}
                    aria-label="気圧 (hPa)"
                    className="w-full min-w-0 bg-transparent font-mono text-xs font-extrabold text-slate-900 text-right focus:outline-none"
                  />
                  <span className="text-[10.5px] font-mono text-slate-500 shrink-0">hPa</span>
                </div>
              </div>
            </div>

            {method === 'known_backsight' ? (
              <div className="space-y-1 sm:space-y-1.5">
                {/* Side-by-Side 器械点 & 後視点 Cards with [図面] [座標] buttons */}
                <div className="grid grid-cols-2 gap-1 sm:gap-1.5">
                  <div className="rounded-xl bg-white border border-slate-200 p-1.5 sm:p-2 space-y-1 shadow-2xs">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-slate-600 shrink-0">器械点</span>
                      <span className="font-mono text-xs font-extrabold text-slate-950 truncate">
                        {stPt?.name ?? '未選択'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => openMapPicker('station')}
                        className="min-h-[28px] sm:min-h-[30px] rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[11px] font-bold text-slate-800"
                      >
                        図面
                      </button>
                      <button
                        type="button"
                        onClick={() => setCoordPickerTarget('station')}
                        className="min-h-[28px] sm:min-h-[30px] rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[11px] font-bold text-slate-800"
                      >
                        座標
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl bg-white border border-slate-200 p-1.5 sm:p-2 space-y-1 shadow-2xs">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-slate-600 shrink-0">後視点</span>
                      <div className="flex items-center gap-1 min-w-0">
                        {prevStationPt && bsPt?.id === prevStationPt.id && (
                          <span className="px-1 py-0.5 rounded bg-violet-600 text-white text-[9.5px] font-extrabold leading-none shrink-0">
                            前回器械点
                          </span>
                        )}
                        <span className="font-mono text-xs font-extrabold text-slate-950 truncate">
                          {bsPt?.name ?? '未選択'}
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => openMapPicker('backsight')}
                        className="min-h-[28px] sm:min-h-[30px] rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[11px] font-bold text-slate-800"
                      >
                        図面
                      </button>
                      <button
                        type="button"
                        onClick={() => setCoordPickerTarget('backsight')}
                        className="min-h-[28px] sm:min-h-[30px] rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[11px] font-bold text-slate-800"
                      >
                        座標
                      </button>
                    </div>
                  </div>
                </div>

              {prevStationPt && prevStationPt.id !== stationPtId && bsPtId !== prevStationPt.id && (
                <button
                  type="button"
                  onClick={() => {
                    setBsPtId(prevStationPt.id);
                    setBsNotice(`前回器械点「${prevStationPt.name}」を後視点に設定しました`);
                  }}
                  className="w-full min-h-[32px] px-2.5 rounded-lg bg-violet-50 hover:bg-violet-100 border border-violet-300 text-violet-900 text-[11px] font-extrabold flex items-center justify-center gap-1.5"
                >
                  <span className="px-1.5 py-0.5 rounded bg-violet-600 text-white text-[9.5px] font-extrabold leading-none">
                    前回器械点
                  </span>
                  <span>{prevStationPt.name} を後視点にセット</span>
                </button>
              )}

              {/* 基準標高 + 器械高 / 目標高 (設定なし対応) */}
              <div className="rounded-xl bg-white border border-slate-200 p-1.5 sm:p-2 space-y-1 text-xs shadow-2xs">
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-200">
                  <span className="font-bold text-slate-700 text-[11px]">基準標高</span>
                  <div className="grid grid-cols-2 gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setKnownElevMode('use_hi')}
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold transition-colors ${
                        knownElevMode === 'use_hi'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      器械高入力
                    </button>
                    <button
                      type="button"
                      onClick={() => setKnownElevMode('auto_calc')}
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold transition-colors ${
                        knownElevMode === 'auto_calc'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      自動計算
                    </button>
                  </div>
                </div>

                {knownElevMode === 'use_hi' ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <label className="font-bold text-slate-700 w-14 sm:w-16 shrink-0 text-[11px]">
                        器械高 HI
                      </label>
                      <div className="flex items-center gap-1 flex-1 min-w-0">
                        {hiUnset ? (
                          <button
                            type="button"
                            onClick={() => setHiUnset(false)}
                            className="w-full h-7 sm:h-8 px-2 rounded-lg bg-slate-100 border border-slate-300 text-[11px] font-extrabold text-slate-700 text-center truncate"
                          >
                            設定なし (タップで入力)
                          </button>
                        ) : (
                          <>
                            <input
                              type="number"
                              step="0.001"
                              value={hiInput}
                              onChange={(e) => setHiInput(e.target.value)}
                              className="w-full h-7 sm:h-8 px-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono text-xs font-extrabold text-right min-w-0"
                            />
                            <span className="text-slate-500 font-mono text-[11px] shrink-0">m</span>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setHiUnset((u) => !u)}
                          className={`h-7 sm:h-8 px-2 rounded-lg border text-[10.5px] font-extrabold whitespace-nowrap shrink-0 ${
                            hiUnset
                              ? 'bg-slate-800 border-slate-900 text-white'
                              : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-amber-50'
                          }`}
                        >
                          設定なし
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setOpenHistoryFor((v) => (v === 'hi' ? null : 'hi'))
                          }
                          title="器械高履歴"
                          aria-label="器械高履歴"
                          className={`h-7 w-7 sm:h-8 sm:w-8 rounded-lg border flex items-center justify-center shrink-0 ${
                            openHistoryFor === 'hi'
                              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                              : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          <History className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {openHistoryFor === 'hi' && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 divide-y divide-slate-200 max-h-28 overflow-y-auto">
                        <button
                          type="button"
                          onClick={() => {
                            setHiUnset(true);
                            setOpenHistoryFor(null);
                          }}
                          className="w-full px-2.5 py-1.5 text-left text-[11px] font-extrabold text-slate-700 hover:bg-amber-50"
                        >
                          設定なし (0.000m扱い)
                        </button>
                        {hiHistory.map((val) => (
                          <div
                            key={val}
                            className="flex items-center justify-between px-2.5 py-1 hover:bg-amber-50"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setHiUnset(false);
                                setHiInput(fmtHeight(val));
                                setOpenHistoryFor(null);
                              }}
                              className="flex-1 text-left font-mono font-bold text-slate-800"
                            >
                              {fmtHeight(val)} m
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteHistoryItem('hi', val)}
                              aria-label="履歴削除"
                              className="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-red-600"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg bg-amber-50 border border-amber-200 px-2 py-1 text-[10.5px] text-[#92400E] font-bold">
                    後視点の基準データと観測鉛直角から器械高を自動算出します
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <label className="font-bold text-slate-700 w-14 sm:w-16 shrink-0 text-[11px]">
                      目標高 HT
                    </label>
                    <div className="flex items-center gap-1 flex-1 min-w-0">
                      {bsHtUnset ? (
                        <button
                          type="button"
                          onClick={() => setBsHtUnset(false)}
                          className="w-full h-7 sm:h-8 px-2 rounded-lg bg-slate-100 border border-slate-300 text-[11px] font-extrabold text-slate-700 text-center truncate"
                        >
                          設定なし (タップで入力)
                        </button>
                      ) : (
                        <>
                          <input
                            type="number"
                            step="0.001"
                            value={bsHtInput}
                            onChange={(e) => setBsHtInput(e.target.value)}
                            className="w-full h-7 sm:h-8 px-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono text-xs font-extrabold text-right min-w-0"
                          />
                          <span className="text-slate-500 font-mono text-[11px] shrink-0">m</span>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setBsHtUnset((u) => !u)}
                        className={`h-7 sm:h-8 px-2 rounded-lg border text-[10.5px] font-extrabold whitespace-nowrap shrink-0 ${
                          bsHtUnset
                            ? 'bg-slate-800 border-slate-900 text-white'
                            : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-amber-50'
                        }`}
                      >
                        設定なし
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenHistoryFor((v) => (v === 'ht' ? null : 'ht'))
                        }
                        title="目標高履歴"
                        aria-label="目標高履歴"
                        className={`h-7 w-7 sm:h-8 sm:w-8 rounded-lg border flex items-center justify-center shrink-0 ${
                          openHistoryFor === 'ht'
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                            : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        <History className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {openHistoryFor === 'ht' && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 divide-y divide-slate-200 max-h-28 overflow-y-auto">
                      <button
                        type="button"
                        onClick={() => {
                          setBsHtUnset(true);
                          setOpenHistoryFor(null);
                        }}
                        className="w-full px-2.5 py-1.5 text-left text-[11px] font-extrabold text-slate-700 hover:bg-amber-50"
                      >
                        設定なし (0.000m扱い)
                      </button>
                      {htHistory.map((val) => (
                        <div
                          key={val}
                          className="flex items-center justify-between px-2.5 py-1 hover:bg-amber-50"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setBsHtUnset(false);
                              setBsHtInput(fmtHeight(val));
                              setOpenHistoryFor(null);
                            }}
                            className="flex-1 text-left font-mono font-bold text-slate-800"
                          >
                            {fmtHeight(val)} m
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteHistoryItem('ht', val)}
                            aria-label="履歴削除"
                            className="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-red-600"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {bsCalc && (
                  <div className="pt-1 border-t border-slate-200 flex items-center justify-between gap-2 font-mono text-[10.5px] text-slate-600 tabular-nums">
                    <span>
                      方位角 <strong className="text-slate-900">{formatDMS(bsCalc.azimuthRad)}</strong>
                    </span>
                    <span>
                      水平距離{' '}
                      <strong className="text-[#B45309]">
                        {fmtDist(bsCalc.hd)} m
                      </strong>
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1 sm:gap-1.5">
                <label className="flex items-center gap-1.5 px-2 py-1 sm:py-1.5 rounded-xl bg-white border border-slate-200 shadow-2xs cursor-pointer select-none min-w-0">
                  <input
                    type="checkbox"
                    checked={zeroSetBacksight}
                    onChange={(e) => setZeroSetBacksight(e.target.checked)}
                    className="w-3.5 h-3.5 sm:w-4 sm:h-4 accent-[#CA8A04] rounded shrink-0"
                  />
                  <span className="flex-1 text-[10.5px] sm:text-[11px] font-extrabold text-slate-900 truncate">
                    後視0セット
                  </span>
                  <span
                    className={`px-1 py-0.5 rounded text-[9.5px] font-bold shrink-0 ${
                      zeroSetBacksight
                        ? 'bg-[#FEF08A] text-[#92400E]'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {zeroSetBacksight ? '有' : '無'}
                  </span>
                </label>

                <label className="flex items-center gap-1.5 px-2 py-1 sm:py-1.5 rounded-xl bg-white border border-slate-200 shadow-2xs cursor-pointer select-none min-w-0">
                  <input
                    type="checkbox"
                    checked={twoShotBacksight}
                    onChange={(e) => setTwoShotBacksight(e.target.checked)}
                    className="w-3.5 h-3.5 sm:w-4 sm:h-4 accent-[#CA8A04] rounded shrink-0"
                  />
                  <span className="flex-1 text-[10.5px] sm:text-[11px] font-extrabold text-slate-900 truncate">
                    2回測距
                  </span>
                  <span
                    className={`px-1 py-0.5 rounded text-[9.5px] font-bold shrink-0 ${
                      twoShotBacksight
                        ? 'bg-[#FEF08A] text-[#92400E]'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {twoShotBacksight ? '2回' : '1回'}
                  </span>
                </label>
              </div>

              <div className="flex items-center gap-1.5">
                {isSimulator && bsPt && (
                  <button
                    type="button"
                    onClick={handleAimSimAtBacksight}
                    title={`DEMO: 後視点 (${bsPt.name}) へプリズム配置・自動視準`}
                    className="min-h-[38px] sm:min-h-[44px] px-2.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-[11px] font-extrabold flex items-center justify-center gap-1 shrink-0 whitespace-nowrap"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>DEMO視準</span>
                  </button>
                )}
                {telemetry.isMeasuring || backsightShotPhase !== null ? (
                  <button
                    type="button"
                    onClick={() => {
                      bsCancelRef.current = true;
                      onCancelMeasure?.();
                    }}
                    className="flex-1 min-h-[38px] sm:min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 border border-red-800 text-white text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 shadow-sm"
                  >
                    <X className="w-5 h-5" />
                    <span>
                      {backsightShotPhase !== null
                        ? `観測中止 (${backsightShotPhase}/2回目)`
                        : '観測中止'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleObserveBacksight}
                    disabled={!bsCalc}
                    className="flex-1 min-h-[38px] sm:min-h-[44px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] disabled:opacity-50 text-slate-950 text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 shadow-sm"
                  >
                    <Compass className="w-5 h-5" />
                    <span>観 測</span>
                  </button>
                )}
              </div>
            </div>
          ) : method === 'resection' ? (
            <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-2 text-xs shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#92400E]">後方交会法 (2点以上観測)</span>
                <button
                  type="button"
                  onClick={() => openMapPicker('station')}
                  className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 border border-slate-300 text-slate-800 font-bold flex items-center gap-1"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>図面選択</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[10.5px] text-slate-500 font-bold">器械高 HI</label>
                    <button
                      type="button"
                      onClick={() => setHiUnset((u) => !u)}
                      className={`px-1 rounded text-[9.5px] font-extrabold border ${
                        hiUnset
                          ? 'bg-slate-800 border-slate-900 text-white'
                          : 'bg-slate-100 border-slate-300 text-slate-600'
                      }`}
                    >
                      無
                    </button>
                  </div>
                  {hiUnset ? (
                    <button
                      type="button"
                      onClick={() => setHiUnset(false)}
                      className="w-full h-9 px-1 rounded-lg bg-slate-100 border border-slate-300 text-[10.5px] font-extrabold text-slate-700"
                    >
                      設定なし
                    </button>
                  ) : (
                    <input
                      type="number"
                      step="0.001"
                      value={hiInput}
                      onChange={(e) => setHiInput(e.target.value)}
                      className="w-full h-9 px-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-500 font-bold mb-1">既知点</label>
                  <button
                    type="button"
                    onClick={() => setCoordPickerTarget('resection')}
                    className="w-full h-9 px-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold truncate text-center"
                  >
                    {points.find((p) => p.id === resectionTargetId)?.name ?? '選択'}
                  </button>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[10.5px] text-slate-500 font-bold">目標高 HT</label>
                    <button
                      type="button"
                      onClick={() => setResectionHtUnset((u) => !u)}
                      className={`px-1 rounded text-[9.5px] font-extrabold border ${
                        resectionHtUnset
                          ? 'bg-slate-800 border-slate-900 text-white'
                          : 'bg-slate-100 border-slate-300 text-slate-600'
                      }`}
                    >
                      無
                    </button>
                  </div>
                  {resectionHtUnset ? (
                    <button
                      type="button"
                      onClick={() => setResectionHtUnset(false)}
                      className="w-full h-9 px-1 rounded-lg bg-slate-100 border border-slate-300 text-[10.5px] font-extrabold text-slate-700"
                    >
                      設定なし
                    </button>
                  ) : (
                    <input
                      type="number"
                      step="0.001"
                      value={resectionHt}
                      onChange={(e) => setResectionHt(e.target.value)}
                      className="w-full h-9 px-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right"
                    />
                  )}
                </div>
              </div>

              {telemetry.isMeasuring ? (
                <button
                  type="button"
                  onClick={() => onCancelMeasure?.()}
                  className="w-full min-h-[40px] rounded-xl bg-red-600 hover:bg-red-700 border border-red-800 text-white font-extrabold flex items-center justify-center gap-1.5 shadow-sm"
                >
                  <X className="w-4 h-4" />
                  <span>観測中止</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleAddResectionPoint}
                  className="w-full min-h-[40px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>選択既知点を観測追加</span>
                </button>
              )}

              {resectionObs.length > 0 && (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden max-h-28 overflow-y-auto">
                  {resectionObs.map((obs) => (
                    <div
                      key={obs.id}
                      className="px-2.5 py-1.5 flex items-center justify-between bg-slate-50"
                    >
                      <div>
                        <span className="font-mono font-bold text-slate-900 mr-2">
                          {obs.pointName}
                        </span>
                        <span className="font-mono text-slate-500">
                          HA {formatDMS(obs.haRad)} · SD {fmtDist(obs.sd)}m
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setResectionObs((prev) => prev.filter((o) => o.id !== obs.id))
                        }
                        className="min-h-[28px] min-w-[28px] flex items-center justify-center text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {resectionSolution ? (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-300 space-y-1.5">
                  <div className="font-bold text-emerald-700">
                    交会計算結果 ({resectionObs.length}点)
                  </div>
                  <div className="font-mono text-slate-900">
                    X {fmtCoord(resectionSolution.stationX)} · Y{' '}
                    {fmtCoord(resectionSolution.stationY)}
                  </div>
                  <div className="font-mono text-slate-600 flex justify-between">
                    <span>平面RMS {(resectionSolution.rmsXY * 1000).toFixed(1)} mm</span>
                    <span
                      className={
                        resectionSolution.rmsXY * 1000 > backsightToleranceMm
                          ? 'text-red-600 font-bold'
                          : 'text-emerald-700 font-bold'
                      }
                    >
                      {resectionSolution.rmsXY * 1000 > backsightToleranceMm ? '超過' : 'OK'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setResectionPointName(buildDefaultResectionPointName(points));
                      setResectionRegisterCoord(true);
                      setResectionConfirmStep(1);
                    }}
                    className="w-full min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center justify-center gap-1.5"
                  >
                    <Crosshair className="w-4 h-4" />
                    <span>次へ (誤差確認・基準標高設定)</span>
                  </button>
                </div>
              ) : (
                <div className="text-slate-500 text-center py-0.5">
                  2点以上の既知点を観測すると計算されます。
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-2 text-xs shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#92400E]">任意座標・仮座標設置</span>
                <button
                  type="button"
                  onClick={() => openMapPicker('station')}
                  className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 border border-slate-300 text-slate-800 font-bold"
                >
                  図面読込
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="器械点名"
                  className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold"
                />
                <div className="flex items-center gap-1">
                  {hiUnset ? (
                    <button
                      type="button"
                      onClick={() => setHiUnset(false)}
                      className="flex-1 h-9 px-2 rounded-lg bg-slate-100 border border-slate-300 text-[11px] font-extrabold text-slate-700"
                    >
                      HI 設定なし
                    </button>
                  ) : (
                    <input
                      type="number"
                      step="0.001"
                      value={hiInput}
                      onChange={(e) => setHiInput(e.target.value)}
                      placeholder="HI"
                      className="flex-1 min-w-0 h-9 px-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setHiUnset((u) => !u)}
                    className={`h-9 px-2 rounded-lg border text-[10px] font-extrabold shrink-0 ${
                      hiUnset
                        ? 'bg-slate-800 border-slate-900 text-white'
                        : 'bg-slate-100 border-slate-300 text-slate-700'
                    }`}
                  >
                    無
                  </button>
                </div>
                <input
                  type="number"
                  step="0.001"
                  value={manualX}
                  onChange={(e) => setManualX(e.target.value)}
                  placeholder="X"
                  className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right"
                />
                <input
                  type="number"
                  step="0.001"
                  value={manualY}
                  onChange={(e) => setManualY(e.target.value)}
                  placeholder="Y"
                  className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right"
                />
                <input
                  type="number"
                  step="0.001"
                  value={manualZ}
                  onChange={(e) => setManualZ(e.target.value)}
                  placeholder="Z"
                  className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right"
                />
                <input
                  type="number"
                  step="0.1"
                  value={manualAzDeg}
                  onChange={(e) => setManualAzDeg(e.target.value)}
                  placeholder="方向角 °"
                  className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <label className="font-bold text-slate-700 w-16 shrink-0 text-[11px]">
                  目標高 HT
                </label>
                <div className="flex items-center gap-1 flex-1 min-w-0">
                  {bsHtUnset ? (
                    <button
                      type="button"
                      onClick={() => setBsHtUnset(false)}
                      className="w-full h-8 px-2 rounded-lg bg-slate-100 border border-slate-300 text-[11px] font-extrabold text-slate-700 text-center truncate"
                    >
                      設定なし (タップで入力)
                    </button>
                  ) : (
                    <>
                      <input
                        type="number"
                        step="0.001"
                        value={bsHtInput}
                        onChange={(e) => setBsHtInput(e.target.value)}
                        className="w-full h-8 px-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono text-xs font-extrabold text-right min-w-0"
                      />
                      <span className="text-slate-500 font-mono text-[11px] shrink-0">m</span>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setBsHtUnset((u) => !u)}
                    className={`h-8 px-2 rounded-lg border text-[10.5px] font-extrabold whitespace-nowrap shrink-0 ${
                      bsHtUnset
                        ? 'bg-slate-800 border-slate-900 text-white'
                        : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-amber-50'
                    }`}
                  >
                    設定なし
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1 sm:gap-1.5">
                <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer select-none min-w-0">
                  <input
                    type="checkbox"
                    checked={zeroSetBacksight}
                    onChange={(e) => setZeroSetBacksight(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#CA8A04] rounded shrink-0"
                  />
                  <span className="text-[10.5px] font-bold text-slate-800 truncate">
                    水平角 0セット
                  </span>
                </label>
                <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer select-none min-w-0">
                  <input
                    type="checkbox"
                    checked={twoShotBacksight}
                    onChange={(e) => setTwoShotBacksight(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#CA8A04] rounded shrink-0"
                  />
                  <span className="flex-1 text-[10.5px] font-bold text-slate-800 truncate">2回測距</span>
                  <span
                    className={`px-1 py-0.5 rounded text-[9.5px] font-bold shrink-0 ${
                      twoShotBacksight
                        ? 'bg-[#FEF08A] text-[#92400E]'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {twoShotBacksight ? '2回' : '1回'}
                  </span>
                </label>
              </div>
              <div className="flex items-center gap-1.5">
                {telemetry.isMeasuring || backsightShotPhase !== null ? (
                  <button
                    type="button"
                    onClick={() => {
                      bsCancelRef.current = true;
                      onCancelMeasure?.();
                    }}
                    className="flex-1 min-h-[38px] sm:min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 border border-red-800 text-white text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 shadow-sm"
                  >
                    <X className="w-5 h-5" />
                    <span>
                      {backsightShotPhase !== null
                        ? `観測中止 (${backsightShotPhase}/2回目)`
                        : '観測中止'}
                    </span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleObserveManualStation}
                      className="flex-1 min-h-[38px] sm:min-h-[44px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 shadow-sm"
                    >
                      <Compass className="w-5 h-5" />
                      <span>観 測</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyManualStation}
                      className="min-h-[38px] sm:min-h-[44px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-extrabold whitespace-nowrap shrink-0"
                    >
                      測距せず確定
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Prominent Completion Banner at bottom */}
          {setupCompletion && (
            <div
              ref={completionBannerRef}
              className="rounded-xl bg-emerald-50 border-2 border-emerald-500 p-2 sm:p-2.5 space-y-1.5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-1.5 min-w-0">
                  <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs sm:text-sm font-extrabold text-emerald-950 leading-snug whitespace-normal break-words">
                      {setupCompletion.title}
                    </div>
                    <div className="text-[10.5px] sm:text-xs font-mono font-bold text-emerald-800 whitespace-normal break-words tabular-nums">
                      {setupCompletion.detail}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSetupCompletion(null)}
                  aria-label="通知を閉じる"
                  className="min-w-[26px] min-h-[26px] rounded-lg flex items-center justify-center text-emerald-700 hover:bg-emerald-100 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {pendingOverlapForCrossSection && (
                <div className="rounded-lg bg-amber-50 border border-amber-300 px-2 py-1 text-[10.5px] font-extrabold text-[#92400E] leading-snug">
                  器械移動完了：戻ると平面図が開きます。ダブり点を選択・観測して高さ基準を統一してください。
                </div>
              )}
              <div className="flex items-center gap-1.5 pt-0.5">
                {(onReturnToObserve || onGoToObserve) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSetupCompletion(null);
                      if (onReturnToObserve) {
                        onReturnToObserve();
                      } else {
                        onGoToObserve?.();
                      }
                    }}
                    className="flex-1 min-h-[36px] sm:min-h-[40px] px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap"
                  >
                    <Crosshair className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {pendingOverlapForCrossSection
                        ? '平面図でダブり点観測へ'
                        : returnLabel === '観測画面へ戻る'
                        ? '閉じて観測へ'
                        : `閉じて${returnLabel.replace(/へ戻る$/, '')}へ`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSetupCompletion(null)}
                  className="min-h-[36px] sm:min-h-[40px] px-3.5 rounded-xl bg-white hover:bg-emerald-100 border border-emerald-400 text-emerald-950 text-xs sm:text-sm font-extrabold shrink-0 whitespace-nowrap"
                >
                  閉じる
                </button>
              </div>
            </div>
          )}

          {bsNotice && (
            <div
              className={`rounded-xl border px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs font-bold shadow-2xs ${
                bsNotice.includes('エラー')
                  ? 'bg-red-50 border-red-300 text-red-900'
                  : 'bg-amber-50 border-amber-300 text-amber-950'
              }`}
            >
              <span className="whitespace-normal break-words">{bsNotice}</span>
              <button
                type="button"
                onClick={() => setBsNotice(null)}
                aria-label="通知を閉じる"
                className={`p-1 shrink-0 ${
                  bsNotice.includes('エラー')
                    ? 'text-red-700 hover:text-red-950'
                    : 'text-amber-700 hover:text-amber-950'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Current Station Status Card */}
          <div className="rounded-xl bg-white border border-slate-200 px-2 py-1.5 sm:p-2.5 text-xs space-y-1 shadow-2xs">
            <div className="flex items-center justify-between gap-2 font-bold text-[11.5px] sm:text-xs">
              <span className="text-slate-900 whitespace-normal break-words">
                現在設置: {station.stationName}
                {station.backsightName ? ` → ${station.backsightName}` : ''} (HI{' '}
                {station.hiUnset ? '設定なし' : `${fmtHeight(station.hi)}m`})
              </span>
              <span className={`shrink-0 px-2 py-0.5 rounded text-[10.5px] font-extrabold ${station.isOriented ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                {station.isOriented ? '設置済' : '未確定'}
              </span>
            </div>
            <div className="font-mono text-[10.5px] sm:text-[11px] text-slate-600 tabular-nums">
              X {fmtCoord(station.stationX)} · Y {fmtCoord(station.stationY)}
            </div>
            {station.isOriented && station.method === 'resection' && onRegisterPoint && (() => {
              const isAlreadyRegistered = points.some(
                (p) =>
                  p.name === station.stationName &&
                  Math.hypot(p.x - station.stationX, p.y - station.stationY) < 0.01
              );
              return isAlreadyRegistered ? (
                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>基準点として座標登録済</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onRegisterPoint({
                      name: station.stationName,
                      x: station.stationX,
                      y: station.stationY,
                      z: station.stationZ,
                      code: '後方交会',
                      type: 'control',
                    });
                    playSuccessBeep(soundSettings);
                    setBsNotice(`後方交会の設置点「${station.stationName}」を座標登録しました`);
                  }}
                  className="w-full min-h-[32px] px-3 rounded-lg bg-[#FEF9C3] hover:bg-[#FEF08A] border border-[#CA8A04] text-slate-950 text-[11.5px] font-extrabold flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>この設置点 ({station.stationName}) を座標登録</span>
                </button>
              );
            })()}
          </div>
        </div>
      )}

      {/* Coordinate Point List Modal ([座標] button) */}
      {coordPickerTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCoordPickerTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white border border-slate-200 text-slate-900 max-h-[82dvh] flex flex-col pb-safe shadow-2xl"
          >
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-slate-900 truncate">
                {coordPickerTarget === 'station'
                  ? '器械点を選択'
                  : coordPickerTarget === 'backsight'
                  ? '後視点を選択'
                  : '既知点を選択'}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {onOpenPointVisibility && (
                  <button
                    type="button"
                    onClick={onOpenPointVisibility}
                    className={`min-h-[30px] px-2 rounded-lg border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap ${
                      hiddenPointCount > 0
                        ? 'bg-amber-100 border-amber-400 text-amber-950'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span>{hiddenPointCount > 0 ? `表示点(${hiddenPointCount})` : '表示点'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCoordPickerTarget(null)}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto divide-y divide-slate-200">
              {(() => {
                const orderedPoints =
                  coordPickerTarget === 'backsight' && prevStationPt
                    ? [prevStationPt, ...points.filter((p) => p.id !== prevStationPt.id)]
                    : points;
                return orderedPoints.map((pt) => {
                  const isPrevStation =
                    coordPickerTarget === 'backsight' &&
                    prevStationPt !== null &&
                    pt.id === prevStationPt.id;
                  const isSameAsStation =
                    coordPickerTarget === 'backsight' && pt.id === stationPtId;
                  return (
                    <div
                      key={pt.id}
                      className={`w-full px-3 py-2 flex items-center justify-between gap-1.5 ${
                        isSameAsStation
                          ? 'bg-slate-50 opacity-50'
                          : isPrevStation
                          ? 'bg-violet-50/75 hover:bg-violet-100/80'
                          : 'hover:bg-amber-50'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={isSameAsStation}
                        onClick={() => {
                          if (coordPickerTarget === 'station') {
                            setStationPtId(pt.id);
                          } else if (coordPickerTarget === 'backsight') {
                            setBsPtId(pt.id);
                          } else {
                            setResectionTargetId(pt.id);
                          }
                          setCoordPickerTarget(null);
                        }}
                        className={`flex-1 min-w-0 overflow-hidden py-1 text-left ${isSameAsStation ? 'cursor-not-allowed' : ''}`}
                      >
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <span className="font-mono font-bold text-sm text-slate-950 truncate max-w-full">
                            {pt.name}
                          </span>
                          {isPrevStation && (
                            <span className="px-1.5 py-0.5 rounded bg-violet-600 text-white text-[10px] font-extrabold leading-none shrink-0">
                              前回器械点
                            </span>
                          )}
                          {isSameAsStation && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 text-[10px] font-extrabold leading-none shrink-0">
                              器械点
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-900 truncate">
                          X {fmtCoord(pt.x)} · Y {fmtCoord(pt.y)}
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {pt.code && (
                          <span className="text-[11px] text-[#B45309] font-bold shrink-0">
                            {pt.code}
                          </span>
                        )}
                        {onHidePoint && !isSameAsStation && (
                          <button
                            type="button"
                            onClick={() => onHidePoint(pt.id)}
                            title={`${pt.name} を非表示`}
                            aria-label={`${pt.name} を非表示`}
                            className="w-[32px] h-[32px] shrink-0 rounded-lg bg-slate-50/60 hover:bg-slate-100 border border-slate-200/80 text-slate-400 hover:text-slate-600 flex items-center justify-center"
                          >
                            <EyeOff className="w-3.5 h-3.5 shrink-0" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* 器械設置-結果 Confirmation Modal ([再観測] [OK]) */}
      {pendingResult && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white border border-slate-200 text-slate-900 overflow-hidden pb-safe shadow-2xl">
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 text-center font-bold text-sm text-slate-900">
              器械設置-結果
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 text-center bg-slate-50 rounded-lg p-2.5 border border-slate-200">
                <div>
                  <div className="text-slate-500 text-[10px]">器械点</div>
                  <div className="font-mono font-extrabold text-sm text-slate-900">
                    {pendingResult.setup.stationName}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 text-[10px]">後視点</div>
                  <div className="font-mono font-extrabold text-sm text-slate-900">
                    {pendingResult.setup.backsightName}
                  </div>
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200 divide-y divide-slate-200 font-mono tabular-nums">
                <div className="px-3 py-2 space-y-0.5">
                  <div className="flex justify-between items-center">
                    <span className="font-sans text-slate-600 font-bold">水平角</span>
                    <span className="font-bold text-slate-900 flex items-center gap-1.5">
                      <span>{formatDMS(pendingResult.measHaRad)}</span>
                      <span
                        className={`font-sans text-[10px] px-1.5 py-0.5 rounded font-bold ${
                          pendingResult.zeroSet
                            ? 'bg-[#FEF08A] text-[#92400E]'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {pendingResult.zeroSet ? '0セット' : '0セットなし'}
                      </span>
                    </span>
                  </div>
                  {pendingResult.zeroSet && (
                    <div className="text-[10.5px] text-slate-500 text-right">
                      観測角 {formatDMS(pendingResult.rawMeasHaRad)} → 0°00′00″
                    </div>
                  )}
                </div>
                <div className="px-3 py-2 flex justify-between">
                  <span className="font-sans text-slate-600 font-bold">鉛直角</span>
                  <span className="font-bold text-slate-900">{formatDMS(pendingResult.measVaRad)}</span>
                </div>
                {typeof pendingResult.measSd2 === 'number' ? (
                  <div className="px-3 py-2 space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="font-sans text-slate-600 font-bold">斜距離 (平均)</span>
                      <span className="font-bold text-[#B45309]">{fmtDist(pendingResult.measSd)} m</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 pt-0.5">
                      <div className="flex justify-between bg-white px-2 py-1 rounded border border-slate-200">
                        <span className="font-sans font-semibold">距離1</span>
                        <span className="font-bold text-slate-900">{fmtDist(pendingResult.measSd1)} m</span>
                      </div>
                      <div className="flex justify-between bg-white px-2 py-1 rounded border border-slate-200">
                        <span className="font-sans font-semibold">距離2</span>
                        <span className="font-bold text-slate-900">{fmtDist(pendingResult.measSd2)} m</span>
                      </div>
                    </div>
                    <div className="text-[10.5px] text-slate-500 text-right">
                      測距差 {(Math.abs(pendingResult.measSd1 - pendingResult.measSd2) * 1000).toFixed(1)} mm
                    </div>
                  </div>
                ) : (
                  <div className="px-3 py-2 flex justify-between">
                    <span className="font-sans text-slate-600 font-bold">斜距離</span>
                    <span className="font-bold text-[#B45309]">{fmtDist(pendingResult.measSd)} m</span>
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={pendingResult.zeroSet}
                  onChange={(e) => {
                    const nextZero = e.target.checked;
                    setZeroSetBacksight(nextZero);
                    setPendingResult((prev) => {
                      if (!prev) return null;
                      const nextZeroOffset = nextZero
                        ? prev.calcAzimuthRad
                        : normalizeRad(prev.calcAzimuthRad - prev.rawMeasHaRad);
                      return {
                        ...prev,
                        zeroSet: nextZero,
                        measHaRad: nextZero ? 0 : prev.rawMeasHaRad,
                        setup: {
                          ...prev.setup,
                          backsightZeroOffsetRad: nextZeroOffset,
                        },
                      };
                    });
                  }}
                  className="w-4 h-4 accent-[#CA8A04] rounded shrink-0"
                />
                <span className="text-[11px] font-bold text-slate-800">
                  後視点で水平角を 0°00′00″ にセットする
                </span>
              </label>

              {pendingResult.isManual ? (
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1.5">
                  <div className="flex items-center justify-between font-bold">
                    <span className="text-slate-600">観測結果 (任意座標)</span>
                    <span className="text-emerald-600">観測完了</span>
                  </div>
                  <div className="flex justify-between font-mono text-sm text-slate-900">
                    <span>水平距離: {fmtDist(pendingResult.measHd ?? 0)} m</span>
                  </div>
                  {pendingResult.setup.backsightX !== undefined &&
                    pendingResult.setup.backsightY !== undefined && (
                      <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                        後視計算座標 X {fmtCoord(pendingResult.setup.backsightX)} · Y{' '}
                        {fmtCoord(pendingResult.setup.backsightY)}
                      </div>
                    )}
                </div>
              ) : (
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1.5">
                  <div className="flex items-center justify-between font-bold">
                    <span className="text-slate-600">
                      後視-器械間較差 ({pendingResult.elevMode === 'auto_calc' ? '標高自動' : 'HI入力'})
                    </span>
                    <span className={pendingResult.withinTol ? 'text-emerald-600' : 'text-red-600'}>
                      {pendingResult.withinTol ? '許容範囲内' : '許容差超過'}
                    </span>
                  </div>
                  <div className="flex justify-between font-mono text-sm text-slate-900">
                    <span>水平較差: {pendingResult.dHdMm.toFixed(1)} mm</span>
                  </div>
                  {pendingResult.elevMode === 'auto_calc' && (
                    <div className="font-mono text-[11px] text-[#92400E] font-bold">
                      自動計算 器械高 HI: {fmtHeight(pendingResult.setup.hi)} m
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingResult(null)}
                  className="min-h-[46px] rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold"
                >
                  再観測
                </button>
                <button
                  type="button"
                  onClick={handleConfirmPendingResult}
                  className="min-h-[46px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                >
                  OK
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 後方交会 2-Step Confirmation Modal (基本操作-90〜91: Step1 誤差確認 -> Step2 基準標高設定 & 実行) */}
      {resectionConfirmStep !== 0 && resectionSolution && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white border border-slate-200 text-slate-900 overflow-hidden pb-safe shadow-2xl">
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="font-bold text-sm text-slate-900">
                {resectionConfirmStep === 1 ? '後方交会 誤差確認 (1/2)' : '基準標高設定 (2/2)'}
              </span>
              <button
                type="button"
                onClick={() => setResectionConfirmStep(0)}
                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {resectionConfirmStep === 1 ? (
              <div className="p-4 space-y-3 text-xs">
                <div className="rounded-lg bg-slate-50 border border-slate-200 divide-y divide-slate-200 max-h-48 overflow-y-auto">
                  {resectionSolution.pointResiduals.map((r) => (
                    <div key={r.pointName} className="px-3 py-2 flex items-center justify-between font-mono">
                      <span className="font-bold text-slate-900">{r.pointName}</span>
                      <span className="text-[11px] text-slate-600 tabular-nums">
                        ΔX {(r.dX * 1000).toFixed(1)} · ΔY {(r.dY * 1000).toFixed(1)} mm
                      </span>
                    </div>
                  ))}
                </div>
                <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 font-mono flex justify-between text-slate-800">
                  <span>平面RMS {(resectionSolution.rmsXY * 1000).toFixed(1)}mm</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setResectionConfirmStep(0)}
                    className="min-h-[44px] rounded-lg bg-slate-100 border border-slate-300 text-slate-700 font-bold"
                  >
                    戻る・再観測
                  </button>
                  <button
                    type="button"
                    onClick={() => setResectionConfirmStep(2)}
                    className="min-h-[44px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                  >
                    次へ
                  </button>
                </div>
              </div>
            ) : (
              (() => {
                const rawHi = parseFloat(hiInput);
                const previewHi =
                  resectionElevMode === 'auto_calc' || hiUnset
                    ? 0
                    : Number.isFinite(rawHi)
                    ? rawHi
                    : 1.5;
                const previewSol =
                  solveResection(
                    resectionObs,
                    previewHi,
                    scaleFactor,
                    prismConstMm,
                    curvatureRefraction
                  ) ?? resectionSolution;
                return (
                  <div className="p-4 space-y-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="font-bold text-slate-700">基準標高の決定方法</div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setResectionElevMode('use_hi')}
                          className={`min-h-[38px] rounded-lg font-bold border ${
                            resectionElevMode === 'use_hi'
                              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                              : 'bg-slate-100 border-slate-300 text-slate-700'
                          }`}
                        >
                          器械高入力
                        </button>
                        <button
                          type="button"
                          onClick={() => setResectionElevMode('auto_calc')}
                          className={`min-h-[38px] rounded-lg font-bold border ${
                            resectionElevMode === 'auto_calc'
                              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                              : 'bg-slate-100 border-slate-300 text-slate-700'
                          }`}
                        >
                          自動計算 (設定なし)
                        </button>
                      </div>
                    </div>

                    {resectionElevMode === 'use_hi' && (
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-slate-600">器械高 HI (m)</label>
                          <button
                            type="button"
                            onClick={() => setHiUnset((u) => !u)}
                            className={`px-2 py-0.5 rounded text-[10.5px] font-extrabold border ${
                              hiUnset
                                ? 'bg-slate-800 border-slate-900 text-white'
                                : 'bg-slate-100 border-slate-300 text-slate-700'
                            }`}
                          >
                            設定なし
                          </button>
                        </div>
                        {hiUnset ? (
                          <button
                            type="button"
                            onClick={() => setHiUnset(false)}
                            className="w-full h-10 px-3 rounded-lg bg-slate-100 border border-slate-300 text-xs font-extrabold text-slate-700"
                          >
                            設定なし（タップで数値入力）
                          </button>
                        ) : (
                          <input
                            type="number"
                            step="0.001"
                            value={hiInput}
                            onChange={(e) => setHiInput(e.target.value)}
                            className="w-full h-10 px-3 rounded-lg bg-slate-50 border border-slate-300 font-mono font-extrabold text-right"
                          />
                        )}
                      </div>
                    )}

                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 font-mono space-y-1 text-slate-800">
                      <div>X: {fmtCoord(previewSol.stationX)}</div>
                      <div>Y: {fmtCoord(previewSol.stationY)}</div>
                      <div className="text-[11px] text-slate-500">
                        HI: {resectionElevMode === 'auto_calc' || hiUnset ? '設定なし' : `${fmtHeight(previewHi)} m`}
                      </div>
                    </div>

                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-2">
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">設置点名</label>
                        <input
                          type="text"
                          value={resectionPointName}
                          onChange={(e) => setResectionPointName(e.target.value)}
                          placeholder="FS-1"
                          className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-300 font-mono font-bold text-slate-900"
                        />
                        {resectionRegisterCoord &&
                          resectionPointName.trim() !== '' &&
                          points.some((p) => p.name === resectionPointName.trim()) && (
                            <div className="mt-1 text-[10.5px] font-bold text-amber-700">
                              ※ 同名の登録点があるため上書き更新します
                            </div>
                          )}
                      </div>
                      {onRegisterPoint && (
                        <label className="flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={resectionRegisterCoord}
                            onChange={(e) => setResectionRegisterCoord(e.target.checked)}
                            className="w-4 h-4 accent-[#CA8A04] rounded shrink-0"
                          />
                          <span className="text-[11.5px] font-bold text-slate-800">
                            この設置点を座標登録する（基準点として保存）
                          </span>
                        </label>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setResectionConfirmStep(1)}
                        className="min-h-[44px] rounded-lg bg-slate-100 border border-slate-300 text-slate-700 font-bold"
                      >
                        戻る
                      </button>
                      <button
                        type="button"
                        onClick={handleApplyResection}
                        className="min-h-[44px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                      >
                        実行
                      </button>
                    </div>
                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}
    </div>
  );
};
