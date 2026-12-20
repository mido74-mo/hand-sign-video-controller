import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('electron', () => ({
  app: {
    whenReady: () => new Promise(() => {}),
    on: vi.fn(),
    getVersion: () => '1.0.0',
    quit: vi.fn(),
  },
  BrowserWindow: vi.fn(),
  ipcMain: { handle: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
}));

import { parseRangeHeader, handleMediaRequest } from '../electron/main';

function mediaUrl(filePath: string): string {
  return 'media://' + filePath.split('/').map(encodeURIComponent).join('/');
}

describe('parseRangeHeader', () => {
  it('parses closed, open-ended, suffix and clamped ranges', () => {
    expect(parseRangeHeader('bytes=2-5', 10)).toEqual({ start: 2, end: 5 });
    expect(parseRangeHeader('bytes=7-', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRangeHeader('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRangeHeader('bytes=-99', 10)).toEqual({ start: 0, end: 9 });
    expect(parseRangeHeader('bytes=8-999', 10)).toEqual({ start: 8, end: 9 });
    expect(parseRangeHeader('  bytes=0-0  ', 10)).toEqual({ start: 0, end: 0 });
  });

  it('marks unsatisfiable ranges invalid', () => {
    expect(parseRangeHeader('bytes=10-', 10)).toBe('invalid');
    expect(parseRangeHeader('bytes=5-3', 10)).toBe('invalid');
    expect(parseRangeHeader('bytes=-0', 10)).toBe('invalid');
    expect(parseRangeHeader('bytes=0-', 0)).toBe('invalid');
    expect(parseRangeHeader('bytes=-5', 0)).toBe('invalid');
  });

  it('ignores malformed and multi-range headers', () => {
    expect(parseRangeHeader('bytes=0-1,4-5', 10)).toBeNull();
    expect(parseRangeHeader('items=0-5', 10)).toBeNull();
    expect(parseRangeHeader('bytes=-', 10)).toBeNull();
    expect(parseRangeHeader('bytes=abc-def', 10)).toBeNull();
  });
});

describe('handleMediaRequest', () => {
  let dir: string;
  let clipPath: string;
  let emptyPath: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-handler-test-'));
    clipPath = path.join(dir, 'clip with space.mp4');
    emptyPath = path.join(dir, 'empty.mp4');
    fs.writeFileSync(clipPath, '0123456789');
    fs.writeFileSync(emptyPath, '');
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('serves the full file with MIME type and Accept-Ranges', async () => {
    const res = await handleMediaRequest(new Request(mediaUrl(clipPath)));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('video/mp4');
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    expect(res.headers.get('Content-Length')).toBe('10');
    expect(await res.text()).toBe('0123456789');
  });

  it('serves partial content for byte ranges', async () => {
    const closed = await handleMediaRequest(
      new Request(mediaUrl(clipPath), { headers: { Range: 'bytes=2-5' } })
    );
    expect(closed.status).toBe(206);
    expect(closed.headers.get('Content-Range')).toBe('bytes 2-5/10');
    expect(closed.headers.get('Content-Length')).toBe('4');
    expect(await closed.text()).toBe('2345');

    const suffix = await handleMediaRequest(
      new Request(mediaUrl(clipPath), { headers: { Range: 'bytes=-3' } })
    );
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('Content-Range')).toBe('bytes 7-9/10');
    expect(await suffix.text()).toBe('789');

    const open = await handleMediaRequest(
      new Request(mediaUrl(clipPath), { headers: { Range: 'bytes=7-' } })
    );
    expect(open.status).toBe(206);
    expect(open.headers.get('Content-Range')).toBe('bytes 7-9/10');
    expect(await open.text()).toBe('789');
  });

  it('rejects unsatisfiable ranges with 416', async () => {
    const pastEnd = await handleMediaRequest(
      new Request(mediaUrl(clipPath), { headers: { Range: 'bytes=10-' } })
    );
    expect(pastEnd.status).toBe(416);
    expect(pastEnd.headers.get('Content-Range')).toBe('bytes */10');

    const inverted = await handleMediaRequest(
      new Request(mediaUrl(clipPath), { headers: { Range: 'bytes=5-3' } })
    );
    expect(inverted.status).toBe(416);
    expect(inverted.headers.get('Content-Range')).toBe('bytes */10');
  });

  it('falls back to 200 for malformed or multi-range headers', async () => {
    for (const range of ['bytes=0-1,4-5', 'bytes=abc', 'items=0-5']) {
      const res = await handleMediaRequest(
        new Request(mediaUrl(clipPath), { headers: { Range: range } })
      );
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('0123456789');
    }
  });

  it('returns headers without a body for HEAD requests', async () => {
    const res = await handleMediaRequest(
      new Request(mediaUrl(clipPath), { method: 'HEAD', headers: { Range: 'bytes=0-3' } })
    );
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Length')).toBe('4');
    expect(res.headers.get('Content-Range')).toBe('bytes 0-3/10');
    expect(res.body).toBeNull();
  });

  it('returns 404 for missing files and directories', async () => {
    const missing = await handleMediaRequest(
      new Request(mediaUrl(path.join(dir, 'missing.mp4')))
    );
    expect(missing.status).toBe(404);

    const directory = await handleMediaRequest(new Request(mediaUrl(dir)));
    expect(directory.status).toBe(404);
  });

  it('handles empty files safely', async () => {
    const full = await handleMediaRequest(new Request(mediaUrl(emptyPath)));
    expect(full.status).toBe(200);
    expect(full.headers.get('Content-Length')).toBe('0');
    expect(await full.text()).toBe('');

    const ranged = await handleMediaRequest(
      new Request(mediaUrl(emptyPath), { headers: { Range: 'bytes=0-' } })
    );
    expect(ranged.status).toBe(416);
    expect(ranged.headers.get('Content-Range')).toBe('bytes */0');

    const malformed = await handleMediaRequest(
      new Request(mediaUrl(emptyPath), { headers: { Range: 'bytes=abc' } })
    );
    expect(malformed.status).toBe(200);
  });

  it('returns 400 for malformed percent-encoding in the path', async () => {
    const res = await handleMediaRequest(
      new Request('media:///tmp/%E0%A4%A')
    );
    expect(res.status).toBe(400);
  });
});
