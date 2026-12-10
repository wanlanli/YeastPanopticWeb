import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Series } from '../../api/types';
import { useViewerStore } from '../../store/useViewerStore';
import { Toolbar } from './Toolbar';

vi.mock('../../api/client', () => ({
  api: {
    frameMaskUrl: (seriesId: number, frameIndex: number) => `/api/series/${seriesId}/frame/${frameIndex}/mask`,
    seriesMaskUrl: (seriesId: number) => `/api/series/${seriesId}/mask`,
    importMask: vi.fn(),
    listPolygons: vi.fn().mockResolvedValue([]),
    predictFrame: vi.fn(),
    acceptPredictions: vi.fn(),
    refineFrame: vi.fn(),
    deletePolygon: vi.fn(),
    deleteFramePolygons: vi.fn(),
    deleteSeriesPolygons: vi.fn(),
  },
}));
// eslint-disable-next-line import/order
import { api } from '../../api/client';

const initialState = useViewerStore.getState();

const series: Series = {
  id: 1,
  project_id: 1,
  name: 's',
  source_type: 'upload',
  frame_count: 2,
  width: 16,
  height: 16,
  dtype: 'uint8',
  channels: 1,
  channel_count: 1,
  channel_names: null,
  dic_channel_index: null,
  original_filename: null,
};

beforeEach(() => {
  useViewerStore.setState(initialState, true);
  useViewerStore.setState({ series });
  vi.clearAllMocks();
  (api.listPolygons as ReturnType<typeof vi.fn>).mockResolvedValue([]);
});

describe('Toolbar: tool switching', () => {
  it('clicking a tool button sets the active tool in the store', async () => {
    render(<Toolbar />);
    await userEvent.click(screen.getByLabelText('Draw Polygon'));
    expect(useViewerStore.getState().tool).toBe('draw');

    await userEvent.click(screen.getByLabelText('Point Prompt'));
    expect(useViewerStore.getState().tool).toBe('point-prompt');

    await userEvent.click(screen.getByLabelText('Select / Edit'));
    expect(useViewerStore.getState().tool).toBe('select');
  });

  const refineCandidate = {
    id: 42,
    series_id: 1,
    frame_index: 0,
    points: [[0, 0], [1, 0], [1, 1]] as [number, number][],
    label: '1001',
    source: 'manual' as const,
    updated_at: new Date().toISOString(),
  };

  it('shows "Refining polygon #N" only for an explicitly-selected polygon carried into Point Prompt', async () => {
    useViewerStore.setState({ polygons: [refineCandidate] });
    useViewerStore.getState().setSelectedPolygonIdExplicit(42);
    useViewerStore.getState().setTool('point-prompt');
    render(<Toolbar />);
    expect(screen.getByText('Refining polygon #42')).toBeInTheDocument();
  });

  it('does not show the refining hint when Point Prompt is entered with only a hover-selection', async () => {
    useViewerStore.setState({ polygons: [refineCandidate] });
    useViewerStore.getState().setSelectedPolygonId(42); // hover-select, not explicit
    useViewerStore.getState().setTool('point-prompt');
    render(<Toolbar />);
    expect(screen.queryByText(/Refining polygon/)).not.toBeInTheDocument();
  });
});

describe('Toolbar: Import Mask', () => {
  it('does nothing if the user cancels the confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<Toolbar />);
    const fileInput = document.querySelector('input[accept*=".tif"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], 'frame0_mask.tif');
    await userEvent.upload(fileInput, file);

    expect(window.confirm).toHaveBeenCalled();
    expect(api.importMask).not.toHaveBeenCalled();
  });

  it('on confirmation, uploads the file(s) and refreshes the current frame\'s polygons on a match', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    (api.importMask as ReturnType<typeof vi.fn>).mockResolvedValue({
      imported_frames: [0],
      objects_created: 2,
      skipped: [],
    });
    render(<Toolbar />);

    const fileInput = document.querySelector('input[accept*=".tif"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], 'frame0_mask.tif');
    await userEvent.upload(fileInput, file);

    expect(api.importMask).toHaveBeenCalledWith(series.id, expect.anything());
    expect(await screen.findByText(/Imported 2 object\(s\)/)).toBeInTheDocument();
    expect(api.listPolygons).toHaveBeenCalledWith(series.id, 0); // frameIndex 0 was in imported_frames
  });
});

describe('Toolbar: destructive actions', () => {
  it('Clear Frame is disabled when there are no polygons to clear', () => {
    render(<Toolbar />);
    expect(screen.getByLabelText('Clear Frame')).toBeDisabled();
  });

  it('Clear Frame deletes every polygon on the frame after confirmation', async () => {
    useViewerStore.setState({
      polygons: [
        {
          id: 1,
          series_id: 1,
          frame_index: 0,
          points: [[0, 0], [1, 0], [1, 1]],
          label: '1001',
          source: 'manual',
          updated_at: new Date().toISOString(),
        },
      ],
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<Toolbar />);

    await userEvent.click(screen.getByLabelText('Clear Frame'));
    expect(api.deleteFramePolygons).toHaveBeenCalledWith(series.id, 0);
    expect(useViewerStore.getState().polygons).toEqual([]);
  });
});
