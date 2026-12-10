import { beforeEach, describe, expect, it } from 'vitest';
import type { PolygonAnnotation } from '../api/types';
import { useViewerStore } from './useViewerStore';

const initialState = useViewerStore.getState();

beforeEach(() => {
  useViewerStore.setState(initialState, true);
});

function polygon(id: number, label = '1001'): PolygonAnnotation {
  return {
    id,
    series_id: 1,
    frame_index: 0,
    points: [[0, 0], [1, 0], [1, 1]],
    label,
    source: 'manual',
    updated_at: new Date().toISOString(),
  };
}

describe('setTool / Point Prompt refine-target selection', () => {
  it('does NOT carry a merely hover-selected polygon into Point Prompt', () => {
    // Select tool's hover-to-select uses the plain (non-explicit) setter
    useViewerStore.getState().setSelectedPolygonId(42);
    useViewerStore.getState().setTool('point-prompt');

    const state = useViewerStore.getState();
    expect(state.selectedPolygonId).toBeNull();
    expect(state.selectedPolygonExplicit).toBe(false);
  });

  it('DOES carry a deliberately clicked polygon into Point Prompt as the refine target', () => {
    useViewerStore.getState().setSelectedPolygonIdExplicit(42);
    useViewerStore.getState().setTool('point-prompt');

    const state = useViewerStore.getState();
    expect(state.selectedPolygonId).toBe(42);
    expect(state.selectedPolygonExplicit).toBe(true);
  });

  it('picking a polygon from the list (selectPolygon) also counts as explicit', () => {
    useViewerStore.getState().selectPolygon(7);
    useViewerStore.getState().setTool('point-prompt');
    expect(useViewerStore.getState().selectedPolygonId).toBe(7);
  });

  it('clears the selection when switching to any tool other than point-prompt', () => {
    useViewerStore.getState().setSelectedPolygonIdExplicit(42);
    useViewerStore.getState().setTool('draw');
    expect(useViewerStore.getState().selectedPolygonId).toBeNull();

    useViewerStore.getState().setSelectedPolygonIdExplicit(42);
    useViewerStore.getState().setTool('select');
    expect(useViewerStore.getState().selectedPolygonId).toBeNull();
  });

  it('removing the explicitly-selected polygon clears the explicit flag too', () => {
    useViewerStore.getState().setSelectedPolygonIdExplicit(42);
    useViewerStore.getState().removePolygon(42);
    expect(useViewerStore.getState().selectedPolygonExplicit).toBe(false);
  });
});

describe('setFrameIndex / setSeries reset selection', () => {
  it('clears an explicit selection when the frame changes', () => {
    useViewerStore.getState().setSelectedPolygonIdExplicit(42);
    useViewerStore.getState().setFrameIndex(1);
    const state = useViewerStore.getState();
    expect(state.selectedPolygonId).toBeNull();
    expect(state.selectedPolygonExplicit).toBe(false);
  });
});

describe('upsertPolygon / removePolygon', () => {
  it('appends a new polygon and replaces an existing one by id', () => {
    const { upsertPolygon } = useViewerStore.getState();
    upsertPolygon(polygon(1));
    upsertPolygon(polygon(2));
    expect(useViewerStore.getState().polygons.map((p) => p.id)).toEqual([1, 2]);

    upsertPolygon(polygon(1, '2001'));
    const state = useViewerStore.getState();
    expect(state.polygons).toHaveLength(2);
    expect(state.polygons.find((p) => p.id === 1)?.label).toBe('2001');
  });

  it('removes a polygon by id', () => {
    const { upsertPolygon, removePolygon } = useViewerStore.getState();
    upsertPolygon(polygon(1));
    removePolygon(1);
    expect(useViewerStore.getState().polygons).toEqual([]);
  });
});

describe('undo/redo history stack', () => {
  it('pushes onto history and clears any future on a new action', () => {
    const { pushAction, popUndo } = useViewerStore.getState();
    pushAction({ type: 'create', polygon: polygon(1) });
    popUndo(); // -> history empty, future has the action
    expect(useViewerStore.getState().future).toHaveLength(1);

    pushAction({ type: 'create', polygon: polygon(2) }); // a fresh action invalidates redo
    expect(useViewerStore.getState().future).toHaveLength(0);
    expect(useViewerStore.getState().history).toHaveLength(1);
  });

  it('popUndo/popRedo move the same action between the two stacks', () => {
    const { pushAction, popUndo, popRedo } = useViewerStore.getState();
    const action = { type: 'create' as const, polygon: polygon(1) };
    pushAction(action);

    const undone = popUndo();
    expect(undone).toEqual(action);
    expect(useViewerStore.getState().history).toHaveLength(0);
    expect(useViewerStore.getState().future).toHaveLength(1);

    const redone = popRedo();
    expect(redone).toEqual(action);
    expect(useViewerStore.getState().history).toHaveLength(1);
    expect(useViewerStore.getState().future).toHaveLength(0);
  });

  it('popUndo/popRedo are no-ops on an empty stack', () => {
    expect(useViewerStore.getState().popUndo()).toBeUndefined();
    expect(useViewerStore.getState().popRedo()).toBeUndefined();
  });

  it('replaceTopFuture/replaceTopHistory swap in a corrected action (e.g. a new id after undo-recreate)', () => {
    const { pushAction, popUndo, replaceTopFuture } = useViewerStore.getState();
    pushAction({ type: 'delete', polygon: polygon(1) });
    popUndo();
    replaceTopFuture({ type: 'delete', polygon: polygon(999) }); // recreated under a new id
    expect(useViewerStore.getState().future).toEqual([{ type: 'delete', polygon: polygon(999) }]);
  });
});
