import { useState } from 'react';
import { api } from '../../api/client';
import type { PolygonAnnotation } from '../../api/types';
import { useViewerStore } from '../../store/useViewerStore';
import { CLASS_IDS, classDisplayName, classFromLabel, colorForClass, textColorForClass } from './colorByClass';
import { trackIdFor } from './trackIds';
import './PolygonList.css';

const SOURCE_COLOR: Record<PolygonAnnotation['source'], string> = {
  manual: '#3dd6a8',
  model: '#f2b84b',
};

function swatchColor(p: PolygonAnnotation): string {
  const classId = classFromLabel(p.label);
  return classId !== null ? colorForClass(classId) : SOURCE_COLOR[p.source];
}

function sortKey(p: PolygonAnnotation): number {
  const n = Number(p.label);
  return Number.isNaN(n) ? p.id + 1e9 : n;
}

export function PolygonList() {
  const polygons = useViewerStore((s) => s.polygons);
  const selectedPolygonId = useViewerStore((s) => s.selectedPolygonId);
  const selectPolygon = useViewerStore((s) => s.selectPolygon);
  const upsertPolygon = useViewerStore((s) => s.upsertPolygon);
  const removePolygon = useViewerStore((s) => s.removePolygon);
  const pushAction = useViewerStore((s) => s.pushAction);
  const frameIndex = useViewerStore((s) => s.frameIndex);
  const seriesTracking = useViewerStore((s) => s.seriesTracking);


  const [editingId, setEditingId] = useState<number | null>(null);
  const [editValue, setEditValue] = useState('');

  const sorted = [...polygons].sort((a, b) => sortKey(a) - sortKey(b));
  const classCounts = new Map<number, number>();
  let unclassifiedCount = 0;
  for (const p of polygons) {
    const c = classFromLabel(p.label);
    if (c === null) unclassifiedCount++;
    else classCounts.set(c, (classCounts.get(c) ?? 0) + 1);
  }
  const classes = Array.from(classCounts.keys()).sort((a, b) => a - b);

  function handleSelect(p: PolygonAnnotation) {
    selectPolygon(p.id);
  }

  function startEditing(p: PolygonAnnotation) {
    setEditingId(p.id);
    setEditValue(p.label);
  }

  async function commitEdit(p: PolygonAnnotation) {
    setEditingId(null);
    if (editValue === p.label) return;
    const updated = await api.updatePolygon(p.id, { label: editValue });
    upsertPolygon(updated);
    pushAction({
      type: 'update',
      id: p.id,
      before: { points: p.points, label: p.label },
      after: { points: updated.points, label: updated.label },
    });
  }

  async function handleDelete(p: PolygonAnnotation, e: React.MouseEvent) {
    e.stopPropagation();
    await api.deletePolygon(p.id);
    removePolygon(p.id);
    pushAction({ type: 'delete', polygon: p });
  }

  async function handleChangeType(p: PolygonAnnotation, newClassId: number) {
    if (classFromLabel(p.label) === newClassId) return;
    // Let the backend assign the new label (same collision-free scheme as
    // creating a polygon) -- recomputing `newClassId*1000 + instance`
    // here would reuse the old instance number under the new class, which
    // can already belong to a different object there.
    const updated = await api.updatePolygon(p.id, { classId: newClassId });
    upsertPolygon(updated);
    pushAction({
      type: 'update',
      id: p.id,
      before: { points: p.points, label: p.label },
      after: { points: updated.points, label: updated.label },
    });
  }

  return (
    <div className="polygon-list">
      <div className="polygon-list-header">
        Polygons <span className="polygon-list-count">{polygons.length}</span>
      </div>
      {(classes.length > 0 || unclassifiedCount > 0) && (
        <div className="polygon-class-legend">
          {classes.map((c) => (
            <span key={c} className="polygon-class-legend-item">
              <span className="polygon-swatch" style={{ background: colorForClass(c) }} />
              {classDisplayName(c)}
              <span className="polygon-list-count">{classCounts.get(c)}</span>
            </span>
          ))}
          {unclassifiedCount > 0 && (
            <span className="polygon-class-legend-item">
              <span className="polygon-swatch" style={{ background: SOURCE_COLOR.manual }} />
              untyped
              <span className="polygon-list-count">{unclassifiedCount}</span>
            </span>
          )}
        </div>
      )}
      <ul className="polygon-list-items">
        {sorted.map((p) => (
          <li
            key={p.id}
            className={p.id === selectedPolygonId ? 'selected' : ''}
            onClick={() => handleSelect(p)}
          >
            <select
              className="polygon-type-select"
              style={{
                backgroundColor: swatchColor(p),
                color: classFromLabel(p.label) !== null ? textColorForClass(classFromLabel(p.label)!) : undefined,
              }}
              value={classFromLabel(p.label) ?? ''}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => handleChangeType(p, Number(e.target.value))}
              title="Change type"
            >
              {classFromLabel(p.label) === null && (
                <option value="" disabled>
                  type…
                </option>
              )}
              {CLASS_IDS.map((id) => (
                <option key={id} value={id}>
                  {classDisplayName(id)}
                </option>
              ))}
            </select>
            {editingId === p.id ? (
              <input
                autoFocus
                className="polygon-label-input"
                value={editValue}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setEditValue(e.target.value)}
                onBlur={() => commitEdit(p)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') setEditingId(null);
                }}
              />
            ) : (
              <span
                className="polygon-label"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  startEditing(p);
                }}
                title="Double-click to rename"
              >
                {p.label || `#${p.id}`}
              </span>
            )}
            {trackIdFor(seriesTracking, frameIndex, p) !== undefined && (
              <span className="polygon-track-badge" title="Stable track id (from computed tracking)">
                track {trackIdFor(seriesTracking, frameIndex, p)}
              </span>
            )}
            <button
              className="polygon-delete-btn"
              onClick={(e) => handleDelete(p, e)}
              title="Delete polygon"
            >
              ×
            </button>
          </li>
        ))}
        {polygons.length === 0 && <li className="polygon-list-empty">No polygons on this frame</li>}
      </ul>
    </div>
  );
}
