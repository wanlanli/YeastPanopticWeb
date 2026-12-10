import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PolygonAnnotation } from '../../api/types';
import { useViewerStore } from '../../store/useViewerStore';
import { PolygonList } from './PolygonList';

vi.mock('../../api/client', () => ({
  api: {
    updatePolygon: vi.fn(),
    deletePolygon: vi.fn(),
  },
}));
// eslint-disable-next-line import/order
import { api } from '../../api/client';

const initialState = useViewerStore.getState();

function polygon(id: number, label: string, source: PolygonAnnotation['source'] = 'manual'): PolygonAnnotation {
  return {
    id,
    series_id: 1,
    frame_index: 0,
    points: [[0, 0], [1, 0], [1, 1]],
    label,
    source,
    updated_at: new Date().toISOString(),
  };
}

beforeEach(() => {
  useViewerStore.setState(initialState, true);
  vi.clearAllMocks();
});

describe('PolygonList', () => {
  it('renders every polygon, its label, and a class legend with counts', () => {
    useViewerStore.setState({ polygons: [polygon(1, '1001'), polygon(2, '1002'), polygon(3, '2001')] });
    const { container } = render(<PolygonList />);

    expect(screen.getByText('3')).toBeInTheDocument(); // header count
    expect(screen.getByText('1001')).toBeInTheDocument();
    expect(screen.getByText('2001')).toBeInTheDocument();

    const legendItems = container.querySelectorAll('.polygon-class-legend-item');
    expect(legendItems).toHaveLength(2); // class 1 (cell) and class 2 (shmoo)
    expect(legendItems[0]).toHaveTextContent('cell');
    expect(legendItems[0]).toHaveTextContent('2'); // 2 polygons in class 1
    expect(legendItems[1]).toHaveTextContent('shmoo');
    expect(legendItems[1]).toHaveTextContent('1');
  });

  it('shows the empty-state message when there are no polygons', () => {
    render(<PolygonList />);
    expect(screen.getByText('No polygons on this frame')).toBeInTheDocument();
  });

  it('clicking a row explicitly selects that polygon (eligible as a Point Prompt refine target)', async () => {
    useViewerStore.setState({ polygons: [polygon(1, '1001')] });
    render(<PolygonList />);

    await userEvent.click(screen.getByText('1001'));

    const state = useViewerStore.getState();
    expect(state.selectedPolygonId).toBe(1);
    expect(state.selectedPolygonExplicit).toBe(true);
    expect(state.tool).toBe('select');
  });

  it('double-click renames, and blurring commits the new label via the API', async () => {
    const updated = polygon(1, '1099');
    (api.updatePolygon as ReturnType<typeof vi.fn>).mockResolvedValue(updated);
    useViewerStore.setState({ polygons: [polygon(1, '1001')] });
    render(<PolygonList />);

    await userEvent.dblClick(screen.getByText('1001'));
    const input = screen.getByDisplayValue('1001');
    await userEvent.clear(input);
    await userEvent.type(input, '1099');
    await userEvent.tab(); // blur

    expect(api.updatePolygon).toHaveBeenCalledWith(1, { label: '1099' });
    expect(await screen.findByText('1099')).toBeInTheDocument();
  });

  it('clicking delete removes the polygon via the API without selecting it', async () => {
    (api.deletePolygon as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true });
    useViewerStore.setState({ polygons: [polygon(1, '1001')] });
    render(<PolygonList />);

    await userEvent.click(screen.getByTitle('Delete polygon'));

    expect(api.deletePolygon).toHaveBeenCalledWith(1);
    expect(useViewerStore.getState().polygons).toEqual([]);
    expect(useViewerStore.getState().selectedPolygonId).toBeNull();
  });

  it('changing the type dropdown relabels via the API with the new class id', async () => {
    const relabeled = polygon(1, '2001');
    (api.updatePolygon as ReturnType<typeof vi.fn>).mockResolvedValue(relabeled);
    useViewerStore.setState({ polygons: [polygon(1, '1001')] });
    render(<PolygonList />);

    await userEvent.selectOptions(screen.getByTitle('Change type'), 'shmoo');

    expect(api.updatePolygon).toHaveBeenCalledWith(1, { classId: 2 });
    expect(await screen.findByText('2001')).toBeInTheDocument();
  });
});
