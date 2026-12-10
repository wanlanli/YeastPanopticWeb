import { create } from 'zustand';
import type { FramePrediction, PolygonAnnotation, SegmentSettings, Series, SeriesTrackingMap } from '../api/types';

export type RightPanelTab = 'labels' | 'tracking' | 'quantification';

/** Defaults match panoptic_service's own built-in defaults. */
export const DEFAULT_SEGMENT_SETTINGS: SegmentSettings = {
  scoreThreshold: 0.1,
  instanceThreshold: 0.6,
  areaThreshold: 300,
  holeAreaThreshold: 1000,
  keepBorderCells: false,
};

/** A pending (not yet persisted) Auto-Segment Frame result -- see Toolbar's
 * handleAutoSegment/handleAcceptPrediction/handleDiscardPrediction. Changing
 * segmentSettings while this is set re-renders this preview via a cheap
 * refine call instead of re-running the model; nothing here is a Polygon
 * until the user explicitly accepts it. */
export interface FramePredictionPreview {
  seriesId: number;
  frameIndex: number;
  resultId: string | null;
  predictions: FramePrediction[];
}

export type Tool = 'select' | 'draw' | 'point-prompt';

export type PolygonAction =
  | { type: 'create'; polygon: PolygonAnnotation }
  | { type: 'createMany'; polygons: PolygonAnnotation[] }
  | {
      type: 'update';
      id: number;
      before: { points: [number, number][]; label: string };
      after: { points: [number, number][]; label: string };
    }
  | { type: 'delete'; polygon: PolygonAnnotation }
  | { type: 'deleteMany'; polygons: PolygonAnnotation[] };

interface ViewerState {
  series: Series | null;
  frameIndex: number;
  /** which imaging channel is currently displayed (view-only; segmentation
   * always uses series.dic_channel_index regardless of this) */
  viewChannel: number;
  vmin: number | null;
  vmax: number | null;
  tool: Tool;
  polygons: PolygonAnnotation[];
  selectedPolygonId: number | null;
  /** True only when `selectedPolygonId` was set by a deliberate click/tap
   * on the polygon (or picking it from the list), not by the Select
   * tool's hover-to-select. Switching to Point Prompt only carries the
   * selection over as a refine target (see useDraftActions.refineTarget)
   * when this is true -- otherwise a polygon the mouse merely passed over
   * on its way to the toolbar would silently become the refine target
   * instead of Point Prompt creating a new polygon, its default. */
  selectedPolygonExplicit: boolean;
  isPlaying: boolean;

  /** points clicked so far for a new polygon (draw tool) -- lifted out of
   * ImageCanvas so the Toolbar's Save button can finish it too */
  draftPoints: [number, number][];
  /** accumulated SAM point-prompt clicks, and the live mask preview they produced */
  promptPoints: { x: number; y: number; label: 0 | 1 }[];
  promptPreview: [number, number][] | null;
  /** class new point-prompt polygons are labeled with (ignored when refining
   * an existing selected polygon -- that keeps its own label) */
  promptClassId: number;

  history: PolygonAction[];
  future: PolygonAction[];
  /** timestamp of the last successful persist (create/update/delete, via
   * the button, Ctrl+S, or auto-save) -- drives the "Saved" confirmation,
   * since most edits (drag a vertex, a cut, a type change) already persist
   * immediately with nothing left to explicitly "Save" */
  lastSavedAt: number | null;
  /** bumped to ask the canvas to re-fit the image to the window, centered,
   * at its initial zoom -- see ContrastControls' "Fit to Window" button */
  resetViewToken: number;

  /** which right-panel tab is showing: the polygon/label list, or the
   * tracking lineage tree (movies only -- see RightPanel) */
  rightPanelTab: RightPanelTab;
  /** the current series' latest computed tracking (frame -> original label
   * -> stable track id), fetched non-destructively -- polygon labels
   * themselves are never rewritten. Null until fetched / if none exists. */
  seriesTracking: SeriesTrackingMap | null;
  /** original filename per frame, for folder/upload series (one file per
   * frame); null for multipage_tiff series or before fetched. */
  frameNames: string[] | null;
  /** overlay each polygon's stable track id on the canvas -- see
   * RightPanel's Tracking tab toggle; session-scoped, off by default */
  showTrackIds: boolean;
  /** render saved polygons/masks on the canvas at all -- lets you glance at
   * the raw image underneath without deleting anything; session-scoped, on
   * by default */
  showMasks: boolean;
  /** user-adjustable auto-segment filtering settings, session-scoped (not
   * reset when switching series/frames) -- see Toolbar's Advanced Settings */
  segmentSettings: SegmentSettings;
  /** pending Auto-Segment Frame result, awaiting Accept/Discard -- see
   * FramePredictionPreview. Null when there's nothing to preview. */
  framePredictionPreview: FramePredictionPreview | null;

  setSeries: (series: Series | null) => void;
  setFrameIndex: (index: number) => void;
  setViewChannel: (channel: number) => void;
  setContrast: (vmin: number | null, vmax: number | null) => void;
  setTool: (tool: Tool) => void;
  setPolygons: (polygons: PolygonAnnotation[]) => void;
  upsertPolygon: (polygon: PolygonAnnotation) => void;
  removePolygon: (id: number) => void;
  setSelectedPolygonId: (id: number | null) => void;
  /** Selects a polygon the user deliberately clicked (not just hovered) --
   * see `selectedPolygonExplicit`. */
  setSelectedPolygonIdExplicit: (id: number) => void;
  /** select a polygon and switch to the select/edit tool in one atomic update */
  selectPolygon: (id: number) => void;
  setIsPlaying: (playing: boolean) => void;

  setDraftPoints: (points: [number, number][]) => void;
  setPromptPoints: (points: { x: number; y: number; label: 0 | 1 }[]) => void;
  setPromptPreview: (preview: [number, number][] | null) => void;
  setPromptClassId: (classId: number) => void;
  clearDrafts: () => void;

  pushAction: (action: PolygonAction) => void;
  popUndo: () => PolygonAction | undefined;
  popRedo: () => PolygonAction | undefined;
  replaceTopFuture: (action: PolygonAction) => void;
  replaceTopHistory: (action: PolygonAction) => void;
  clearHistory: () => void;
  markSaved: () => void;
  requestResetView: () => void;
  setRightPanelTab: (tab: RightPanelTab) => void;
  setSeriesTracking: (tracking: SeriesTrackingMap | null) => void;
  setFrameNames: (names: string[] | null) => void;
  toggleShowTrackIds: () => void;
  toggleShowMasks: () => void;
  setSegmentSettings: (settings: Partial<SegmentSettings>) => void;
  setFramePredictionPreview: (preview: FramePredictionPreview | null) => void;
}

export const useViewerStore = create<ViewerState>((set, get) => ({
  series: null,
  frameIndex: 0,
  viewChannel: 0,
  vmin: null,
  vmax: null,
  tool: 'select',
  polygons: [],
  selectedPolygonId: null,
  selectedPolygonExplicit: false,
  isPlaying: false,

  draftPoints: [],
  promptPoints: [],
  promptPreview: null,
  promptClassId: 1, // default: class 1 (cell)

  history: [],
  future: [],
  lastSavedAt: null,
  resetViewToken: 0,
  rightPanelTab: 'labels',
  seriesTracking: null,
  frameNames: null,
  showTrackIds: false,
  showMasks: true,
  segmentSettings: DEFAULT_SEGMENT_SETTINGS,
  framePredictionPreview: null,

  setSeries: (series) =>
    set({
      series,
      frameIndex: 0,
      viewChannel: series?.dic_channel_index ?? 0,
      polygons: [],
      selectedPolygonId: null,
      selectedPolygonExplicit: false,
      history: [],
      future: [],
      seriesTracking: null,
      rightPanelTab: 'labels',
      frameNames: null,
      framePredictionPreview: null,
    }),
  setFrameIndex: (frameIndex) =>
    set((state) => ({
      frameIndex: state.series
        ? Math.max(0, Math.min(frameIndex, state.series.frame_count - 1))
        : frameIndex,
      selectedPolygonId: null,
      selectedPolygonExplicit: false,
      history: [],
      future: [],
      framePredictionPreview: null,
    })),
  setViewChannel: (viewChannel) => set({ viewChannel }),
  setContrast: (vmin, vmax) => set({ vmin, vmax }),
  setTool: (tool) =>
    set((state) => {
      // Entering point-prompt keeps a *deliberately* (click/tap/list)
      // selected polygon -- it becomes the refine target (its shape gets
      // replaced on finish instead of creating a new polygon). A polygon
      // only hover-selected (Select tool's "hover to select") does NOT
      // carry over, so merely passing the mouse over a cell on the way to
      // the toolbar never turns Point Prompt's default -- create a new
      // polygon -- into an accidental refine. Any other tool clears it.
      const keepSelection = tool === 'point-prompt' && state.selectedPolygonExplicit;
      return {
        tool,
        selectedPolygonId: keepSelection ? state.selectedPolygonId : null,
        selectedPolygonExplicit: keepSelection ? state.selectedPolygonExplicit : false,
      };
    }),
  setPolygons: (polygons) => set({ polygons }),
  upsertPolygon: (polygon) =>
    set((state) => {
      const idx = state.polygons.findIndex((p) => p.id === polygon.id);
      if (idx === -1) return { polygons: [...state.polygons, polygon] };
      const next = [...state.polygons];
      next[idx] = polygon;
      return { polygons: next };
    }),
  removePolygon: (id) =>
    set((state) => ({
      polygons: state.polygons.filter((p) => p.id !== id),
      selectedPolygonId: state.selectedPolygonId === id ? null : state.selectedPolygonId,
      selectedPolygonExplicit: state.selectedPolygonId === id ? false : state.selectedPolygonExplicit,
    })),
  // Hover-select (and other non-deliberate selection) -- never eligible as
  // a Point Prompt refine target, see setTool.
  setSelectedPolygonId: (selectedPolygonId) => set({ selectedPolygonId, selectedPolygonExplicit: false }),
  setSelectedPolygonIdExplicit: (id) => set({ selectedPolygonId: id, selectedPolygonExplicit: true }),
  selectPolygon: (id) => set({ tool: 'select', selectedPolygonId: id, selectedPolygonExplicit: true }),
  setIsPlaying: (isPlaying) => set({ isPlaying }),

  setDraftPoints: (draftPoints) => set({ draftPoints }),
  setPromptPoints: (promptPoints) => set({ promptPoints }),
  setPromptPreview: (promptPreview) => set({ promptPreview }),
  setPromptClassId: (promptClassId) => set({ promptClassId }),
  clearDrafts: () => set({ draftPoints: [], promptPoints: [], promptPreview: null }),

  pushAction: (action) =>
    set((state) => ({ history: [...state.history, action], future: [], lastSavedAt: Date.now() })),
  popUndo: () => {
    const { history } = get();
    if (history.length === 0) return undefined;
    const action = history[history.length - 1];
    set((state) => ({ history: state.history.slice(0, -1), future: [...state.future, action] }));
    return action;
  },
  popRedo: () => {
    const { future } = get();
    if (future.length === 0) return undefined;
    const action = future[future.length - 1];
    set((state) => ({ future: state.future.slice(0, -1), history: [...state.history, action] }));
    return action;
  },
  replaceTopFuture: (action) => set((state) => ({ future: [...state.future.slice(0, -1), action] })),
  replaceTopHistory: (action) => set((state) => ({ history: [...state.history.slice(0, -1), action] })),
  clearHistory: () => set({ history: [], future: [] }),
  markSaved: () => set({ lastSavedAt: Date.now() }),
  requestResetView: () => set((state) => ({ resetViewToken: state.resetViewToken + 1 })),
  setRightPanelTab: (rightPanelTab) => set({ rightPanelTab }),
  setSeriesTracking: (seriesTracking) => set({ seriesTracking }),
  setFrameNames: (frameNames) => set({ frameNames }),
  toggleShowTrackIds: () => set((s) => ({ showTrackIds: !s.showTrackIds })),
  toggleShowMasks: () => set((s) => ({ showMasks: !s.showMasks })),
  setSegmentSettings: (partial) =>
    set((state) => ({ segmentSettings: { ...state.segmentSettings, ...partial } })),
  setFramePredictionPreview: (framePredictionPreview) => set({ framePredictionPreview }),
}));
