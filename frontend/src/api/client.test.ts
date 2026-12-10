import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './client';

describe('request() (fetch-backed JSON calls)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolves with the parsed JSON body on success', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(JSON.stringify({ user: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(api.me()).resolves.toEqual({ user: null });
  });

  it('throws an Error including the status and body text on a non-2xx response', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response('Project not found', { status: 404, statusText: 'Not Found' }),
    );
    await expect(api.getProject(1)).rejects.toThrow(/404.*Project not found/);
  });

  it('sends JSON.stringify-d bodies with a Content-Type header for plain object calls', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(JSON.stringify({ id: 1, name: 'x', is_sample: false, is_sandbox: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await api.createProject('x');
    const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ name: 'x' });
  });

  it('omits the Content-Type header for FormData bodies (uploadSeries)', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(JSON.stringify({ id: 1 }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const file = new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' });
    await api.uploadSeries(1, 's', [file]);
    const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeInstanceOf(FormData);
  });
});

describe('uploadSeries with onProgress (XMLHttpRequest-backed)', () => {
  class FakeXHR {
    static instances: FakeXHR[] = [];
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = {
      onprogress: null,
    };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    status = 200;
    statusText = 'OK';
    responseText = '';
    open = vi.fn();
    send = vi.fn();
    constructor() {
      FakeXHR.instances.push(this);
    }
  }

  beforeEach(() => {
    FakeXHR.instances = [];
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports fractional progress as upload.onprogress fires, then resolves with the parsed response', async () => {
    const onProgress = vi.fn();
    const promise = api.uploadSeries(1, 's', [new File([new Uint8Array(4)], 'a.png')], onProgress);

    const xhr = FakeXHR.instances[0];
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
    expect(onProgress).toHaveBeenCalledWith(0.5);

    xhr.status = 200;
    xhr.responseText = JSON.stringify({ id: 1, name: 's' });
    xhr.onload?.();

    await expect(promise).resolves.toEqual({ id: 1, name: 's' });
  });

  it('rejects with an Error on a non-2xx response instead of resolving', async () => {
    const promise = api.uploadSeries(1, 's', [new File([new Uint8Array(4)], 'a.png')], vi.fn());
    const xhr = FakeXHR.instances[0];
    xhr.status = 400;
    xhr.statusText = 'Bad Request';
    xhr.responseText = 'No supported image files in upload';
    xhr.onload?.();

    await expect(promise).rejects.toThrow(/400.*No supported image files/);
  });

  it('rejects on a network error', async () => {
    const promise = api.uploadSeries(1, 's', [new File([new Uint8Array(4)], 'a.png')], vi.fn());
    FakeXHR.instances[0].onerror?.();
    await expect(promise).rejects.toThrow(/Network error/);
  });

  it('ignores progress events with an unknown total (lengthComputable: false)', async () => {
    const onProgress = vi.fn();
    api.uploadSeries(1, 's', [new File([new Uint8Array(4)], 'a.png')], onProgress);
    FakeXHR.instances[0].upload.onprogress?.({ lengthComputable: false, loaded: 1, total: 0 });
    expect(onProgress).not.toHaveBeenCalled();
  });
});

describe('URL builders', () => {
  it('frameUrl includes only the query params that were actually passed', () => {
    expect(api.frameUrl(1, 2)).toBe('/api/series/1/frame/2');
    expect(api.frameUrl(1, 2, 0, 255)).toBe('/api/series/1/frame/2?vmin=0&vmax=255');
    expect(api.frameUrl(1, 2, undefined, undefined, 3)).toBe('/api/series/1/frame/2?channel=3');
  });

  it('seriesMaskUrl only appends ?tracked=true when asked for the tracked export', () => {
    expect(api.seriesMaskUrl(5)).toBe('/api/series/5/mask');
    expect(api.seriesMaskUrl(5, true)).toBe('/api/series/5/mask?tracked=true');
  });
});
