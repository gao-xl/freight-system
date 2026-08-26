import { beforeEach, describe, expect, test, vi } from 'vitest';
import { openPrintDocument, PRINT_WINDOW_BLOCKED_MESSAGE } from '@/utils/openPrintDocument';

const popup = { opener: null, location: { href: '' }, close: vi.fn() };
const open = vi.fn();
const createObjectURL = vi.fn();
const revokeObjectURL = vi.fn();
const setTimeout = vi.fn();

beforeEach(() => {
  popup.opener = null;
  popup.location.href = '';
  popup.close.mockReset();
  open.mockReset().mockReturnValue(popup);
  createObjectURL.mockReset().mockReturnValue('blob:print-preview');
  revokeObjectURL.mockReset();
  setTimeout.mockReset();
  vi.stubGlobal('window', { open, setTimeout });
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
});

describe('openPrintDocument', () => {
  test('通过已鉴权的请求取得 PDF 后，在新窗口打开 Blob URL', async () => {
    const loadPdf = vi.fn().mockResolvedValue({ data: new Blob(['%PDF']) });

    await openPrintDocument(loadPdf);

    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(loadPdf).toHaveBeenCalledOnce();
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(popup.opener).toBeNull();
    expect(popup.location.href).toBe('blob:print-preview');
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 60_000);
  });

  test('弹窗被拦截时不发送打印请求', async () => {
    open.mockReturnValue(null);
    const loadPdf = vi.fn();

    await expect(openPrintDocument(loadPdf)).rejects.toThrow(PRINT_WINDOW_BLOCKED_MESSAGE);
    expect(loadPdf).not.toHaveBeenCalled();
  });

  test('打印请求失败时关闭已打开的空白窗口', async () => {
    const loadPdf = vi.fn().mockRejectedValue(new Error('未登录或登录已过期'));

    await expect(openPrintDocument(loadPdf)).rejects.toThrow('未登录或登录已过期');
    expect(popup.close).toHaveBeenCalledOnce();
  });
});
