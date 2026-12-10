import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Series } from '../api/types';
import { useViewerStore } from '../store/useViewerStore';
import { Viewer } from './Viewer';

vi.mock('../api/client', () => ({
  api: {
    listSeries: vi.fn().mockResolvedValue([]),
    uploadSeries: vi.fn(),
    deleteSeries: vi.fn(),
    registerSeriesPath: vi.fn(),
  },
}));
// eslint-disable-next-line import/order
import { api } from '../api/client';

// ImageCanvas (react-konva) and the quantification-heavy RightPanel aren't
// what this page's own upload/sidebar logic is about -- stub every child
// so a failure here can only mean Viewer.tsx's own orchestration broke.
vi.mock('../components/viewer/ImageCanvas', () => ({ ImageCanvas: () => <div data-testid="image-canvas" /> }));
vi.mock('../components/viewer/RightPanel', () => ({ RightPanel: () => <div data-testid="right-panel" /> }));
vi.mock('../components/viewer/Toolbar', () => ({ Toolbar: () => <div data-testid="toolbar" /> }));
vi.mock('../components/viewer/ChannelSelector', () => ({ ChannelSelector: () => null }));
vi.mock('../components/viewer/ContrastControls', () => ({ ContrastControls: () => null }));
vi.mock('../components/viewer/FrameNavigator', () => ({ FrameNavigator: () => null }));

const initialViewerState = useViewerStore.getState();

function renderViewer(projectId = '1') {
  return render(
    <MemoryRouter initialEntries={[`/project/${projectId}`]}>
      <Routes>
        <Route path="/project/:projectId" element={<Viewer />} />
      </Routes>
    </MemoryRouter>,
  );
}

function fakeSeries(overrides: Partial<Series> = {}): Series {
  return {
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
    ...overrides,
  };
}

beforeEach(() => {
  useViewerStore.setState(initialViewerState, true);
  vi.clearAllMocks();
  (api.listSeries as ReturnType<typeof vi.fn>).mockResolvedValue([]);
});

describe('Viewer page: series list and upload', () => {
  it('loads and lists the project\'s series on mount', async () => {
    (api.listSeries as ReturnType<typeof vi.fn>).mockResolvedValue([fakeSeries({ name: 'my-movie' })]);
    renderViewer();
    expect(await screen.findByText('my-movie')).toBeInTheDocument();
  });

  it('shows "No series yet" when the project has none', async () => {
    renderViewer();
    expect(await screen.findByText('No series yet')).toBeInTheDocument();
  });

  it('uploading a file shows a determinate progress bar, then clears it on success', async () => {
    let resolveUpload!: (s: Series) => void;
    (api.uploadSeries as ReturnType<typeof vi.fn>).mockImplementation(
      (_pid, _name, _files, onProgress) =>
        new Promise((resolve) => {
          onProgress(0.42);
          resolveUpload = resolve;
        }),
    );
    renderViewer();
    await screen.findByText('No series yet');

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], 'frame.png', { type: 'image/png' });
    await userEvent.upload(input, file);

    expect(await screen.findByText('Uploading… 42%')).toBeInTheDocument();

    resolveUpload(fakeSeries({ name: 'uploaded' }));
    await waitFor(() => expect(screen.queryByText(/Uploading…|Processing…/)).not.toBeInTheDocument());
  });

  it('a failed upload shows the error message and clears the progress bar', async () => {
    (api.uploadSeries as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('400: No supported image files'));
    renderViewer();
    await screen.findByText('No series yet');

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], 'frame.png', { type: 'image/png' });
    await userEvent.upload(input, file);

    expect(await screen.findByText(/No supported image files/)).toBeInTheDocument();
    expect(screen.queryByText(/Uploading…|Processing…/)).not.toBeInTheDocument();
  });

  it('clicking a series in the list selects it into the viewer store', async () => {
    (api.listSeries as ReturnType<typeof vi.fn>).mockResolvedValue([fakeSeries({ id: 7, name: 'pick-me' })]);
    renderViewer();
    await userEvent.click(await screen.findByText('pick-me'));
    expect(useViewerStore.getState().series?.id).toBe(7);
  });
});
