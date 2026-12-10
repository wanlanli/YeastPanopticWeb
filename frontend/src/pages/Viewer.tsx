import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { Series } from '../api/types';
import { BufferBar } from '../components/viewer/BufferBar';
import { ChannelSelector } from '../components/viewer/ChannelSelector';
import { ContrastControls } from '../components/viewer/ContrastControls';
import { FrameNavigator } from '../components/viewer/FrameNavigator';
import { ImageCanvas } from '../components/viewer/ImageCanvas';
import { RightPanel } from '../components/viewer/RightPanel';
import { Toolbar } from '../components/viewer/Toolbar';
import { useViewerStore } from '../store/useViewerStore';
import '../components/viewer/ContextMenu.css';
import '../components/viewer/PanelToggle.css';
import './Viewer.css';

export function Viewer() {
  const { projectId } = useParams();
  const pid = Number(projectId);
  const [seriesList, setSeriesList] = useState<Series[]>([]);
  const [newSeriesName, setNewSeriesName] = useState('');
  const [newSeriesPath, setNewSeriesPath] = useState('');
  const [busy, setBusy] = useState(false);
  // True for the whole handleUpload call, so the progress bar below stays
  // up through the server-side processing that follows the byte transfer,
  // not just the transfer itself.
  const [uploading, setUploading] = useState(false);
  // 0-1 while a file upload's bytes are actually being sent; null once
  // that's done (including while the server is still processing the
  // upload, which has no progress of its own to report) -- see
  // handleUpload. undefined is passed to BufferBar for an indeterminate
  // bar in that case.
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragCounter = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [seriesMenu, setSeriesMenu] = useState<{ id: number; x: number; y: number } | null>(null);
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);

  const series = useViewerStore((s) => s.series);
  const setSeries = useViewerStore((s) => s.setSeries);

  async function refreshSeries() {
    const list = await api.listSeries(pid);
    setSeriesList(list);
    return list;
  }

  async function handleDeleteSeries(id: number) {
    setSeriesMenu(null);
    const target = seriesList.find((s) => s.id === id);
    if (!target) return;
    if (
      !window.confirm(
        `Delete "${target.name}" (${target.frame_count} frame${target.frame_count === 1 ? '' : 's'})? This removes all its polygons and computed quantification, and cannot be undone.`,
      )
    ) {
      return;
    }
    await api.deleteSeries(id);
    if (series?.id === id) setSeries(null);
    await refreshSeries();
  }

  useEffect(() => {
    if (!seriesMenu) return;
    const close = () => setSeriesMenu(null);
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [seriesMenu]);

  useEffect(() => {
    refreshSeries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);

  async function handleRegisterPath() {
    if (!newSeriesName || !newSeriesPath) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.registerSeriesPath(pid, newSeriesName, newSeriesPath);
      await refreshSeries();
      setSeries(created);
      setNewSeriesName('');
      setNewSeriesPath('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(files: FileList | File[] | null) {
    if (!files || files.length === 0) return;
    const name = newSeriesName || files[0].name;
    setBusy(true);
    setUploading(true);
    setUploadProgress(0);
    setError(null);
    try {
      const created = await api.uploadSeries(pid, name, files, setUploadProgress);
      // the upload itself (the progress bar above) is done -- what's left
      // is the server reading/probing the file(s), which can itself take a
      // while for a big stack and has no progress to report, so switch to
      // an indeterminate bar rather than freezing it at 100%
      setUploadProgress(null);
      await refreshSeries();
      setSeries(created);
      setNewSeriesName('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setUploading(false);
      setUploadProgress(null);
    }
  }

  function handleDragEnter(e: React.DragEvent) {
    e.preventDefault();
    if (!e.dataTransfer.types.includes('Files')) return;
    dragCounter.current += 1;
    setIsDragging(true);
  }

  function handleDragLeave(e: React.DragEvent) {
    e.preventDefault();
    dragCounter.current = Math.max(0, dragCounter.current - 1);
    if (dragCounter.current === 0) setIsDragging(false);
  }

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault(); // required to allow a drop
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    dragCounter.current = 0;
    setIsDragging(false);
    if (busy) return;
    const files = Array.from(e.dataTransfer.files).filter((f) => {
      const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
      return ['.tif', '.tiff', '.png', '.jpg', '.jpeg'].includes(ext);
    });
    if (files.length === 0) {
      setError('No supported image files (.tif/.tiff/.png/.jpg/.jpeg) in the dropped item(s)');
      return;
    }
    handleUpload(files);
  }

  return (
    <div className="viewer-page">
      <aside className={`viewer-sidebar${leftPanelOpen ? '' : ' panel-collapsed'}`}>
        <button
          className="panel-toggle-btn"
          onClick={() => setLeftPanelOpen((v) => !v)}
          title={leftPanelOpen ? 'Hide panel' : 'Show panel'}
        >
          {leftPanelOpen ? '‹' : '›'}
        </button>

        {leftPanelOpen && (
          <>
            <Link to="/" className="back-link">
              ← Projects
            </Link>
            <Link to={`/project/${pid}/quantification`} className="nav-link">
              Quantification →
            </Link>

            <h3>Image series</h3>
            <ul className="series-list">
              {seriesList.map((s) => (
                <li key={s.id}>
                  <button
                    className={series?.id === s.id ? 'active' : ''}
                    onClick={() => setSeries(s)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSeriesMenu({ id: s.id, x: e.clientX, y: e.clientY });
                    }}
                    title={`${s.width}x${s.height}, ${s.frame_count} frames, ${s.dtype}`}
                  >
                    {s.name}
                    <span className="series-meta">
                      {s.frame_count} frame{s.frame_count === 1 ? '' : 's'}
                    </span>
                  </button>
                </li>
              ))}
              {seriesList.length === 0 && <li className="empty-hint">No series yet</li>}
            </ul>

            {seriesMenu && (
              <div
                className="context-menu"
                style={{ left: seriesMenu.x, top: seriesMenu.y }}
                onClick={(e) => e.stopPropagation()}
              >
                <button className="context-menu-danger" onClick={() => handleDeleteSeries(seriesMenu.id)}>
                  Delete series
                </button>
              </div>
            )}

            <div className="add-series">
              <h4>Add series</h4>
              <input
                placeholder="Name"
                value={newSeriesName}
                onChange={(e) => setNewSeriesName(e.target.value)}
              />
              <div className="add-series-row">
                <input
                  placeholder="Server-side folder or .tif path"
                  value={newSeriesPath}
                  onChange={(e) => setNewSeriesPath(e.target.value)}
                />
                <button onClick={handleRegisterPath} disabled={busy || !newSeriesName || !newSeriesPath}>
                  Register
                </button>
              </div>
              <div
                className={`drop-zone${isDragging ? ' dragging' : ''}`}
                onDragEnter={handleDragEnter}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".tif,.tiff,.png,.jpg,.jpeg"
                  onChange={(e) => handleUpload(e.target.files)}
                  disabled={busy}
                />
                <span className="drop-zone-hint">or drag &amp; drop files here</span>
              </div>
              {uploading && (
                <BufferBar
                  label={uploadProgress === null ? 'Processing…' : `Uploading… ${Math.round(uploadProgress * 100)}%`}
                  progress={uploadProgress ?? undefined}
                />
              )}
              {error && <div className="error-text">{error}</div>}
            </div>
          </>
        )}
      </aside>

      <main className="viewer-main">
        <Toolbar />
        <ChannelSelector />
        <ContrastControls />
        <div className="viewer-canvas-row">
          <ImageCanvas />
          <RightPanel />
        </div>
        <FrameNavigator />
      </main>
    </div>
  );
}
