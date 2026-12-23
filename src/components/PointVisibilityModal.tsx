import React, {useMemo, useState} from 'react';
import {Check, ChevronDown, ChevronUp, Eye, EyeOff, Filter, Map as MapIcon, MapPin, Search, X} from 'lucide-react';
import {SurveyLine, SurveyPoint} from '../types/survey';
import {
  buildPointPrefixGroups,
  extractPointPrefix,
  isHashNamedPoint,
  isSimaImportedPoint,
  matchPointPrefixStrict,
  NUMERIC_ONLY_PREFIX_KEY,
} from '../utils/pointVisibility';
import {fmtCoord} from '../utils/rounding';

interface PointVisibilityModalProps {
  points: SurveyPoint[];
  lines?: SurveyLine[];
  hiddenPointIds: string[];
  showHashPoints?: boolean;
  coordDecimals?: 3 | 4;
  initialScope?: 'all' | 'sima';
  onApply: (nextHiddenIds: string[], nextShowHashPoints: boolean) => void;
  onApplyAndOpenMap?: (nextHiddenIds: string[], nextShowHashPoints: boolean) => void;
  onClose: () => void;
}

interface LotGroup {
  key: string;
  name: string;
  isSimaOrBoundary: boolean;
  pointIds: string[];
  visibleCount: number;
}

export const PointVisibilityModal: React.FC<PointVisibilityModalProps> = ({
  points,
  lines = [],
  hiddenPointIds,
  showHashPoints = false,
  initialScope,
  onApply,
  onApplyAndOpenMap,
  onClose,
}) => {
  const simaCount = useMemo(
    () => points.filter((p) => isSimaImportedPoint(p)).length,
    [points]
  );
  const hashPointCount = useMemo(
    () => points.filter((p) => isHashNamedPoint(p)).length,
    [points]
  );

  const [scope, setScope] = useState<'all' | 'sima'>(
    initialScope ?? (simaCount > 0 ? 'sima' : 'all')
  );
  const [chipActionMode, setChipActionMode] = useState<'toggle' | 'solo'>('toggle');
  const [lotSectionOpen, setLotSectionOpen] = useState(true);
  const [prefixSectionOpen, setPrefixSectionOpen] = useState(true);
  const [prefixInputOpen, setPrefixInputOpen] = useState(false);
  const [prefixQuery, setPrefixQuery] = useState('');
  const [lotQuery, setLotQuery] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'visible' | 'hidden'>('all');
  const [draftShowHashPoints, setDraftShowHashPoints] = useState<boolean>(showHashPoints);
  const [draftHiddenIds, setDraftHiddenIds] = useState<string[]>(() => {
    const valid = new Set(points.map((p) => p.id));
    return hiddenPointIds.filter((id) => valid.has(id));
  });

  const draftHiddenSet = useMemo(() => new Set(draftHiddenIds), [draftHiddenIds]);
  const isPointHiddenInDraft = (pt: SurveyPoint) =>
    draftHiddenSet.has(pt.id) || (!draftShowHashPoints && isHashNamedPoint(pt));

  const effectiveScope = scope === 'sima' && simaCount > 0 ? 'sima' : 'all';

  const scopedPoints = useMemo(
    () =>
      effectiveScope === 'sima'
        ? points.filter((p) => isSimaImportedPoint(p))
        : points,
    [effectiveScope, points]
  );

  const scopedPointIdSet = useMemo(
    () => new Set(scopedPoints.map((p) => p.id)),
    [scopedPoints]
  );

  const prefixGroups = useMemo(
    () => buildPointPrefixGroups(scopedPoints, draftHiddenSet),
    [scopedPoints, draftHiddenSet]
  );

  const {lotGroups, pointLotNamesMap} = useMemo(() => {
    const groups: LotGroup[] = [];
    const lotNamesByPt = new Map<string, string[]>();

    for (const ln of lines) {
      const uniqueCornerIds = Array.from(new Set(ln.pointIds)).filter((id) =>
        scopedPointIdSet.has(id)
      );
      if (uniqueCornerIds.length === 0) continue;
      const visibleCount = uniqueCornerIds.filter((id) => !draftHiddenSet.has(id)).length;
      const isSimaOrBoundary = ln.id.startsWith('sim_ln_') || ln.style === 'boundary';
      groups.push({
        key: ln.id,
        name: ln.name || ln.id,
        isSimaOrBoundary,
        pointIds: uniqueCornerIds,
        visibleCount,
      });
      for (const pid of uniqueCornerIds) {
        const existing = lotNamesByPt.get(pid);
        if (existing) {
          if (!existing.includes(ln.name)) existing.push(ln.name);
        } else if (ln.name) {
          lotNamesByPt.set(pid, [ln.name]);
        }
      }
    }

    groups.sort((a, b) => {
      if (a.isSimaOrBoundary !== b.isSimaOrBoundary) {
        return a.isSimaOrBoundary ? -1 : 1;
      }
      return a.name.localeCompare(b.name, 'ja', {numeric: true});
    });

    return {lotGroups: groups, pointLotNamesMap: lotNamesByPt};
  }, [lines, scopedPointIdSet, draftHiddenSet]);

  const lotMatched = useMemo(() => {
    const tokens = lotQuery
      .split(/[\s,、]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (tokens.length === 0) return {groups: [] as LotGroup[], pointIds: [] as string[]};
    const matchedGroups = lotGroups.filter((g) => {
      const lower = g.name.toLowerCase();
      return tokens.some((tok) => lower === tok || lower.includes(tok));
    });
    const ptSet = new Set<string>();
    matchedGroups.forEach((g) => g.pointIds.forEach((id) => ptSet.add(id)));
    return {groups: matchedGroups, pointIds: Array.from(ptSet)};
  }, [lotQuery, lotGroups]);

  const prefixMatchedIds = useMemo(() => {
    const q = prefixQuery.trim();
    if (!q) return [];
    return scopedPoints
      .filter((p) => matchPointPrefixStrict(p.name, q))
      .map((p) => p.id);
  }, [prefixQuery, scopedPoints]);

  const filteredListPoints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedPoints.filter((p) => {
      const isHidden = draftHiddenSet.has(p.id);
      if (stateFilter === 'visible' && isHidden) return false;
      if (stateFilter === 'hidden' && !isHidden) return false;
      if (q) {
        const lotNames = pointLotNamesMap.get(p.id) ?? [];
        return (
          p.name.toLowerCase().includes(q) ||
          p.code.toLowerCase().includes(q) ||
          (p.note || '').toLowerCase().includes(q) ||
          lotNames.some((ln) => ln.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [scopedPoints, draftHiddenSet, stateFilter, searchQuery, pointLotNamesMap]);

  const setIdsVisibility = (ids: string[], visible: boolean) => {
    const idSet = new Set(ids);
    setDraftHiddenIds((prev) => {
      const next = new Set(prev);
      if (visible) {
        idSet.forEach((id) => next.delete(id));
      } else {
        idSet.forEach((id) => next.add(id));
      }
      return Array.from(next);
    });
  };

  const hideLotsPreservingSharedVisibleLots = (targetLotKeys: Set<string>, candidateIds: string[]) => {
    const protectedIds = new Set<string>();
    for (const grp of lotGroups) {
      if (targetLotKeys.has(grp.key)) continue;
      const isOtherLotActive = grp.pointIds.every((id) => !draftHiddenSet.has(id));
      if (isOtherLotActive) {
        grp.pointIds.forEach((id) => protectedIds.add(id));
      }
    }
    const idsToHide = candidateIds.filter((id) => !protectedIds.has(id));
    if (idsToHide.length > 0) {
      setIdsVisibility(idsToHide, false);
    }
  };

  const soloShowIdsInScope = (ids: string[]) => {
    const keepSet = new Set(ids);
    setDraftHiddenIds((prev) => {
      const next = new Set(prev);
      for (const pt of scopedPoints) {
        if (keepSet.has(pt.id)) {
          next.delete(pt.id);
        } else {
          next.add(pt.id);
        }
      }
      return Array.from(next);
    });
  };

  const handlePrefixChipClick = (groupKey: string, groupIds: string[], visibleCount: number) => {
    if (chipActionMode === 'solo') {
      soloShowIdsInScope(groupIds);
      return;
    }
    const shouldShow = visibleCount < groupIds.length;
    setIdsVisibility(groupIds, shouldShow);
  };

  const handleLotChipClick = (grp: LotGroup) => {
    if (chipActionMode === 'solo') {
      soloShowIdsInScope(grp.pointIds);
      return;
    }
    const shouldShow = grp.visibleCount < grp.pointIds.length;
    if (shouldShow) {
      setIdsVisibility(grp.pointIds, true);
    } else {
      hideLotsPreservingSharedVisibleLots(new Set([grp.key]), grp.pointIds);
    }
  };

  const togglePointId = (id: string) => {
    setDraftHiddenIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const invertFilteredList = () => {
    setDraftHiddenIds((prev) => {
      const next = new Set(prev);
      for (const p of filteredListPoints) {
        if (next.has(p.id)) next.delete(p.id);
        else next.add(p.id);
      }
      return Array.from(next);
    });
  };

  const totalVisibleCount = points.filter((p) => !isPointHiddenInDraft(p)).length;
  const scopedVisibleCount = scopedPoints.filter((p) => !isPointHiddenInDraft(p)).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-1.5 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[94dvh] rounded-2xl bg-white text-slate-950 border-2 border-[#EAB308] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-[#FEF9C3] via-[#FFFDF2] to-white border-b border-amber-300 px-3 py-2 sm:px-3.5 sm:py-2.5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Filter className="w-4 h-4 text-[#B45309] shrink-0" />
            <div className="min-w-0">
              <div className="font-extrabold text-[13px] sm:text-sm text-slate-950 truncate">
                図面・一覧の表示点を選択
              </div>
              <div className="text-[10px] sm:text-[10.5px] font-bold text-slate-600 truncate">
                接頭辞・地番（画地）・個別の点で表示/非表示を切替
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="min-w-[30px] min-h-[30px] sm:min-w-[34px] sm:min-h-[34px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-amber-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scope, Tag Tap Mode & Summary Strip */}
        <div className="bg-slate-100 border-b border-slate-200 px-2.5 py-1.5 sm:px-3 sm:py-2 flex flex-wrap items-center justify-between gap-1.5 shrink-0 text-[11px]">
          <div className="flex items-center gap-1">
            {simaCount > 0 && (
              <button
                type="button"
                onClick={() => setScope('sima')}
                className={`min-h-[26px] sm:min-h-[30px] px-2 rounded-md border font-bold text-[10px] sm:text-[11px] ${
                  effectiveScope === 'sima'
                    ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                    : 'bg-white border-slate-300 text-slate-700'
                }`}
              >
                SIMAのみ ({simaCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`min-h-[26px] sm:min-h-[30px] px-2 rounded-md border font-bold text-[10px] sm:text-[11px] ${
                effectiveScope === 'all'
                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                  : 'bg-white border-slate-300 text-slate-700'
              }`}
            >
              すべて ({points.length})
            </button>
            {hashPointCount > 0 && (
              <button
                type="button"
                aria-pressed={draftShowHashPoints}
                onClick={() => setDraftShowHashPoints((v) => !v)}
                className={`min-h-[26px] sm:min-h-[30px] px-2 rounded-md border font-bold text-[10px] sm:text-[11px] inline-flex items-center gap-1 ${
                  draftShowHashPoints
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                {draftShowHashPoints ? (
                  <Eye className="w-3 h-3 shrink-0" />
                ) : (
                  <EyeOff className="w-3 h-3 shrink-0" />
                )}
                <span>#点 ({hashPointCount})</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5 ml-auto">
            <div className="inline-flex items-center rounded-md border border-slate-300 bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setChipActionMode('toggle')}
                className={`min-h-[24px] px-1.5 sm:px-2 text-[9.5px] sm:text-[10.5px] font-bold ${
                  chipActionMode === 'toggle'
                    ? 'bg-slate-900 text-[#FEF08A]'
                    : 'text-slate-600'
                }`}
              >
                ON/OFF
              </button>
              <button
                type="button"
                onClick={() => setChipActionMode('solo')}
                className={`min-h-[24px] px-1.5 sm:px-2 text-[9.5px] sm:text-[10.5px] font-bold border-l border-slate-300 ${
                  chipActionMode === 'solo'
                    ? 'bg-slate-900 text-[#FEF08A]'
                    : 'text-slate-600'
                }`}
              >
                これだけ
              </button>
            </div>
            <div className="font-mono text-[10.5px] sm:text-[11px] font-bold text-slate-700 whitespace-nowrap">
              表示 <span className="text-[#92400E]">{scopedVisibleCount}</span>/{scopedPoints.length}
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-2 sm:p-3 space-y-2 sm:space-y-2.5 text-xs">
          {effectiveScope === 'sima' && points.length > simaCount && (
            <div className="px-2 py-1 rounded-md bg-sky-50 border border-sky-200 text-sky-900 text-[10px] sm:text-[11px] font-bold">
              ※ 器械点・観測点などSIMA以外の {points.length - simaCount}点は表示状態を維持します
            </div>
          )}

          {/* 地番・画地 Filter Section */}
          {lotGroups.length > 0 && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-2 sm:p-2.5 space-y-1.5">
              <button
                type="button"
                onClick={() => setLotSectionOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-left"
              >
                <span className="font-extrabold text-[11px] sm:text-xs text-sky-950 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                  <span>地番・画地から選択 ({lotGroups.length}件)</span>
                </span>
                {lotSectionOpen ? (
                  <ChevronUp className="w-4 h-4 text-sky-800 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-sky-800 shrink-0" />
                )}
              </button>

              {lotSectionOpen && (
                <>
                  <div className="flex flex-col sm:flex-row gap-1.5">
                    <input
                      type="text"
                      value={lotQuery}
                      onChange={(e) => setLotQuery(e.target.value)}
                      placeholder="地番名で指定 (例: 105-2, 105-3)"
                      className="flex-1 h-8 px-2 rounded-lg border border-sky-300 bg-white text-slate-900 font-bold text-[11px] sm:text-xs placeholder:font-normal placeholder:text-slate-400"
                    />
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="px-1.5 py-0.5 rounded bg-white border border-sky-200 font-mono text-[10px] font-bold text-slate-700">
                        {lotMatched.groups.length}筆({lotMatched.pointIds.length}点)
                      </span>
                      <button
                        type="button"
                        disabled={lotMatched.pointIds.length === 0}
                        onClick={() => soloShowIdsInScope(lotMatched.pointIds)}
                        className="min-h-[28px] px-2 rounded-md bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[10.5px] disabled:opacity-45 whitespace-nowrap"
                      >
                        これだけ
                      </button>
                      <button
                        type="button"
                        disabled={lotMatched.pointIds.length === 0}
                        onClick={() => setIdsVisibility(lotMatched.pointIds, true)}
                        className="min-h-[28px] px-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10.5px] disabled:opacity-45 whitespace-nowrap"
                      >
                        表示
                      </button>
                      <button
                        type="button"
                        disabled={lotMatched.pointIds.length === 0}
                        onClick={() =>
                          hideLotsPreservingSharedVisibleLots(
                            new Set(lotMatched.groups.map((g) => g.key)),
                            lotMatched.pointIds
                          )
                        }
                        className="min-h-[28px] px-2 rounded-md bg-slate-700 hover:bg-slate-800 text-white font-bold text-[10.5px] disabled:opacity-45 whitespace-nowrap"
                      >
                        非表示
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1 sm:gap-1.5 max-h-[96px] sm:max-h-[124px] overflow-y-auto pt-0.5">
                    {lotGroups.map((grp) => {
                      const allVisible = grp.visibleCount === grp.pointIds.length;
                      const partialVisible = grp.visibleCount > 0 && grp.visibleCount < grp.pointIds.length;
                      return (
                        <button
                          key={grp.key}
                          type="button"
                          onClick={() => handleLotChipClick(grp)}
                          className={`min-h-[24px] sm:min-h-[28px] px-1.5 sm:px-2 py-0.5 rounded-md border text-[10px] sm:text-[11px] font-bold inline-flex items-center gap-1 leading-tight transition-colors ${
                            allVisible
                              ? 'bg-sky-600 border-sky-700 text-white font-extrabold'
                              : partialVisible
                              ? 'bg-sky-100 border-sky-400 text-sky-950'
                              : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {allVisible ? (
                            <Eye className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                          ) : partialVisible ? (
                            <Check className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                          ) : (
                            <EyeOff className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                          )}
                          <span className="truncate max-w-[110px] sm:max-w-[160px]">{grp.name}</span>
                          <span className="text-[9px] sm:text-[10px] font-mono opacity-80">
                            {grp.visibleCount}/{grp.pointIds.length}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[9.5px] sm:text-[10px] font-bold text-sky-900/80">
                    ※ 他の表示中地番と共有する境界点は表示が維持されます
                  </div>
                </>
              )}
            </div>
          )}

          {/* Prefix Quick Chips */}
          <div className="rounded-xl border border-amber-200 bg-[#FEFCE8] p-2 sm:p-2.5 space-y-1.5">
            <button
              type="button"
              onClick={() => setPrefixSectionOpen((v) => !v)}
              className="w-full flex items-center justify-between gap-2 text-left"
            >
              <span className="font-extrabold text-[11px] sm:text-xs text-[#92400E]">
                接頭辞タグから一括選択 ({prefixGroups.length}種)
              </span>
              {prefixSectionOpen ? (
                <ChevronUp className="w-4 h-4 text-[#92400E] shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#92400E] shrink-0" />
              )}
            </button>

            {prefixSectionOpen && (
              <>
                {prefixGroups.length === 0 ? (
                  <div className="text-slate-500 text-[11px]">対象の点データがありません</div>
                ) : (
                  <div className="flex flex-wrap gap-1 sm:gap-1.5 max-h-[96px] sm:max-h-[124px] overflow-y-auto">
                    {prefixGroups.map((grp) => {
                      const allVisible = grp.visibleCount === grp.points.length;
                      const partialVisible = grp.visibleCount > 0 && grp.visibleCount < grp.points.length;
                      const ids = grp.points.map((p) => p.id);
                      return (
                        <button
                          key={grp.key}
                          type="button"
                          onClick={() => handlePrefixChipClick(grp.key, ids, grp.visibleCount)}
                          className={`min-h-[24px] sm:min-h-[28px] px-1.5 sm:px-2 py-0.5 rounded-md border text-[10px] sm:text-[11px] font-bold inline-flex items-center gap-1 leading-tight transition-colors ${
                            allVisible
                              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                              : partialVisible
                              ? 'bg-amber-100 border-amber-400 text-amber-950'
                              : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {allVisible ? (
                            <Eye className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                          ) : partialVisible ? (
                            <Check className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                          ) : (
                            <EyeOff className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                          )}
                          <span className="font-mono">
                            {grp.key === NUMERIC_ONLY_PREFIX_KEY ? grp.label : `${grp.label}*`}
                          </span>
                          <span className="text-[9px] sm:text-[10px] font-mono opacity-80">
                            {grp.visibleCount}/{grp.points.length}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-1 pt-1 border-t border-amber-200/80">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setIdsVisibility(scopedPoints.map((p) => p.id), true)}
                      className="min-h-[24px] sm:min-h-[26px] px-2 rounded bg-white hover:bg-amber-50 border border-amber-300 text-[#92400E] text-[10px] sm:text-[10.5px] font-bold"
                    >
                      すべて表示
                    </button>
                    <button
                      type="button"
                      onClick={() => setIdsVisibility(scopedPoints.map((p) => p.id), false)}
                      className="min-h-[24px] sm:min-h-[26px] px-2 rounded bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[10px] sm:text-[10.5px] font-bold"
                    >
                      すべて非表示
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPrefixInputOpen((v) => !v)}
                    className="min-h-[24px] px-1.5 rounded text-[10px] font-bold text-[#92400E] hover:bg-amber-100 inline-flex items-center gap-0.5"
                  >
                    <span>文字指定</span>
                    {prefixInputOpen ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                </div>

                {prefixInputOpen && (
                  <div className="pt-1.5 border-t border-amber-200/80 space-y-1.5">
                    <div className="text-[9.5px] sm:text-[10px] font-bold text-slate-600">
                      厳密一致で接頭辞指定 (例: 「G」指定時は「GT」除外、カンマ区切り可)
                    </div>
                    <div className="flex flex-col sm:flex-row gap-1.5">
                      <input
                        type="text"
                        value={prefixQuery}
                        onChange={(e) => setPrefixQuery(e.target.value)}
                        placeholder="例: G, K"
                        className="flex-1 h-8 px-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono font-bold text-[11px] sm:text-xs placeholder:font-sans placeholder:font-normal placeholder:text-slate-400"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px] font-bold text-slate-700">
                          {prefixMatchedIds.length}点
                        </span>
                        <button
                          type="button"
                          disabled={prefixMatchedIds.length === 0}
                          onClick={() => soloShowIdsInScope(prefixMatchedIds)}
                          className="min-h-[28px] px-2 rounded-md bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[10.5px] disabled:opacity-45 whitespace-nowrap"
                        >
                          これだけ
                        </button>
                        <button
                          type="button"
                          disabled={prefixMatchedIds.length === 0}
                          onClick={() => setIdsVisibility(prefixMatchedIds, true)}
                          className="min-h-[28px] px-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10.5px] disabled:opacity-45 whitespace-nowrap"
                        >
                          表示
                        </button>
                        <button
                          type="button"
                          disabled={prefixMatchedIds.length === 0}
                          onClick={() => setIdsVisibility(prefixMatchedIds, false)}
                          className="min-h-[28px] px-2 rounded-md bg-slate-700 hover:bg-slate-800 text-white font-bold text-[10.5px] disabled:opacity-45 whitespace-nowrap"
                        >
                          非表示
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Individual Point Checklist */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative flex-1 min-w-[140px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="点名・地番・コードで絞込"
                  className="w-full h-8 pl-7 pr-2 rounded-lg border border-slate-300 bg-white text-[11px] sm:text-xs"
                />
              </div>
              <div className="flex items-center gap-1">
                {(
                  [
                    {id: 'all', label: 'すべて'},
                    {id: 'visible', label: '表示中'},
                    {id: 'hidden', label: '非表示'},
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStateFilter(st.id)}
                    className={`min-h-[26px] sm:min-h-[28px] px-2 rounded-md border text-[10px] sm:text-[10.5px] font-bold ${
                      stateFilter === st.id
                        ? 'bg-slate-900 border-slate-950 text-[#FEF08A]'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px]">
              <span className="font-bold text-slate-600">
                個別選択 ({filteredListPoints.length}点)
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={filteredListPoints.length === 0}
                  onClick={() => setIdsVisibility(filteredListPoints.map((p) => p.id), true)}
                  className="min-h-[24px] px-1.5 sm:px-2 rounded border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-700 disabled:opacity-45"
                >
                  表示中全ON
                </button>
                <button
                  type="button"
                  disabled={filteredListPoints.length === 0}
                  onClick={() => setIdsVisibility(filteredListPoints.map((p) => p.id), false)}
                  className="min-h-[24px] px-1.5 sm:px-2 rounded border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-700 disabled:opacity-45"
                >
                  全OFF
                </button>
                <button
                  type="button"
                  disabled={filteredListPoints.length === 0}
                  onClick={invertFilteredList}
                  className="min-h-[24px] px-1.5 sm:px-2 rounded border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-700 disabled:opacity-45"
                >
                  反転
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 divide-y divide-slate-200 max-h-[36dvh] sm:max-h-[280px] overflow-y-auto bg-white">
              {filteredListPoints.length === 0 ? (
                <div className="p-4 text-center text-slate-500">該当する点はありません</div>
              ) : (
                filteredListPoints.map((pt) => {
                  const isHiddenByHash = !draftShowHashPoints && isHashNamedPoint(pt);
                  const isVisible = !draftHiddenSet.has(pt.id) && !isHiddenByHash;
                  const pfx = extractPointPrefix(pt.name);
                  const lotNames = pointLotNamesMap.get(pt.id) ?? [];
                  const shownLots = lotNames.slice(0, 2);
                  const extraLotCount = lotNames.length - shownLots.length;
                  return (
                    <label
                      key={pt.id}
                      className={`px-2 py-1.5 sm:px-2.5 sm:py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isVisible ? 'bg-white hover:bg-amber-50/40' : 'bg-slate-50/80 opacity-65 hover:opacity-90'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={isVisible}
                          onChange={() => togglePointId(pt.id)}
                          className="w-4 h-4 accent-[#CA8A04] shrink-0 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="font-mono font-extrabold text-[11.5px] sm:text-xs text-slate-900">
                              {pt.name}
                            </span>
                            {pfx && (
                              <span className="px-1 py-[1px] rounded bg-amber-50 border border-amber-200 font-mono text-[9px] sm:text-[10px] leading-tight font-bold text-[#92400E]">
                                {pfx}
                              </span>
                            )}
                            {shownLots.map((ln) => (
                              <span
                                key={ln}
                                className="px-1 py-[1px] rounded bg-sky-50 border border-sky-200 text-[9px] sm:text-[10px] leading-tight font-bold text-sky-900 truncate max-w-[82px] sm:max-w-[130px]"
                              >
                                {ln}
                              </span>
                            ))}
                            {extraLotCount > 0 && (
                              <span className="px-1 py-[1px] rounded bg-sky-50 border border-sky-200 text-[9px] leading-tight font-bold text-sky-800">
                                +{extraLotCount}
                              </span>
                            )}
                            {effectiveScope === 'all' && isSimaImportedPoint(pt) && (
                              <span className="px-1 py-[1px] rounded bg-slate-100 border border-slate-200 text-[9px] sm:text-[10px] leading-tight font-bold text-slate-700">
                                SIMA
                              </span>
                            )}
                            {pt.code && pt.code !== 'SIMA読込' && (
                              <span className="text-[9.5px] sm:text-[10.5px] text-slate-500 truncate max-w-[100px]">
                                {pt.code}
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[9.5px] sm:text-[10.5px] text-slate-500 tabular-nums">
                            X {fmtCoord(pt.x)} · Y {fmtCoord(pt.y)}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9.5px] sm:text-[10px] font-bold shrink-0 ${
                          isVisible
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {isVisible ? '表示' : isHiddenByHash ? '#非表示' : '非表示'}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="bg-slate-50 border-t border-slate-200 px-3 py-2 sm:px-3.5 sm:py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] sm:text-xs font-bold text-slate-700 font-mono">
            全体表示: <span className="text-[#92400E]">{totalVisibleCount}</span> / {points.length}点
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {draftHiddenIds.length > 0 && (
              <button
                type="button"
                onClick={() => setDraftHiddenIds([])}
                className="min-h-[34px] sm:min-h-[38px] px-2 sm:px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold text-[11px] sm:text-xs"
              >
                全表示に戻す
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[34px] sm:min-h-[38px] px-2.5 sm:px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold text-[11px] sm:text-xs"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={() => {
                onApply(draftHiddenIds, draftShowHashPoints);
                onClose();
              }}
              className="min-h-[34px] sm:min-h-[38px] px-3 sm:px-3.5 rounded-lg bg-white hover:bg-amber-50 border border-[#CA8A04] text-[#92400E] font-extrabold text-[11px] sm:text-xs"
            >
              この表示を適用
            </button>
            {onApplyAndOpenMap && (
              <button
                type="button"
                onClick={() => {
                  onApplyAndOpenMap(draftHiddenIds, draftShowHashPoints);
                  onClose();
                }}
                className="min-h-[34px] sm:min-h-[38px] px-3 sm:px-4 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] sm:text-xs inline-flex items-center gap-1"
              >
                <MapIcon className="w-3.5 h-3.5 shrink-0" />
                <span>図面で確認</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
