import {
  ImportSettings,
  PointType,
  RawObservation,
  StationSetup,
  SurveyJob,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {calcAzimuthAndDist, calcPPM, normalizeRad, radToDeg} from './surveyMath';
import {exportSurveyFile} from './exportManager';
import {buildStationGroups, StationGroupSummary} from './stationGroups';
import {fmtCoord, fmtDist, fmtHeight, getActiveCalc} from './rounding';

/**
 * Decodes uploaded SIMA / APA / CSV file cleanly supporting both UTF-8 and Japanese Shift_JIS (CP932)
 */
export async function readSurveyTextFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8', {fatal: false}).decode(buf);
  if (utf8.includes('\uFFFD')) {
    try {
      return new TextDecoder('shift-jis').decode(buf);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

export interface SimaExportOptions {
  datumLabel?: string; // e.g. '省略' | '測地成果2011' | '測地成果2024'
  pointIds?: string[];
  includeLines?: boolean;
}

/**
 * Generates authentic Japanese SIMA (.sim) coordinate + optional boundary/route file
 */
export function exportToSIMA(job: SurveyJob, options?: SimaExportOptions): string {
  const targetPts = options?.pointIds?.length
    ? job.points.filter((p) => options.pointIds!.includes(p.id))
    : job.points;
  const datumSuffix =
    options?.datumLabel && options.datumLabel !== '省略' ? `,${options.datumLabel}` : '';

  const lines: string[] = [];
  lines.push(`G00,01,${job.name}${datumSuffix},`);
  lines.push(`Z00,座標データ,${targetPts.length},`);
  lines.push('A00,');

  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';
  const ptNumById = new Map<string, number>();
  targetPts.forEach((pt, idx) => {
    const num = idx + 1;
    ptNumById.set(pt.id, num);
    const xStr = isRound ? fmtCoord(pt.x, calc) : pt.x.toFixed(3);
    const yStr = isRound ? fmtCoord(pt.y, calc) : pt.y.toFixed(3);
    const zStr = isRound ? fmtHeight(pt.z, calc) : pt.z.toFixed(3);
    lines.push(`A01,${num},${pt.name},${xStr},${yStr},${zStr},`);
  });

  lines.push('A99,');

  if (options?.includeLines && job.lines.length > 0) {
    const ptById = new Map(targetPts.map((p) => [p.id, p]));
    let lineSeq = 0;
    job.lines.forEach((ln) => {
      const validIds = ln.pointIds.filter((id) => ptById.has(id));
      if (validIds.length < 2) return;
      lineSeq += 1;
      lines.push(`B00,${lineSeq},${ln.name},`);
      validIds.forEach((id) => {
        const pt = ptById.get(id)!;
        const num = ptNumById.get(id) ?? 0;
        lines.push(`B01,${num},${pt.name},`);
      });
      lines.push('B99,');
    });
  }

  lines.push('G99,');
  return lines.join('\r\n');
}

/**
 * Parses Japanese SIMA (.sim) file including A01 coordinates and optional B00/B01 boundary polylines.
 * Supports both standard 6-col (A01,点番,点名,X,Y,Z) and 5-col CAD variants (A01,点名,X,Y,Z) + Shift-JIS.
 */
export function parseSIMAFull(
  text: string,
  importCfg?: Partial<ImportSettings>
): {points: SurveyPoint[]; lines: SurveyLine[]} {
  const rawLines = text.split(/\r?\n/);
  const parsed: SurveyPoint[] = [];
  const parsedPointNums: Array<string | undefined> = [];
  const parsedLines: SurveyLine[] = [];
  const now = new Date().toISOString();
  const isYx = importCfg?.coordOrder === 'YX';
  const scale = importCfg?.scaleFactor ?? 1.0;
  const defaultType: PointType = importCfg?.defaultPointType ?? 'stakeout';

  let inParcelSection = false;
  let currentParcelName: string | null = null;
  let currentIsClosedParcel = false;
  let currentParcelPtRefs: Array<{num: string; name: string}> = [];
  const rawParcels: Array<{
    name: string;
    isClosedParcel: boolean;
    ptRefs: Array<{num: string; name: string}>;
  }> = [];

  for (const raw of rawLines) {
    const line = raw.trim();
    if (!line) continue;
    const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const recType = cols[0]?.toUpperCase();

    if (recType === 'Z00') {
      const zLabel = cols.slice(1).join(',');
      if (/画地|区画/.test(zLabel)) {
        inParcelSection = true;
      } else if (/座標|路線|線形/.test(zLabel)) {
        inParcelSection = false;
      }
      continue;
    }

    if (recType === 'A01') {
      // Variant A: A01, num, name, X, Y, Z  (standard SIMA)
      // Variant B: A01, name, X, Y, Z       (no point number)
      let name = '';
      let pointNum: string | undefined;
      let c1 = NaN;
      let c2 = NaN;
      let z = 0;

      const stdX = parseFloat(cols[3] ?? '');
      const stdY = parseFloat(cols[4] ?? '');
      if (cols.length >= 5 && !Number.isNaN(stdX) && !Number.isNaN(stdY)) {
        pointNum = cols[1] || undefined;
        name = cols[2] || cols[1] || `PT-${parsed.length + 1}`;
        c1 = stdX;
        c2 = stdY;
        const zVal = parseFloat(cols[5] ?? '');
        z = Number.isNaN(zVal) ? 0 : zVal;
      } else if (cols.length >= 4) {
        const altX = parseFloat(cols[2] ?? '');
        const altY = parseFloat(cols[3] ?? '');
        if (!Number.isNaN(altX) && !Number.isNaN(altY)) {
          name = cols[1] || `PT-${parsed.length + 1}`;
          c1 = altX;
          c2 = altY;
          const zVal = parseFloat(cols[4] ?? '');
          z = Number.isNaN(zVal) ? 0 : zVal;
        }
      }

      if (Number.isNaN(c1) || Number.isNaN(c2)) continue;

      const extraNote = cols.length >= 7 && cols[6] ? cols[6].trim() : undefined;

      parsed.push({
        id: `sim_${Date.now()}_${parsed.length}`,
        name,
        x: (isYx ? c2 : c1) * scale,
        y: (isYx ? c1 : c2) * scale,
        z,
        code: 'SIMA読込',
        type: defaultType,
        ...(extraNote ? {note: extraNote} : {}),
        createdAt: now,
      });
      parsedPointNums.push(pointNum);
    } else if (recType === 'B00' || recType === 'D00') {
      if (currentParcelName !== null && currentParcelPtRefs.length >= 2) {
        rawParcels.push({
          name: currentParcelName,
          isClosedParcel: currentIsClosedParcel,
          ptRefs: currentParcelPtRefs,
        });
      }
      const isClosedParcel = recType === 'D00' || inParcelSection;
      const defaultPrefix = isClosedParcel ? '区画' : '画地';
      currentParcelName =
        cols[2] ||
        (cols[1]
          ? recType === 'D00' && !/^\d+$/.test(cols[1])
            ? cols[1]
            : `${defaultPrefix}_${cols[1]}`
          : `${defaultPrefix}_${rawParcels.length + 1}`);
      currentIsClosedParcel = isClosedParcel;
      currentParcelPtRefs = [];
    } else if ((recType === 'B01' || recType === 'D01') && currentParcelName !== null) {
      const refNum = cols[1] ?? '';
      const refName = cols[2] ?? '';
      if (refNum || refName) {
        currentParcelPtRefs.push({num: refNum, name: refName});
      }
    } else if ((recType === 'B99' || recType === 'D99') && currentParcelName !== null) {
      if (currentParcelPtRefs.length >= 2) {
        rawParcels.push({
          name: currentParcelName,
          isClosedParcel: currentIsClosedParcel,
          ptRefs: currentParcelPtRefs,
        });
      }
      currentParcelName = null;
      currentIsClosedParcel = false;
      currentParcelPtRefs = [];
    }
  }

  if (currentParcelName !== null && currentParcelPtRefs.length >= 2) {
    rawParcels.push({
      name: currentParcelName,
      isClosedParcel: currentIsClosedParcel,
      ptRefs: currentParcelPtRefs,
    });
  }

  const byName = new Map<string, SurveyPoint>();
  const byNum = new Map<string, SurveyPoint>();
  const byNormNum = new Map<string, SurveyPoint>();
  const normalizeNumericKey = (val: string): string | null =>
    /^\d+$/.test(val) ? String(parseInt(val, 10)) : null;

  parsed.forEach((p, idx) => {
    if (!byName.has(p.name)) byName.set(p.name, p);
    const num = parsedPointNums[idx];
    if (num) {
      if (!byNum.has(num)) byNum.set(num, p);
      const norm = normalizeNumericKey(num);
      if (norm && !byNormNum.has(norm)) byNormNum.set(norm, p);
    }
  });

  rawParcels.forEach((parcel, idx) => {
    const resolvedIds = parcel.ptRefs
      .map((ref) => {
        const byRefName = ref.name
          ? byName.get(ref.name) ?? byNum.get(ref.name)
          : undefined;
        if (byRefName) return byRefName.id;
        if (ref.num) {
          const norm = normalizeNumericKey(ref.num);
          const byRefNum =
            byNum.get(ref.num) ??
            byName.get(ref.num) ??
            (norm ? byNormNum.get(norm) : undefined);
          if (byRefNum) return byRefNum.id;
        }
        return undefined;
      })
      .filter((id): id is string => !!id);

    if (resolvedIds.length >= 2) {
      const pointIds =
        parcel.isClosedParcel &&
        resolvedIds.length >= 3 &&
        resolvedIds[0] !== resolvedIds[resolvedIds.length - 1]
          ? [...resolvedIds, resolvedIds[0]]
          : resolvedIds;
      parsedLines.push({
        id: `sim_ln_${Date.now()}_${idx}`,
        name: parcel.name,
        style: 'boundary',
        pointIds,
      });
    }
  });

  return {points: parsed, lines: parsedLines};
}

export function parseSIMA(text: string, importCfg?: Partial<ImportSettings>): SurveyPoint[] {
  return parseSIMAFull(text, importCfg).points;
}

function radToPackedDms(rad: number): string {
  const degFloat = ((radToDeg(rad) % 360) + 360) % 360;
  const totalSec = Math.round(degFloat * 3600);
  const d = Math.floor(totalSec / 3600) % 360;
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${d}.${String(m).padStart(2, '0')}${String(s).padStart(2, '0')}`;
}

function packedDmsToDeg(val: string): number {
  const trimmed = val.trim();
  const num = parseFloat(trimmed);
  if (Number.isNaN(num)) return 0;
  const isNeg = trimmed.startsWith('-') || num < 0;
  const absNum = Math.abs(num);
  const d = Math.trunc(absNum);
  const frac = (absNum - d) * 100;
  const m = Math.trunc(frac + 1e-6);
  const s = (frac - m) * 100;
  return (isNeg ? -1 : 1) * (d + m / 60 + s / 3600);
}

interface ApaObsRow {
  targetName: string;
  face: 1 | 2;
  haRad: number;
  vaRad: number;
  sd: number;
  sd1?: number;
  sd2?: number;
  hd: number;
  vd: number;
  ht: number;
  x: number;
  y: number;
  z: number;
  code: string;
  timestamp: string;
  isBacksight?: boolean;
  roundNumber?: number;
  stationName?: string;
  backsightName?: string;
}

interface ApaStationBlock {
  group: StationGroupSummary;
  stationName: string;
  hi: number;
  roundCount: number;
  rows: ApaObsRow[];
}

function collectApaRowsForStationGroup(
  job: SurveyJob,
  grp: StationGroupSummary
): ApaObsRow[] {
  const rows: ApaObsRow[] = [];
  const seenTargetNames = new Set<string>();
  const st: StationSetup | undefined =
    grp.stationSetup ?? (grp.isCurrent ? job.station : undefined);
  const stName = st?.stationName || (grp.key !== 'unassigned' ? grp.stationName : job.station.stationName) || 'ST-1';
  const bsName = st?.backsightName || grp.backsightName;
  const zeroOff = st?.backsightZeroOffsetRad ?? 0;
  const stHi = st ? (st.hiUnset ? 0 : st.hi) : job.station.hiUnset ? 0 : job.station.hi;

  // 1. Backsight or Resection shots first (standard fieldbook order under Station D)
  if (st?.resectionObs && st.resectionObs.length > 0) {
    for (let i = 0; i < st.resectionObs.length; i++) {
      const rObs = st.resectionObs[i];
      const hd = Math.abs(rObs.sd * Math.sin(rObs.vaRad));
      const vd = rObs.sd * Math.cos(rObs.vaRad);
      rows.push({
        targetName: rObs.pointName,
        face: 1,
        haRad: rObs.haRad,
        vaRad: rObs.vaRad,
        sd: rObs.sd,
        hd,
        vd,
        ht: rObs.ht,
        x: rObs.x,
        y: rObs.y,
        z: rObs.z,
        code: '後方交会視準',
        timestamp: st.setupAt || job.createdAt,
        isBacksight: i === 0,
        stationName: stName,
        backsightName: bsName,
      });
      seenTargetNames.add(rObs.pointName);
    }
  } else if (st?.backsightName && st.backsightObs) {
    const bObs = st.backsightObs;
    const sd1 = typeof bObs.sd1 === 'number' ? bObs.sd1 : bObs.sd;
    const sd2 = typeof bObs.sd2 === 'number' ? bObs.sd2 : undefined;
    const avgSd = typeof sd2 === 'number' ? (sd1 + sd2) / 2 : sd1;
    const hd = Math.abs(avgSd * Math.sin(bObs.vaRad));
    const vd = avgSd * Math.cos(bObs.vaRad);
    rows.push({
      targetName: st.backsightName,
      face: 1,
      haRad: bObs.haRad,
      vaRad: bObs.vaRad,
      sd: avgSd,
      sd1,
      sd2,
      hd,
      vd,
      ht: bObs.ht,
      x: st.backsightX ?? 0,
      y: st.backsightY ?? 0,
      z: st.backsightZ ?? 0,
      code: '後視点',
      timestamp: st.setupAt || job.createdAt,
      isBacksight: true,
      stationName: stName,
      backsightName: st.backsightName,
    });
    seenTargetNames.add(st.backsightName);
  } else if (
    st?.isOriented &&
    st.backsightName &&
    typeof st.backsightX === 'number' &&
    typeof st.backsightY === 'number'
  ) {
    const bz = st.backsightZ ?? st.stationZ;
    const inv = calcAzimuthAndDist(
      st.stationX,
      st.stationY,
      st.stationZ,
      st.backsightX,
      st.backsightY,
      bz
    );
    if (inv.hd > 1e-4) {
      const defHt = 1.5;
      const reqVd = bz + defHt - (st.stationZ + stHi);
      const haRad = normalizeRad(inv.azimuthRad - zeroOff);
      const vaRad = normalizeRad(Math.atan2(inv.hd, reqVd));
      const sd = Math.hypot(inv.hd, reqVd);
      rows.push({
        targetName: st.backsightName,
        face: 1,
        haRad,
        vaRad,
        sd,
        hd: inv.hd,
        vd: reqVd,
        ht: defHt,
        x: st.backsightX,
        y: st.backsightY,
        z: bz,
        code: '後視点',
        timestamp: st.setupAt || job.createdAt,
        isBacksight: true,
        stationName: stName,
        backsightName: st.backsightName,
      });
      seenTargetNames.add(st.backsightName);
    }
  }

  // 2. Single / radial observations (chronological order)
  const chronoObs = [...grp.observations].reverse();
  for (const obs of chronoObs) {
    rows.push({
      targetName: obs.targetName,
      face: obs.face,
      haRad: obs.haRad,
      vaRad: obs.vaRad,
      sd: obs.sd,
      hd: obs.hd,
      vd: obs.vd,
      ht: obs.ht,
      x: obs.x,
      y: obs.y,
      z: obs.z,
      code: obs.code || '',
      timestamp: obs.timestamp,
      isBacksight: obs.targetName === bsName && !seenTargetNames.has(obs.targetName),
      stationName: obs.stationName || stName,
      backsightName: obs.backsightName || bsName,
    });
    seenTargetNames.add(obs.targetName);
  }

  // 3. Round observations (対回)
  for (const rec of grp.rounds) {
    for (const entry of rec.entries) {
      const f1Hd = Math.abs(entry.f1Sd * Math.sin(entry.f1VaRad));
      const f1Vd = entry.f1Sd * Math.cos(entry.f1VaRad);
      rows.push({
        targetName: entry.targetName,
        face: 1,
        haRad: entry.f1HaRad,
        vaRad: entry.f1VaRad,
        sd: entry.f1Sd,
        hd: f1Hd,
        vd: f1Vd,
        ht: entry.ht,
        x: entry.targetX ?? 0,
        y: entry.targetY ?? 0,
        z: entry.targetZ ?? 0,
        code: `${rec.grade}(R${entry.roundNumber})`,
        timestamp: rec.createdAt,
        roundNumber: entry.roundNumber,
        stationName: rec.stationName || stName,
        backsightName: rec.backsightName || bsName,
      });

      const f2Hd = Math.abs(entry.f2Sd * Math.sin(entry.f2VaRad));
      const f2Vd = entry.f2Sd * Math.cos(entry.f2VaRad);
      rows.push({
        targetName: entry.targetName,
        face: 2,
        haRad: entry.f2HaRad,
        vaRad: entry.f2VaRad,
        sd: entry.f2Sd,
        hd: f2Hd,
        vd: f2Vd,
        ht: entry.ht,
        x: entry.targetX ?? 0,
        y: entry.targetY ?? 0,
        z: entry.targetZ ?? 0,
        code: `${rec.grade}(R${entry.roundNumber})`,
        timestamp: rec.createdAt,
        roundNumber: entry.roundNumber,
        stationName: rec.stationName || stName,
        backsightName: rec.backsightName || bsName,
      });
      seenTargetNames.add(entry.targetName);
    }
  }

  // 4. Cross-section observations
  for (const cs of grp.crossSections) {
    for (const s of cs.samples) {
      if (
        typeof s.sd === 'number' &&
        typeof s.haRad === 'number' &&
        typeof s.vaRad === 'number'
      ) {
        rows.push({
          targetName: s.pointName,
          face: 1,
          haRad: s.haRad,
          vaRad: s.vaRad,
          sd: s.sd,
          hd: s.hd ?? Math.abs(s.sd * Math.sin(s.vaRad)),
          vd: s.vd ?? s.sd * Math.cos(s.vaRad),
          ht: s.ht ?? 0,
          x: s.x,
          y: s.y,
          z: s.elevationZ,
          code: s.kind || cs.stationLabel,
          timestamp: cs.createdAt,
          stationName: cs.stationName || stName,
          backsightName: bsName,
        });
        seenTargetNames.add(s.pointName);
      }
    }
  }

  // 5. Fallback inverse polar observations for any 'measured' points assigned to this station lacking an explicit RawObservation
  if (st && st.stationName) {
    const candidatePts =
      grp.points.length > 0
        ? grp.points
        : grp.isCurrent
        ? job.points.filter((p) => !p.stationSessionId && !p.stationName)
        : [];
    for (const pt of candidatePts) {
      if (pt.type !== 'measured' && pt.type !== 'cross_section') continue;
      if (pt.name === st.stationName || seenTargetNames.has(pt.name)) continue;
      const inv = calcAzimuthAndDist(
        st.stationX,
        st.stationY,
        st.stationZ,
        pt.x,
        pt.y,
        pt.z
      );
      if (inv.hd < 1e-4 && Math.abs(inv.vd) < 1e-4) continue;
      const defHt = 1.5;
      const reqVd = pt.z + defHt - (st.stationZ + stHi);
      const haRad = normalizeRad(inv.azimuthRad - zeroOff);
      const vaRad = normalizeRad(Math.atan2(inv.hd, reqVd));
      const sd = Math.hypot(inv.hd, reqVd);
      rows.push({
        targetName: pt.name,
        face: 1,
        haRad,
        vaRad,
        sd,
        hd: inv.hd,
        vd: reqVd,
        ht: defHt,
        x: pt.x,
        y: pt.y,
        z: pt.z,
        code: pt.code || '観測点',
        timestamp: pt.createdAt,
        stationName: stName,
        backsightName: bsName,
      });
      seenTargetNames.add(pt.name);
    }
  }

  return rows;
}

function collectApaStationBlocks(
  job: SurveyJob,
  stationGroupKeys?: string[]
): ApaStationBlock[] {
  const groups = buildStationGroups({
    station: job.station,
    stationHistory: job.stationHistory,
    observations: job.observations,
    rounds: job.rounds,
    crossSections: job.crossSections,
    points: job.points,
  });

  // Order chronologically: earliest non-current setups first, current setup last, unassigned at the end
  const filterSet =
    stationGroupKeys && stationGroupKeys.length > 0 ? new Set(stationGroupKeys) : null;
  const nonUnassigned = groups.filter((g) => g.key !== 'unassigned');
  const currentGrps = nonUnassigned.filter((g) => g.isCurrent);
  const pastGrps = nonUnassigned.filter((g) => !g.isCurrent).reverse();
  const unassignedGrps = groups.filter((g) => g.key === 'unassigned');
  const orderedGroups = [...pastGrps, ...currentGrps, ...unassignedGrps].filter(
    (g) => !filterSet || filterSet.has(g.key)
  );

  const blocks: ApaStationBlock[] = [];
  for (const grp of orderedGroups) {
    const rows = collectApaRowsForStationGroup(job, grp);
    if (rows.length === 0) continue;
    const st = grp.stationSetup ?? (grp.isCurrent ? job.station : undefined);
    const stationName =
      st?.stationName ||
      (grp.key !== 'unassigned' ? grp.stationName : job.station.stationName) ||
      'ST-1';
    const hi = st ? (st.hiUnset ? 0 : st.hi) : job.station.hiUnset ? 0 : job.station.hi;
    const roundCount = grp.rounds.length > 0 ? grp.rounds[0].roundCount : 0;
    blocks.push({group: grp, stationName, hi, roundCount, rows});
  }
  return blocks;
}

function collectApaObservationRows(
  job: SurveyJob,
  stationGroupKeys?: string[]
): ApaObsRow[] {
  return collectApaStationBlocks(job, stationGroupKeys).flatMap((b) => b.rows);
}

export function getApaObservationCount(
  job: SurveyJob,
  stationGroupKeys?: string[]
): number {
  return collectApaObservationRows(job, stationGroupKeys).length;
}

function formatLocalIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatIsoDate(dateStr?: string, fallbackDate: Date = new Date()): string {
  const s = (dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const slashMatch = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (slashMatch) {
    return `${slashMatch[1]}-${slashMatch[2].padStart(2, '0')}-${slashMatch[3].padStart(2, '0')}`;
  }
  if (s) {
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) return formatLocalIsoDate(parsed);
  }
  return formatLocalIsoDate(fallbackDate);
}

function formatCompactDate(dateStr?: string, fallbackDate: Date = new Date()): string {
  return formatIsoDate(dateStr, fallbackDate).replace(/-/g, '');
}

function extractTimeHm(ts?: string): string | null {
  const s = (ts || '').trim();
  if (!s) return null;
  if (/^\d{1,2}:\d{2}(:\d{2})?/.test(s)) {
    const m = s.match(/^(\d{1,2}):(\d{2})/);
    if (m) return `${m[1].padStart(2, '0')}:${m[2]}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return `${String(parsed.getHours()).padStart(2, '0')}:${String(parsed.getMinutes()).padStart(
      2,
      '0'
    )}`;
  }
  return null;
}

function extractDateAndTime(
  ts?: string,
  fallbackIsoDate?: string
): {date: string; time: string} {
  const s = (ts || '').trim();
  const baseDate = fallbackIsoDate || formatLocalIsoDate(new Date());
  if (!s) return {date: baseDate, time: ''};
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) {
    return {date: baseDate, time: s};
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const time = `${String(parsed.getHours()).padStart(2, '0')}:${String(
      parsed.getMinutes()
    ).padStart(2, '0')}:${String(parsed.getSeconds()).padStart(2, '0')}`;
    return {date: formatLocalIsoDate(parsed), time};
  }
  return {date: baseDate, time: s};
}

function getBlockTimeRange(
  rows: ApaObsRow[],
  fallbackTs: string | undefined,
  defaultHm: string
): [string, string] {
  const hms: string[] = [];
  for (const r of rows) {
    const hmVal = extractTimeHm(r.timestamp);
    if (hmVal) hms.push(hmVal);
  }
  if (hms.length > 0) {
    hms.sort();
    return [hms[0], hms[hms.length - 1]];
  }
  const fb = extractTimeHm(fallbackTs);
  if (fb) return [fb, fb];
  return [defaultHm, defaultHm];
}

export interface ApaExportOptions {
  pointIds?: string[];
  stationGroupKeys?: string[];
  includeCoords?: boolean;
  includeObservations?: boolean;
  obsDate?: string;
  weather?: string;
  tempC?: number;
  pressureHpa?: number;
  ppm?: number;
}

/**
 * Generates standard Japanese JSIMA APA (.apa) file (A, B, C, D, E, F, G, Z records)
 * compatible with TREND-ONE / BLUETREND / TOWISE / FIELD-POCKET.
 * When multiple station setups exist, outputs separate D/E/F blocks per station combined in one file.
 */
export function exportToAPA(job: SurveyJob, options?: ApaExportOptions): string {
  const includeCoords = options?.includeCoords ?? true;
  const includeObs = options?.includeObservations ?? true;
  const blocks = includeObs ? collectApaStationBlocks(job, options?.stationGroupKeys) : [];
  const targetPts = includeCoords
    ? options?.pointIds?.length
      ? job.points.filter((p) => options.pointIds!.includes(p.id))
      : job.points
    : [];

  const now = new Date();
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
    2,
    '0'
  )}`;
  const safeJobName = (job.name || 'S5_JOB').replace(/,/g, ' ');
  const compactDate = formatCompactDate(options?.obsDate ?? job.obsDate ?? job.createdAt, now);
  const safeWeather = (options?.weather ?? job.weather ?? '').replace(/,/g, ' ').trim();
  const tempC =
    typeof options?.tempC === 'number' && Number.isFinite(options.tempC) ? options.tempC : 20.0;
  const pressureHpa =
    typeof options?.pressureHpa === 'number' && Number.isFinite(options.pressureHpa)
      ? options.pressureHpa
      : 1013.2;
  const ppm =
    typeof options?.ppm === 'number' && Number.isFinite(options.ppm)
      ? options.ppm
      : calcPPM(tempC, pressureHpa);

  const lines: string[] = [];
  // A: Start block (APA format version)
  lines.push('A,01,Z');
  // B: Group 1 (Job name, observation date YYYYMMDD, weather)
  lines.push(`B,${safeJobName},${compactDate},${safeWeather},,Z`);
  // C: Group 2 (Atmosphere conditions: temp, pressure, ppm)
  lines.push(`C,${tempC.toFixed(1)},${pressureHpa.toFixed(1)},${ppm.toFixed(1)},,,Z`);

  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';

  const emitObsRows = (
    safeStName: string,
    hiStr: string,
    dParamCode: string,
    rows: ApaObsRow[],
    seqTags: string[],
    fallbackTs?: string
  ) => {
    const [startHm, endHm] = getBlockTimeRange(rows, fallbackTs, hm);
    lines.push(`D,${safeStName},,${hiStr},0,${dParamCode},${startHm},${endHm},Z`);
    lines.push('E,0,-');
    rows.forEach((obs, idx) => {
      const safeTarget = (obs.targetName || 'PT').replace(/,/g, ' ');
      const endMark = obs.isBacksight ? 'L' : '#';
      const sd1Val = obs.sd1 ?? obs.sd;
      const sd1Str = isRound ? fmtDist(sd1Val, calc) : sd1Val.toFixed(4);
      const sd2Str =
        typeof obs.sd2 === 'number'
          ? isRound
            ? fmtDist(obs.sd2, calc)
            : obs.sd2.toFixed(4)
          : '';
      const htStr = isRound ? fmtHeight(obs.ht, calc) : obs.ht.toFixed(3);
      lines.push(
        `F,${safeTarget},,${htStr},${seqTags[idx]},${radToPackedDms(
          obs.haRad
        )},${radToPackedDms(obs.vaRad)},${sd1Str},${sd2Str},,,000,${endMark}`
      );
    });
  };

  if (blocks.length > 0) {
    blocks.forEach((block) => {
      const safeStName = (block.stationName || 'ST-1').replace(/,/g, ' ');
      const hiStr = isRound ? fmtHeight(block.hi, calc) : block.hi.toFixed(3);
      const singleRows = block.rows.filter((o) => o.roundNumber === undefined);
      const roundRows = block.rows.filter((o) => o.roundNumber !== undefined);

      // Emit single/radiation observations and round observations as separate D/E/F blocks
      // so every D-block's round/direction header strictly matches its F records.
      const stFallbackTs = block.group.stationSetup?.setupAt || job.createdAt;
      if (singleRows.length > 0) {
        const singleTags = singleRows.map((obs, idx) => {
          const prefix = obs.face === 2 ? 'l' : 'r';
          return `${prefix}${9000 + idx + 1}`;
        });
        const dirCode = String(Math.min(999, Math.max(1, singleRows.length))).padStart(3, '0');
        emitObsRows(safeStName, hiStr, `9911${dirCode}`, singleRows, singleTags, stFallbackTs);
      }

      if (roundRows.length > 0) {
        let nextRoundDir = 1;
        let maxRoundNum = block.roundCount;
        const roundDirByTarget = new Map<string, number>();
        const usedRoundFaceDirs = new Set<string>();
        const roundTags = roundRows.map((obs) => {
          const prefix = obs.face === 2 ? 'l' : 'r';
          const rn = obs.roundNumber ?? 1;
          if (rn > maxRoundNum) maxRoundNum = rn;
          const targetKey = (obs.targetName || 'PT').replace(/,/g, ' ');
          let dirIdx = roundDirByTarget.get(targetKey);
          if (
            dirIdx === undefined ||
            usedRoundFaceDirs.has(`${rn}_${obs.face}_${dirIdx}`)
          ) {
            dirIdx = nextRoundDir++;
            if (!roundDirByTarget.has(targetKey)) {
              roundDirByTarget.set(targetKey, dirIdx);
            }
          }
          usedRoundFaceDirs.add(`${rn}_${obs.face}_${dirIdx}`);
          return `${prefix}${rn}${String(dirIdx).padStart(3, '0')}`;
        });
        const dirCode = String(Math.min(999, Math.max(1, nextRoundDir - 1))).padStart(3, '0');
        const roundCode = String(Math.min(99, Math.max(1, maxRoundNum))).padStart(2, '0');
        emitObsRows(
          safeStName,
          hiStr,
          `${roundCode}11${dirCode}`,
          roundRows,
          roundTags,
          stFallbackTs
        );
      }
    });
  } else {
    const stName = (job.station.stationName || 'ST-1').replace(/,/g, ' ');
    const roundCount = job.rounds && job.rounds.length > 0 ? job.rounds[0].roundCount : 0;
    const dParamCode =
      roundCount > 0 ? `${String(Math.min(99, roundCount)).padStart(2, '0')}11001` : '9911001';
    const hiStr = isRound ? fmtHeight(job.station.hi, calc) : job.station.hi.toFixed(3);
    const stHm = extractTimeHm(job.station.setupAt || job.createdAt) ?? hm;
    lines.push(`D,${stName},,${hiStr},0,${dParamCode},${stHm},${stHm},Z`);
  }

  // G: Group 6 (Coordinate master records — deduplicate by point name, preferring non-provisional records)
  const dedupPts: SurveyPoint[] = [];
  const ptIdxByName = new Map<string, number>();
  for (const pt of targetPts) {
    const safeName = (pt.name || 'PT').replace(/,/g, ' ');
    const isProvisional = (pt.code || '').includes('仮座標');
    const existingIdx = ptIdxByName.get(safeName);
    if (existingIdx === undefined) {
      ptIdxByName.set(safeName, dedupPts.length);
      dedupPts.push(pt);
    } else if ((dedupPts[existingIdx].code || '').includes('仮座標') && !isProvisional) {
      dedupPts[existingIdx] = pt;
    }
  }
  dedupPts.forEach((pt) => {
    const safeName = (pt.name || 'PT').replace(/,/g, ' ');
    const safeCode = (pt.code || '').replace(/,/g, ' ');
    const gx = isRound ? fmtCoord(pt.x, calc) : pt.x.toFixed(4);
    const gy = isRound ? fmtCoord(pt.y, calc) : pt.y.toFixed(4);
    const gz = isRound ? fmtHeight(pt.z, calc) : pt.z.toFixed(4);
    lines.push(`G,${safeName},${gx},${gy},${gz},${safeCode},Z`);
  });

  lines.push('Z,&');
  return lines.join('\r\n');
}

export function parseAPAFull(
  text: string,
  importCfg?: Partial<ImportSettings>
): {points: SurveyPoint[]; observations: RawObservation[]; stationName?: string} {
  const lines = text.split(/\r?\n/);
  const parsed: SurveyPoint[] = [];
  const parsedObs: RawObservation[] = [];
  const now = new Date().toISOString();
  const isYx = importCfg?.coordOrder === 'YX';
  const scale = importCfg?.scaleFactor ?? 1.0;
  const defaultType: PointType = importCfg?.defaultPointType ?? 'stakeout';

  let stationName = '';
  let stationX = 0;
  let stationY = 0;
  let stationZ = 0;
  let stationHi = 1.5;

  const splitRows = lines
    .map((raw) => raw.trim())
    .filter((l) => l.length > 0)
    .map((l) => l.split(',').map((c) => c.trim().replace(/^"|"$/g, '')));

  const coordLookup = new Map<string, {x: number; y: number; z: number}>();
  for (const cols of splitRows) {
    const rec = cols[0]?.toUpperCase();
    if (rec === 'G' && cols[1]) {
      const c1 = parseFloat(cols[2] ?? '');
      const c2 = parseFloat(cols[3] ?? '');
      const z = cols[4] !== undefined && cols[4] !== '' ? parseFloat(cols[4]) : 0;
      if (!Number.isNaN(c1) && !Number.isNaN(c2)) {
        coordLookup.set(cols[1], {
          x: (isYx ? c2 : c1) * scale,
          y: (isYx ? c1 : c2) * scale,
          z: Number.isNaN(z) ? 0 : z,
        });
      }
    } else if (rec === 'A01' && cols.length >= 5 && cols[2]) {
      const c1 = parseFloat(cols[3] ?? '');
      const c2 = parseFloat(cols[4] ?? '');
      const z = cols[5] !== undefined && cols[5] !== '' ? parseFloat(cols[5]) : 0;
      if (!Number.isNaN(c1) && !Number.isNaN(c2)) {
        coordLookup.set(cols[2], {
          x: (isYx ? c2 : c1) * scale,
          y: (isYx ? c1 : c2) * scale,
          z: Number.isNaN(z) ? 0 : z,
        });
      }
    }
  }

  let stationBlockIdx = 0;
  let currentSessionId: string | undefined = undefined;
  let currentBlockZeroOffRad = 0;
  let currentBlockObsRefs: Array<{obsIdx: number; effHaRad: number; hd: number; stX: number; stY: number}> = [];
  const flushBlockAzimuth = () => {
    if (currentBlockZeroOffRad !== 0) {
      for (const ref of currentBlockObsRefs) {
        const az = normalizeRad(ref.effHaRad + currentBlockZeroOffRad);
        parsedObs[ref.obsIdx].x = Number((ref.stX + ref.hd * Math.cos(az)).toFixed(4));
        parsedObs[ref.obsIdx].y = Number((ref.stY + ref.hd * Math.sin(az)).toFixed(4));
      }
    }
    currentBlockObsRefs = [];
    currentBlockZeroOffRad = 0;
  };
  const applyStationFromCoord = (name: string) => {
    const found = coordLookup.get(name);
    if (found) {
      stationX = found.x;
      stationY = found.y;
      stationZ = found.z;
    }
  };

  for (const cols of splitRows) {
    const rec = cols[0]?.toUpperCase();

    if (rec === 'D') {
      flushBlockAzimuth();
      stationBlockIdx += 1;
      if (cols[1]) {
        stationName = cols[1];
        applyStationFromCoord(stationName);
      }
      currentSessionId = `apa_st_${Date.now()}_${stationBlockIdx}`;
      const hiVal = parseFloat(cols[3] ?? '');
      if (Number.isFinite(hiVal)) stationHi = hiVal;
    } else if (rec === 'B01') {
      flushBlockAzimuth();
      stationBlockIdx += 1;
      if (cols[1]) {
        stationName = cols[1];
        applyStationFromCoord(stationName);
      }
      currentSessionId = `apa_st_${Date.now()}_${stationBlockIdx}`;
      const hiVal = parseFloat(cols[2] ?? '');
      if (Number.isFinite(hiVal)) stationHi = hiVal;
    } else if (rec === 'G') {
      // JSIMA APA coordinate row: G, name, X, Y, Z, code, Z
      const name = cols[1] || `APA-${parsed.length + 1}`;
      const c1 = parseFloat(cols[2] ?? '');
      const c2 = parseFloat(cols[3] ?? '');
      const z = cols[4] !== undefined && cols[4] !== '' ? parseFloat(cols[4]) : 0;
      if (Number.isNaN(c1) || Number.isNaN(c2)) continue;
      const px = (isYx ? c2 : c1) * scale;
      const py = (isYx ? c1 : c2) * scale;
      const pz = Number.isNaN(z) ? 0 : z;
      if (stationName && name === stationName) {
        stationX = px;
        stationY = py;
        stationZ = pz;
      }
      parsed.push({
        id: `apa_${Date.now()}_${parsed.length}`,
        name,
        x: px,
        y: py,
        z: pz,
        code: cols[5] && cols[5] !== 'Z' ? cols[5] : 'APA読込',
        type: stationName && name === stationName ? 'station' : defaultType,
        createdAt: now,
      });
    } else if (rec === 'F') {
      // JSIMA APA observation row: F, targetName, code, ht, faceTag, ha(DDD.MMSS), va(DDD.MMSS), sd, ...
      const targetName = cols[1] || `O-${parsedObs.length + 1}`;
      const endFlag = cols[12] || cols[cols.length - 1] || '';
      const code = cols[2] || (endFlag === 'L' ? '後視点' : 'APA観測');
      const htVal = parseFloat(cols[3] ?? '0');
      const ht = Number.isFinite(htVal) ? htVal : 0;
      const faceTag = (cols[4] || '').toLowerCase();
      const face: 1 | 2 =
        faceTag.startsWith('l') || faceTag === 'r2' || faceTag === '2' ? 2 : 1;
      const haDeg = packedDmsToDeg(cols[5] || '0');
      const vaDeg = packedDmsToDeg(cols[6] || '90');
      const sdVal = parseFloat(cols[7] ?? '0');
      const sd2Val = parseFloat(cols[8] ?? '');
      const hasJsimaTail =
        cols.length >= 12 &&
        (/^[01]{3}$/.test(cols[11] || '') || ['L', '#', 'V', 'X'].includes(endFlag));
      const haRad = (haDeg * Math.PI) / 180;
      const vaRad = (vaDeg * Math.PI) / 180;
      const effHaRad = face === 2 ? normalizeRad(haRad - Math.PI) : normalizeRad(haRad);
      const effVaRad = face === 2 ? normalizeRad(Math.PI * 2 - vaRad) : normalizeRad(vaRad);
      const sd1 = Number.isFinite(sdVal) ? sdVal : 0;
      const sd =
        hasJsimaTail && Number.isFinite(sd2Val) && sd2Val > 0 ? (sd1 + sd2Val) / 2 : sd1;
      const hdCol = !hasJsimaTail ? parseFloat(cols[8] ?? '') : NaN;
      const vdCol = !hasJsimaTail ? parseFloat(cols[9] ?? '') : NaN;
      const hd = Number.isFinite(hdCol) ? hdCol * scale : Math.abs(sd * Math.sin(effVaRad)) * scale;
      const vd = Number.isFinite(vdCol) ? vdCol : sd * Math.cos(effVaRad);

      if (endFlag === 'L' && currentBlockZeroOffRad === 0 && stationName) {
        const bsCoord = coordLookup.get(targetName);
        const stCoord = coordLookup.get(stationName);
        if (bsCoord && stCoord) {
          const inv = calcAzimuthAndDist(
            stCoord.x,
            stCoord.y,
            stCoord.z,
            bsCoord.x,
            bsCoord.y,
            bsCoord.z
          );
          if (inv.hd > 1e-4) {
            currentBlockZeroOffRad = normalizeRad(inv.azimuthRad - effHaRad);
          }
        }
      }

      const calcAz = normalizeRad(effHaRad + currentBlockZeroOffRad);
      const calcX = Number((stationX + hd * Math.cos(calcAz)).toFixed(4));
      const calcY = Number((stationY + hd * Math.sin(calcAz)).toFixed(4));
      const calcZ = Number((stationZ + stationHi + vd - ht).toFixed(4));

      currentBlockObsRefs.push({
        obsIdx: parsedObs.length,
        effHaRad,
        hd,
        stX: stationX,
        stY: stationY,
      });

      parsedObs.push({
        id: `apa_obs_${Date.now()}_${parsedObs.length}`,
        targetName,
        code,
        face,
        haRad,
        vaRad,
        sd,
        hd,
        vd,
        ht,
        x: calcX,
        y: calcY,
        z: calcZ,
        edmMode: 'STD',
        prismConstMm: 0,
        timestamp: now.slice(11, 19),
        stationSessionId: currentSessionId,
        stationName: stationName || undefined,
      });
    } else if (rec === 'A01') {
      if (cols.length < 5) continue;
      const name = cols[2] || `APA-${parsed.length + 1}`;
      const c1 = parseFloat(cols[3] ?? '');
      const c2 = parseFloat(cols[4] ?? '');
      const z = cols[5] !== undefined && cols[5] !== '' ? parseFloat(cols[5]) : 0;
      if (Number.isNaN(c1) || Number.isNaN(c2)) continue;
      parsed.push({
        id: `apa_${Date.now()}_${parsed.length}`,
        name,
        x: (isYx ? c2 : c1) * scale,
        y: (isYx ? c1 : c2) * scale,
        z: Number.isNaN(z) ? 0 : z,
        code: cols[6] || 'APA読込',
        type: defaultType,
        createdAt: now,
      });
    } else if (rec === 'O01') {
      if (cols.length >= 8) {
        const haDeg = packedDmsToDeg(cols[4] || '0');
        const vaDeg = packedDmsToDeg(cols[5] || '90');
        const sd = parseFloat(cols[6] || '0');
        const hd = parseFloat(cols[7] || '0');
        const vd = parseFloat(cols[8] || '0');
        const ht = parseFloat(cols[9] || '0');
        const haRad = (haDeg * Math.PI) / 180;
        const vaRad = (vaDeg * Math.PI) / 180;
        if (!Number.isNaN(hd) && hd > 0) {
          parsedObs.push({
            id: `apa_obs_${Date.now()}_${parsedObs.length}`,
            targetName: cols[2] || `O-${parsedObs.length + 1}`,
            code: cols[10] || 'APA観測',
            face: cols[3] === '2' ? 2 : 1,
            haRad,
            vaRad,
            sd: Number.isFinite(sd) ? sd : hd,
            hd,
            vd: Number.isFinite(vd) ? vd : 0,
            ht: Number.isFinite(ht) ? ht : 0,
            x: Number((hd * Math.cos(haRad)).toFixed(4)),
            y: Number((hd * Math.sin(haRad)).toFixed(4)),
            z: 0,
            edmMode: 'STD',
            prismConstMm: 0,
            timestamp: now.slice(11, 19),
            stationName: stationName || undefined,
          });
        }
      }
    }
  }
  flushBlockAzimuth();

  // If no G/A01 coordinate records were present, synthesize points from parsed F/O01 observations
  if (parsed.length === 0 && parsedObs.length > 0) {
    parsedObs.forEach((o, i) => {
      parsed.push({
        id: `apa_o_${Date.now()}_${i}`,
        name: o.targetName,
        x: o.x,
        y: o.y,
        z: o.z,
        code: o.code || 'APA観測仮座標',
        type: 'measured',
        createdAt: now,
      });
    });
  }

  return {
    points: parsed,
    observations: parsedObs,
    stationName: stationName || undefined,
  };
}

export function parseAPA(text: string, importCfg?: Partial<ImportSettings>): SurveyPoint[] {
  return parseAPAFull(text, importCfg).points;
}

export interface ExportMetaOptions {
  obsDate?: string;
  weather?: string;
  tempC?: number;
  pressureHpa?: number;
  ppm?: number;
}

export function exportToCSV(
  job: SurveyJob,
  options?: {pointIds?: string[]; coordOrder?: 'XY' | 'YX'} & ExportMetaOptions
): string {
  const targetPts = options?.pointIds?.length
    ? job.points.filter((p) => options.pointIds!.includes(p.id))
    : job.points;
  const isYx = options?.coordOrder === 'YX';
  const header = isYx
    ? '点名,Y(E),X(N),Z(H),コード,種別,備考,観測日,天候,気温(℃),気圧(hPa)'
    : '点名,X(N),Y(E),Z(H),コード,種別,備考,観測日,天候,気温(℃),気圧(hPa)';
  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';
  const obsDateStr = formatIsoDate(options?.obsDate ?? job.obsDate ?? job.createdAt);
  const safeWeather = (options?.weather ?? job.weather ?? '').replace(/,/g, ' ').trim();
  const tempStr =
    typeof options?.tempC === 'number' && Number.isFinite(options.tempC)
      ? options.tempC.toFixed(1)
      : '';
  const pressStr =
    typeof options?.pressureHpa === 'number' && Number.isFinite(options.pressureHpa)
      ? options.pressureHpa.toFixed(1)
      : '';
  const rows = targetPts.map((p) => {
    const safeName = p.name.replace(/,/g, ' ');
    const safeCode = (p.code || '').replace(/,/g, ' ');
    const safeNote = (p.note || '').replace(/,/g, ' ');
    const xStr = isRound ? fmtCoord(p.x, calc) : p.x.toFixed(4);
    const yStr = isRound ? fmtCoord(p.y, calc) : p.y.toFixed(4);
    const zStr = isRound ? fmtHeight(p.z, calc) : p.z.toFixed(4);
    const c1 = isYx ? yStr : xStr;
    const c2 = isYx ? xStr : yStr;
    return `${safeName},${c1},${c2},${zStr},${safeCode},${p.type},${safeNote},${obsDateStr},${safeWeather},${tempStr},${pressStr}`;
  });
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportObservationsToCSV(
  job: SurveyJob,
  options?: {stationNameFilter?: string; stationGroupKeys?: string[]} & ExportMetaOptions
): string {
  const header =
    '器械点,後視点,測点,コード,対回顔,水平角(DDD.MMSS),鉛直角(DDD.MMSS),斜距離(m),水平距離(m),高低差(m),HT(m),X,Y,Z,観測日,時刻,天候,気温(℃),気圧(hPa),PPM';
  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';
  const fallbackDate = formatIsoDate(options?.obsDate ?? job.obsDate ?? job.createdAt);
  const safeWeather = (options?.weather ?? job.weather ?? '').replace(/,/g, ' ').trim();
  const hasTemp = typeof options?.tempC === 'number' && Number.isFinite(options.tempC);
  const hasPress = typeof options?.pressureHpa === 'number' && Number.isFinite(options.pressureHpa);
  const tempStr = hasTemp ? options!.tempC!.toFixed(1) : '';
  const pressStr = hasPress ? options!.pressureHpa!.toFixed(1) : '';
  const ppmStr =
    typeof options?.ppm === 'number' && Number.isFinite(options.ppm)
      ? options.ppm.toFixed(1)
      : hasTemp && hasPress
      ? calcPPM(options!.tempC!, options!.pressureHpa!).toFixed(1)
      : '';
  const rows = collectApaObservationRows(job, options?.stationGroupKeys)
    .filter((o) =>
      options?.stationNameFilter ? (o.stationName || '') === options.stationNameFilter : true
    )
    .map((o) => {
      const stN = (o.stationName || '').replace(/,/g, ' ');
      const bsN = (o.backsightName || '').replace(/,/g, ' ');
      const sdStr = isRound ? fmtDist(o.sd, calc) : o.sd.toFixed(4);
      const hdStr = isRound ? fmtDist(o.hd, calc) : o.hd.toFixed(4);
      const vdStr = isRound ? fmtDist(o.vd, calc) : o.vd.toFixed(4);
      const htStr = isRound ? fmtHeight(o.ht, calc) : o.ht.toFixed(3);
      const xStr = isRound ? fmtCoord(o.x, calc) : o.x.toFixed(4);
      const yStr = isRound ? fmtCoord(o.y, calc) : o.y.toFixed(4);
      const zStr = isRound ? fmtHeight(o.z, calc) : o.z.toFixed(4);
      const {date: rowDate, time: rowTime} = extractDateAndTime(o.timestamp, fallbackDate);
      return `${stN},${bsN},${o.targetName},${o.code},F${o.face},${radToPackedDms(o.haRad)},${radToPackedDms(
        o.vaRad
      )},${sdStr},${hdStr},${vdStr},${htStr},${xStr},${yStr},${zStr},${rowDate},${rowTime},${safeWeather},${tempStr},${pressStr},${ppmStr}`;
    });
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function exportCrossSectionsToSIMA(job: SurveyJob): string {
  const sections = job.crossSections ?? [];
  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';
  const lines: string[] = [];
  lines.push(`G00,01,${job.name},`);
  lines.push(`Z00,縦横断データ,${sections.length},`);
  sections.forEach((sec, idx) => {
    const chStr = isRound ? fmtDist(sec.chainageM, calc) : sec.chainageM.toFixed(3);
    lines.push(`C00,${idx + 1},${sec.stationLabel},${chStr},`);
    const sorted = [...sec.samples].sort((a, b) => a.offsetM - b.offsetM);
    sorted.forEach((s, sIdx) => {
      const offStr = isRound ? fmtDist(s.offsetM, calc) : s.offsetM.toFixed(3);
      const zStr = isRound ? fmtHeight(s.elevationZ, calc) : s.elevationZ.toFixed(3);
      const xStr = isRound ? fmtCoord(s.x, calc) : s.x.toFixed(3);
      const yStr = isRound ? fmtCoord(s.y, calc) : s.y.toFixed(3);
      lines.push(
        `C01,${sIdx + 1},${s.pointName},${offStr},${zStr},${xStr},${yStr},${s.kind || ''},`
      );
    });
    lines.push('C99,');
  });
  lines.push('G99,');
  return lines.join('\r\n');
}

export function exportCrossSectionsToCSV(job: SurveyJob): string {
  const header = '種別,測点名,追加距離(m),構成点名,変化点種別,オフセット(m),標高Z(m),X,Y,備考';
  const calc = getActiveCalc();
  const isRound = calc.coordMode === 'round';
  const rows: string[] = [];
  for (const sec of job.crossSections ?? []) {
    const chStr = isRound ? fmtDist(sec.chainageM, calc) : sec.chainageM.toFixed(3);
    for (const s of sec.samples) {
      const offStr = isRound ? fmtDist(s.offsetM, calc) : s.offsetM.toFixed(3);
      const zStr = isRound ? fmtHeight(s.elevationZ, calc) : s.elevationZ.toFixed(3);
      const xStr = isRound ? fmtCoord(s.x, calc) : s.x.toFixed(4);
      const yStr = isRound ? fmtCoord(s.y, calc) : s.y.toFixed(4);
      rows.push(
        `${sec.mode},${sec.stationLabel},${chStr},${s.pointName},${s.kind || ''},${offStr},${zStr},${xStr},${yStr},${(s.note || '').replace(/,/g, ' ')}`
      );
    }
  }
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function parseCSV(text: string, importCfg?: Partial<ImportSettings>): SurveyPoint[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];

  const parsed: SurveyPoint[] = [];
  const now = new Date().toISOString();
  const isYx = importCfg?.coordOrder === 'YX';
  const scale = importCfg?.scaleFactor ?? 1.0;
  const skipFirst = importCfg?.skipHeader ?? false;
  const defaultType: PointType = importCfg?.defaultPointType ?? 'stakeout';

  const firstCols = lines[0].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const normCols = firstCols.map((h) => h.replace(/[\u3000\s_]+/g, '').toLowerCase());
  const headerDetected =
    normCols.some((h) => /[a-z\u3040-\u30ff\u4e00-\u9faf]/.test(h) && Number.isNaN(Number(h))) &&
    normCols.some((h) => h.includes('x') || h.includes('y') || h.includes('変換後'));

  let nameCol = 0;
  let xCol = -1;
  let yCol = -1;
  let zCol = -1;
  let codeCol = 4;
  let typeCol = 5;
  let noteCol = 6;
  let afterXCol = -1;
  let afterYCol = -1;
  let afterZCol = -1;

  if (headerDetected) {
    const findIdx = (fn: (h: string) => boolean) => normCols.findIndex(fn);
    const nIdx = findIdx((h) => h === '点名' || h === '名称' || h === 'name' || h === 'point');
    if (nIdx >= 0) nameCol = nIdx;
    afterXCol = findIdx((h) => h.includes('変換後') && (h.includes('x') || h.includes('北')));
    afterYCol = findIdx((h) => h.includes('変換後') && (h.includes('y') || h.includes('東')));
    afterZCol = findIdx(
      (h) =>
        h.includes('変換後') &&
        (h.includes('z') || h.includes('標高') || h.includes('地盤高') || h.includes('h'))
    );
    xCol = findIdx((h) => !h.includes('変換前') && !h.includes('変換後') && (h.startsWith('x') || h.includes('x座標')));
    yCol = findIdx((h) => !h.includes('変換前') && !h.includes('変換後') && (h.startsWith('y') || h.includes('y座標')));
    zCol = findIdx(
      (h) =>
        !h.includes('変換前') &&
        !h.includes('変換後') &&
        (h.startsWith('z') || h.includes('標高') || h.includes('地盤高'))
    );
    const cIdx = findIdx((h) => h.includes('コード') || h === 'code');
    if (cIdx >= 0) codeCol = cIdx;
    const tIdx = findIdx((h) => h.includes('種別') || h === 'type');
    if (tIdx >= 0) typeCol = tIdx;
    const noteIdx = findIdx((h) => h.includes('備考') || h === 'note');
    if (noteIdx >= 0) noteCol = noteIdx;
  }

  const startIdx = skipFirst || headerDetected ? 1 : 0;

  for (let i = startIdx; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 3) continue;
    const name = cols[nameCol] || `CSV-${i + 1}`;

    const aX = afterXCol >= 0 ? parseFloat(cols[afterXCol] ?? '') : NaN;
    const aY = afterYCol >= 0 ? parseFloat(cols[afterYCol] ?? '') : NaN;
    const hasAfterXY = !Number.isNaN(aX) && !Number.isNaN(aY);

    const rawC1 = parseFloat(cols[xCol >= 0 ? xCol : 1] ?? '');
    const rawC2 = parseFloat(cols[yCol >= 0 ? yCol : 2] ?? '');

    let x: number;
    let y: number;
    if (hasAfterXY) {
      x = aX * scale;
      y = aY * scale;
    } else {
      if (Number.isNaN(rawC1) || Number.isNaN(rawC2)) continue;
      x = (isYx ? rawC2 : rawC1) * scale;
      y = (isYx ? rawC1 : rawC2) * scale;
    }

    const aZ = afterZCol >= 0 ? parseFloat(cols[afterZCol] ?? '') : NaN;
    const baseZ = parseFloat(cols[zCol >= 0 ? zCol : 3] ?? '');
    const z = !Number.isNaN(aZ) ? aZ : !Number.isNaN(baseZ) ? baseZ : 0;

    const rawType = cols[typeCol] as PointType | undefined;
    const validTypes: PointType[] = [
      'control',
      'station',
      'backsight',
      'measured',
      'cross_section',
      'stakeout',
    ];
    const type: PointType = rawType && validTypes.includes(rawType) ? rawType : defaultType;

    const noteBase = cols[noteCol] || '';
    const note = hasAfterXY ? (noteBase ? `${noteBase} · 変換後座標` : '変換後座標') : noteBase;

    parsed.push({
      id: `csv_${Date.now()}_${i}`,
      name,
      x,
      y,
      z,
      code: cols[codeCol] || 'CSV読込',
      type,
      createdAt: now,
      note,
    });
  }
  return parsed;
}

export function triggerFileDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  void exportSurveyFile({
    filename,
    data: content,
    mime,
    fallbackOnError: true,
  });
}

export function createInitialJob(jobName = 'DEMO_画面一覧_v292', id = 'job_demo_sokurimo'): SurveyJob {
  const now = new Date().toISOString();
  const stationPt: SurveyPoint = {
    id: `${id}_t1`,
    name: 'T-1',
    x: -35420.125,
    y: -18240.48,
    z: 42.185,
    code: '基準点',
    type: 'station',
    createdAt: now,
    note: 'トラバー点1',
  };
  const bsPt: SurveyPoint = {
    id: `${id}_t2`,
    name: 'T-2',
    x: -35378.64,
    y: -18212.91,
    z: 42.94,
    code: '基準点',
    type: 'backsight',
    createdAt: now,
    note: '後視点 トラバー点2',
  };
  const ctrlPt3: SurveyPoint = {
    id: `${id}_t3`,
    name: 'T-3',
    x: -35445.82,
    y: -18195.15,
    z: 41.72,
    code: '基準点',
    type: 'control',
    createdAt: now,
    note: '補助基準点3',
  };

  const dx = bsPt.x - stationPt.x;
  const dy = bsPt.y - stationPt.y;
  let bsAz = Math.atan2(dy, dx);
  if (bsAz < 0) bsAz += Math.PI * 2;

  return {
    id,
    name: jobName,
    zone: 2,
    scaleFactor: 0.9999,
    createdAt: now,
    points: [
      stationPt,
      bsPt,
      ctrlPt3,
      {
        id: `${id}_so1`,
        name: 'No.1+10',
        x: -35398.5,
        y: -18254.2,
        z: 42.45,
        code: '中心線',
        type: 'stakeout',
        createdAt: now,
        note: '計画道路中心杭',
      },
      {
        id: `${id}_so2`,
        name: 'BC-1',
        x: -35389.2,
        y: -18268.8,
        z: 42.62,
        code: '中心線',
        type: 'stakeout',
        createdAt: now,
        note: '曲線始点',
      },
      {
        id: `${id}_so3`,
        name: 'K-101',
        x: -35404.75,
        y: -18276.45,
        z: 42.31,
        code: '境界',
        type: 'stakeout',
        createdAt: now,
        note: '用地境界杭',
      },
      {
        id: `${id}_m1`,
        name: 'P101',
        x: -35407.82,
        y: -18228.14,
        z: 42.365,
        code: '道路端',
        type: 'measured',
        createdAt: now,
      },
      {
        id: `${id}_m2`,
        name: 'P102',
        x: -35396.15,
        y: -18221.6,
        z: 42.512,
        code: '側溝',
        type: 'measured',
        createdAt: now,
      },
    ],
    lines: [
      {
        id: `${id}_line_center`,
        name: '計画中心線',
        style: 'center',
        pointIds: [`${id}_so1`, `${id}_so2`],
      },
      {
        id: `${id}_line_road`,
        name: '現況道路端',
        style: 'road',
        pointIds: [`${id}_m1`, `${id}_m2`],
      },
    ],
    observations: [],
    inspections: [],
    photos: [],
    mapOverlay: null,
    traverseHistory: [],
    tieHistory: [],
    stationHistory: [
      {
        sessionId: `${id}_st_init`,
        setupAt: now.slice(11, 19),
        isOriented: true,
        setupConfirmed: true,
        method: 'known_backsight',
        stationName: stationPt.name,
        stationX: stationPt.x,
        stationY: stationPt.y,
        stationZ: stationPt.z,
        hi: 0,
        hiUnset: true,
        backsightName: bsPt.name,
        backsightX: bsPt.x,
        backsightY: bsPt.y,
        backsightZ: bsPt.z,
        backsightAzimuthRad: bsAz,
        backsightZeroOffsetRad: 0,
        residuals: {
          dX: 0.002,
          dY: -0.001,
          dZ: 0.003,
          dHzSec: 2,
        },
      },
    ],
    station: {
      sessionId: `${id}_st_init`,
      setupAt: now.slice(11, 19),
      isOriented: true,
      setupConfirmed: true,
      method: 'known_backsight',
      stationName: stationPt.name,
      stationX: stationPt.x,
      stationY: stationPt.y,
      stationZ: stationPt.z,
      hi: 0,
      hiUnset: true,
      backsightName: bsPt.name,
      backsightX: bsPt.x,
      backsightY: bsPt.y,
      backsightZ: bsPt.z,
      backsightAzimuthRad: bsAz,
      backsightZeroOffsetRad: 0,
      residuals: {
        dX: 0.002,
        dY: -0.001,
        dZ: 0.003,
        dHzSec: 2,
      },
    },
  };
}

export function createEmptyJob(jobName: string, id: string, zone = 2): SurveyJob {
  return {
    id,
    name: jobName,
    zone,
    scaleFactor: 0.9999,
    createdAt: new Date().toISOString(),
    points: [],
    lines: [],
    observations: [],
    inspections: [],
    photos: [],
    mapOverlay: null,
    traverseHistory: [],
    tieHistory: [],
    memos: [],
    structures: [],
    rounds: [],
    crossSections: [],
    alignmentRoute: null,
    stationHistory: [],
    station: {
      isOriented: false,
      setupConfirmed: false,
      method: 'known_backsight',
      stationName: '',
      stationX: 0,
      stationY: 0,
      stationZ: 0,
      hi: 0,
      hiUnset: true,
      backsightName: '',
      backsightX: 0,
      backsightY: 0,
      backsightZ: 0,
      backsightAzimuthRad: 0,
      backsightZeroOffsetRad: 0,
    },
  };
}

export const HEIGHT_ALIGN_SAMPLE_JOB_ID = 'job_height_align_sample';

/**
 * Creates a ready-to-use 3-station sample job (T1 -> T2 -> T3) for testing
 * the sequential color-coded height alignment workflow:
 * - T1 (blue, base): reference elevation (offset 0.000m)
 * - T2 (orange): shifted +0.120m; shares D1, D2 with T1 (mean ΔZ = -0.120m, RMS 0.002m)
 * - T3 (violet): shifted -0.050m relative to aligned T1+T2; shares D3, D4 with T2 (mean ΔZ = +0.050m, RMS 0.002m)
 */
export function createHeightAlignSampleJob(
  id: string = HEIGHT_ALIGN_SAMPLE_JOB_ID
): SurveyJob {
  const now = new Date().toISOString();
  const baseTs = (minOffset: number) =>
    new Date(Date.now() - (60 - minOffset) * 60_000).toISOString();

  const stT1: StationSetup = {
    isOriented: true,
    setupConfirmed: true,
    sessionId: `${id}_st_t1`,
    method: 'known_backsight',
    stationName: 'T1',
    stationX: 8,
    stationY: 6,
    stationZ: 10.0,
    hi: 1.5,
    hiUnset: false,
    backsightName: 'BS1',
    backsightX: 0,
    backsightY: 6,
    backsightZ: 10.0,
    backsightAzimuthRad: Math.PI,
    backsightZeroOffsetRad: 0,
    setupAt: baseTs(0),
  };

  const stT2: StationSetup = {
    isOriented: true,
    setupConfirmed: true,
    sessionId: `${id}_st_t2`,
    method: 'known_backsight',
    stationName: 'T2',
    stationX: 24,
    stationY: 6,
    stationZ: 10.12, // +0.120m intentional offset vs T1
    hi: 1.5,
    hiUnset: false,
    backsightName: 'T1',
    backsightX: 8,
    backsightY: 6,
    backsightZ: 10.12,
    backsightAzimuthRad: Math.PI,
    backsightZeroOffsetRad: 0,
    setupAt: baseTs(20),
  };

  const stT3: StationSetup = {
    isOriented: true,
    setupConfirmed: true,
    sessionId: `${id}_st_t3`,
    method: 'known_backsight',
    stationName: 'T3',
    stationX: 39,
    stationY: 4,
    stationZ: 9.95, // -0.050m intentional offset vs aligned T1+T2
    hi: 1.5,
    hiUnset: false,
    backsightName: 'T2',
    backsightX: 24,
    backsightY: 6,
    backsightZ: 9.95,
    backsightAzimuthRad: Math.PI,
    backsightZeroOffsetRad: 0,
    setupAt: baseTs(40),
  };

  const rawItems: Array<{
    st: StationSetup;
    key: string;
    name: string;
    x: number;
    y: number;
    z: number;
    code: string;
    min: number;
  }> = [
    // T1 (Blue base)
    {st: stT1, key: 't1_1', name: '1', x: 0, y: 12, z: 10.0, code: '道路端', min: 2},
    {st: stT1, key: 't1_2', name: '2', x: 8, y: 14, z: 10.15, code: '縁石', min: 4},
    {st: stT1, key: 't1_3', name: '3', x: 5, y: 2, z: 10.42, code: '法肩', min: 6},
    {st: stT1, key: 't1_d1', name: 'D1', x: 15, y: 10, z: 10.2, code: 'ダブり点', min: 8},
    {st: stT1, key: 't1_d2', name: 'D2', x: 17, y: 2, z: 9.85, code: 'ダブり点', min: 10},

    // T2 (Orange, shifted +0.120m vs T1)
    {st: stT2, key: 't2_d1', name: 'D1', x: 15.004, y: 10.003, z: 10.318, code: 'ダブり点', min: 22},
    {st: stT2, key: 't2_d2', name: 'D2', x: 17.005, y: 1.997, z: 9.972, code: 'ダブり点', min: 24},
    {st: stT2, key: 't2_4', name: '4', x: 24, y: 13, z: 10.1, code: '側溝', min: 26},
    {st: stT2, key: 't2_5', name: '5', x: 27, y: 3, z: 10.35, code: '地盤', min: 28},
    {st: stT2, key: 't2_d3', name: 'D3', x: 32, y: 9, z: 10.52, code: 'ダブり点', min: 30},
    {st: stT2, key: 't2_d4', name: 'D4', x: 33, y: 1, z: 10.07, code: 'ダブり点', min: 32},

    // T3 (Violet, shifted -0.050m vs aligned T1+T2)
    {st: stT3, key: 't3_d3', name: 'D3', x: 32.003, y: 8.998, z: 10.348, code: 'ダブり点', min: 42},
    {st: stT3, key: 't3_d4', name: 'D4', x: 32.997, y: 1.004, z: 9.902, code: 'ダブり点', min: 44},
    {st: stT3, key: 't3_6', name: '6', x: 42, y: 11, z: 10.2, code: '法尻', min: 46},
    {st: stT3, key: 't3_7', name: '7', x: 45, y: 3, z: 9.88, code: '官民界', min: 48},
    {st: stT3, key: 't3_8', name: '8', x: 40, y: -2, z: 10.1, code: '地盤', min: 50},
  ];

  const points: SurveyPoint[] = [
    {
      id: `${id}_pt_st1`,
      name: 'T1',
      x: stT1.stationX,
      y: stT1.stationY,
      z: stT1.stationZ,
      code: '器械点',
      type: 'station',
      createdAt: baseTs(0),
      stationSessionId: stT1.sessionId,
      stationName: 'T1',
      note: '基準器械点（青・補正0）',
    },
    {
      id: `${id}_pt_st2`,
      name: 'T2',
      x: stT2.stationX,
      y: stT2.stationY,
      z: stT2.stationZ,
      code: '器械点',
      type: 'station',
      createdAt: baseTs(20),
      stationSessionId: stT2.sessionId,
      stationName: 'T2',
      note: '2番目器械点（オレンジ・+0.120mズレ）',
    },
    {
      id: `${id}_pt_st3`,
      name: 'T3',
      x: stT3.stationX,
      y: stT3.stationY,
      z: stT3.stationZ,
      code: '器械点',
      type: 'station',
      createdAt: baseTs(40),
      stationSessionId: stT3.sessionId,
      stationName: 'T3',
      note: '3番目器械点（紫・-0.050mズレ）',
    },
  ];

  const observations = rawItems.map((item) => {
    const ptId = `${id}_pt_${item.key}`;
    const dx = item.x - item.st.stationX;
    const dy = item.y - item.st.stationY;
    const hd = Math.hypot(dx, dy);
    const vd = item.z - item.st.stationZ; // with hi=ht=1.500 they cancel
    const sd = Math.hypot(hd, vd);
    let haRad = Math.atan2(dy, dx);
    if (haRad < 0) haRad += Math.PI * 2;
    const vaRad = Math.atan2(hd, vd);
    const ts = baseTs(item.min);

    points.push({
      id: ptId,
      name: item.name,
      x: item.x,
      y: item.y,
      z: item.z,
      code: item.code,
      type: 'measured',
      createdAt: ts,
      stationSessionId: item.st.sessionId,
      stationName: item.st.stationName,
    });

    return {
      id: `${id}_obs_${item.key}`,
      targetName: item.name,
      code: item.code,
      face: 1 as const,
      haRad,
      vaRad,
      sd,
      hd,
      vd,
      ht: 1.5,
      htUnset: false,
      x: item.x,
      y: item.y,
      z: item.z,
      edmMode: 'STD' as const,
      prismConstMm: 0,
      pointId: ptId,
      stationSessionId: item.st.sessionId,
      stationName: item.st.stationName,
      backsightName: item.st.backsightName,
      source: 'sample_height_align',
      timestamp: ts,
    };
  });

  return {
    id,
    name: '高さ揃えサンプル (T1・T2・T3)',
    zone: 9,
    scaleFactor: 1.0,
    createdAt: now,
    points,
    lines: [],
    observations,
    inspections: [],
    photos: [],
    mapOverlay: null,
    traverseHistory: [],
    tieHistory: [],
    memos: [],
    structures: [],
    rounds: [],
    crossSections: [],
    alignmentRoute: null,
    hiddenPointIds: [],
    station: stT3,
    stationHistory: [stT1, stT2, stT3],
  };
}

