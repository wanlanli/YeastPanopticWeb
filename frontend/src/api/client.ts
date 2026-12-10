import type {
  FeatureTablePage,
  FramePrediction,
  FramePredictResult,
  FrameMeasureResult,
  MeasurementRegion,
  PolygonAnnotation,
  Project,
  QuantificationDataset,
  SegmentSettings,
  Series,
  SeriesTrackingMap,
  ImportMaskResult,
  TrackingTree,
  TsneResult,
  User,
} from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: init?.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`${res.status} ${res.statusText}: ${text}`);
  }
  if (res.status === 204) return undefined as T;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    return res.json() as Promise<T>;
  }
  return undefined as T;
}

/** Like `request`, but over XMLHttpRequest instead of fetch so upload
 * progress (fetch has no portable way to observe this) can be reported --
 * for a large/slow upload (e.g. a big multi-frame TIFF), so the UI can
 * show real progress instead of just sitting there looking frozen. */
function requestWithProgress<T>(path: string, body: FormData, onProgress: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(`${xhr.status} ${xhr.statusText}: ${xhr.responseText || xhr.statusText}`));
        return;
      }
      try {
        resolve(xhr.responseText ? (JSON.parse(xhr.responseText) as T) : (undefined as T));
      } catch (err) {
        reject(err);
      }
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(body);
  });
}

function segmentSettingsToParams(settings?: SegmentSettings): URLSearchParams {
  const params = new URLSearchParams();
  if (settings) {
    params.set('score_threshold', String(settings.scoreThreshold));
    params.set('instance_threshold', String(settings.instanceThreshold));
    params.set('area_threshold', String(settings.areaThreshold));
    params.set('hole_area_threshold', String(settings.holeAreaThreshold));
    params.set('keep_border', String(settings.keepBorderCells));
  }
  return params;
}

export const api = {
  // Auth
  me: () => request<{ user: User | null }>('/api/auth/me'),
  register: (email: string, password: string) =>
    request<User>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  login: (email: string, password: string) =>
    request<User>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Projects
  listProjects: () => request<Project[]>('/api/projects'),
  createProject: (name: string) =>
    request<Project>('/api/projects', { method: 'POST', body: JSON.stringify({ name }) }),
  getProject: (id: number) => request<Project>(`/api/projects/${id}`),
  deleteProject: (id: number) => request<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),

  // Series
  listSeries: (projectId: number) =>
    request<Series[]>(`/api/series?project_id=${projectId}`),
  getSeries: (id: number) => request<Series>(`/api/series/${id}`),
  deleteSeries: (id: number) => request<{ ok: boolean }>(`/api/series/${id}`, { method: 'DELETE' }),
  registerSeriesPath: (projectId: number, name: string, path: string) =>
    request<Series>('/api/series/register-path', {
      method: 'POST',
      body: JSON.stringify({ project_id: projectId, name, path }),
    }),
  uploadSeries: (
    projectId: number,
    name: string,
    files: FileList | File[],
    onProgress?: (fraction: number) => void,
  ) => {
    const form = new FormData();
    form.append('project_id', String(projectId));
    form.append('name', name);
    Array.from(files).forEach((f) => form.append('files', f));
    if (!onProgress) {
      return request<Series>('/api/series/upload', { method: 'POST', body: form });
    }
    return requestWithProgress<Series>('/api/series/upload', form, onProgress);
  },
  frameUrl: (seriesId: number, frameIndex: number, vmin?: number, vmax?: number, channel?: number) => {
    const params = new URLSearchParams();
    if (vmin !== undefined) params.set('vmin', String(vmin));
    if (vmax !== undefined) params.set('vmax', String(vmax));
    if (channel !== undefined) params.set('channel', String(channel));
    const qs = params.toString();
    return `/api/series/${seriesId}/frame/${frameIndex}${qs ? `?${qs}` : ''}`;
  },
  setSeriesChannel: (seriesId: number, dicChannelIndex: number) =>
    request<Series>(`/api/series/${seriesId}/channel`, {
      method: 'PATCH',
      body: JSON.stringify({ dic_channel_index: dicChannelIndex }),
    }),
  getSeriesTracking: (seriesId: number) =>
    request<SeriesTrackingMap>(`/api/series/${seriesId}/tracking`),
  getFrameNames: (seriesId: number) =>
    request<{ names: string[] | null }>(`/api/series/${seriesId}/frame-names`),
  measureFrame: (seriesId: number, frameIndex: number, pixelSize = 1) =>
    request<FrameMeasureResult>(
      `/api/series/${seriesId}/frame/${frameIndex}/measure?pixel_size=${pixelSize}`,
    ),
  frameMaskUrl: (seriesId: number, frameIndex: number) =>
    `/api/series/${seriesId}/frame/${frameIndex}/mask`,
  seriesMaskUrl: (seriesId: number, tracked = false) =>
    `/api/series/${seriesId}/mask${tracked ? '?tracked=true' : ''}`,

  // Annotations
  listPolygons: (seriesId: number, frameIndex: number) =>
    request<PolygonAnnotation[]>(`/api/series/${seriesId}/frame/${frameIndex}/polygons`),
  /** `classId` (preferred for any brand-new object) lets the backend pick
   * the next unused `1000*classId + instance` label itself, scanned across
   * the whole series -- never colliding with an existing object on another
   * frame, unlike computing it client-side from just the current frame's
   * polygons. Pass an explicit `label` instead only when the caller already
   * knows the exact label it wants (e.g. nothing left that needs this --
   * kept for backward compatibility). */
  createPolygon: (
    seriesId: number,
    frameIndex: number,
    points: [number, number][],
    source: 'manual' | 'model' = 'manual',
    labelOrClassId: { label: string } | { classId: number } = { label: '' },
  ) =>
    request<PolygonAnnotation>(`/api/series/${seriesId}/frame/${frameIndex}/polygons`, {
      method: 'POST',
      body: JSON.stringify({
        points,
        source,
        label: 'label' in labelOrClassId ? labelOrClassId.label : '',
        class_id: 'classId' in labelOrClassId ? labelOrClassId.classId : undefined,
      }),
    }),
  updatePolygon: (
    polygonId: number,
    updates: { points?: [number, number][]; label?: string; classId?: number },
  ) =>
    request<PolygonAnnotation>(`/api/series/polygons/${polygonId}`, {
      method: 'PUT',
      body: JSON.stringify({
        points: updates.points,
        label: updates.label,
        class_id: updates.classId,
      }),
    }),
  deletePolygon: (polygonId: number) =>
    request<{ ok: boolean }>(`/api/series/polygons/${polygonId}`, { method: 'DELETE' }),
  deleteFramePolygons: (seriesId: number, frameIndex: number) =>
    request<{ deleted: number }>(`/api/series/${seriesId}/frame/${frameIndex}/polygons`, {
      method: 'DELETE',
    }),
  deleteSeriesPolygons: (seriesId: number) =>
    request<{ deleted: number }>(`/api/series/${seriesId}/polygons`, { method: 'DELETE' }),
  predictPoint: (
    seriesId: number,
    frameIndex: number,
    points: { x: number; y: number; label: 0 | 1 }[],
  ) =>
    request<{ polygons: [number, number][][] }>(
      `/api/series/${seriesId}/frame/${frameIndex}/predict-point`,
      { method: 'POST', body: JSON.stringify({ points }) },
    ),
  /** Runs the model once and returns a *preview* -- never writes to the
   * database. See refineFrame (cheap re-threshold of this result) and
   * acceptPredictions (commits a preview, from either call, as polygons). */
  predictFrame: (seriesId: number, frameIndex: number, settings?: SegmentSettings, signal?: AbortSignal) => {
    const params = segmentSettingsToParams(settings);
    const qs = params.toString();
    return request<FramePredictResult>(
      `/api/series/${seriesId}/frame/${frameIndex}/predict-frame${qs ? `?${qs}` : ''}`,
      { method: 'POST', signal },
    );
  },
  /** Cheaply recomputes predictFrame's result for new settings -- no model
   * rerun as long as the active model supports it (falls back server-side
   * otherwise). Also never writes to the database. */
  refineFrame: (
    seriesId: number,
    frameIndex: number,
    resultId: string,
    settings: SegmentSettings,
    signal?: AbortSignal,
  ) => {
    const qs = segmentSettingsToParams(settings).toString();
    return request<FramePredictResult>(
      `/api/series/${seriesId}/frame/${frameIndex}/refine-frame/${resultId}${qs ? `?${qs}` : ''}`,
      { signal },
    );
  },
  /** Commits a predictFrame/refineFrame preview: one Polygon per prediction,
   * plus a provenance record of which settings produced them. */
  acceptPredictions: (
    seriesId: number,
    frameIndex: number,
    resultId: string | null,
    predictions: FramePrediction[],
    settings: SegmentSettings,
  ) =>
    request<PolygonAnnotation[]>(`/api/series/${seriesId}/frame/${frameIndex}/predict-frame/accept`, {
      method: 'POST',
      body: JSON.stringify({
        result_id: resultId,
        predictions,
        score_threshold: settings.scoreThreshold,
        instance_threshold: settings.instanceThreshold,
        area_threshold: settings.areaThreshold,
        hole_area_threshold: settings.holeAreaThreshold,
        keep_border: settings.keepBorderCells,
      }),
    }),
  /** Uploads one or more existing label-mask images/stacks and imports each
   * matched frame's objects as polygons (replacing that frame's current
   * polygons) -- the inverse of frameMaskUrl/seriesMaskUrl. See
   * app.api.annotations.import_mask for how mask files are matched to
   * frames and skipped when they can't be interpreted. */
  importMask: (seriesId: number, files: FileList | File[]) => {
    const form = new FormData();
    Array.from(files).forEach((f) => form.append('files', f));
    return request<ImportMaskResult>(`/api/series/${seriesId}/import-mask`, {
      method: 'POST',
      body: form,
    });
  },

  // Quantification
  listDatasets: (projectId: number) =>
    request<QuantificationDataset[]>(`/api/quantification?project_id=${projectId}`),
  uploadDataset: (
    projectId: number,
    name: string,
    kind: 'features' | 'tracking',
    file: File,
    seriesId?: number,
  ) => {
    const form = new FormData();
    form.append('project_id', String(projectId));
    form.append('name', name);
    form.append('kind', kind);
    if (seriesId !== undefined) form.append('series_id', String(seriesId));
    form.append('file', file);
    return request<QuantificationDataset>('/api/quantification/upload', {
      method: 'POST',
      body: form,
    });
  },
  getFeatures: (datasetId: number, offset = 0, limit = 200, sortBy?: string, ascending = true) => {
    const params = new URLSearchParams({ offset: String(offset), limit: String(limit), ascending: String(ascending) });
    if (sortBy) params.set('sort_by', sortBy);
    return request<FeatureTablePage>(`/api/quantification/${datasetId}/features?${params}`);
  },
  getTracking: (datasetId: number) =>
    request<TrackingTree>(`/api/quantification/${datasetId}/tracking`),
  getTsne: (datasetId: number, perplexity = 30, colorBy?: string) => {
    const params = new URLSearchParams({ perplexity: String(perplexity) });
    if (colorBy) params.set('color_by', colorBy);
    return request<TsneResult>(`/api/quantification/${datasetId}/tsne?${params}`);
  },
  datasetDownloadUrl: (datasetId: number) => `/api/quantification/${datasetId}/download`,
  computeQuantification: (seriesId: number, fillGaps = false, pixelSize = 1) =>
    request<QuantificationDataset[]>('/api/quantification/compute', {
      method: 'POST',
      body: JSON.stringify({ series_id: seriesId, fill_gaps: fillGaps, pixel_size: pixelSize }),
    }),
  /** One channel's intensity over the selected sub-region of every cell on
   * every frame -- whole area (one row per cell) or outline/centerline (one
   * row per cell PER FRAME, one column per sampled point -- an intensity
   * profile) -- plus an opt-in selection of geometry columns merged on. By
   * default each row is one frame's own instance of a cell; pass
   * `track: true` to link "cell" across frames instead (via CellMate's
   * tracker + CellNetwork), with `align` (membrane/skeleton only)
   * controlling whether each frame's points are reoriented/resampled so
   * point N is the same physical location on the cell across time, and
   * `radius` (membrane/skeleton only) controlling whether each point is
   * read as the single nearest pixel (0, default) or the mean over a disk
   * (a steadier signal) -- a physical distance in the same unit as
   * `pixelSize`, not pixels, converted internally. */
  measureRegionIntensity: (
    seriesId: number,
    channelIndex: number,
    region: MeasurementRegion,
    geometryFeatures: string[] = [],
    pixelSize = 1,
    options: { track?: boolean; align?: boolean; radius?: number } = {},
  ) =>
    request<QuantificationDataset[]>('/api/quantification/measure', {
      method: 'POST',
      body: JSON.stringify({
        series_id: seriesId,
        channel_index: channelIndex,
        region,
        geometry_features: geometryFeatures,
        pixel_size: pixelSize,
        track: options.track ?? false,
        align: options.align ?? true,
        radius: options.radius ?? 0,
      }),
    }),
};
