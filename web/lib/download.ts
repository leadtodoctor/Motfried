import { ApiError } from './http';

/**
 * Downloads a file the API builds (an .xlsx export) under the name it sends. A refusal becomes an ApiError with
 * the API's Arabic sentence when it has one (e.g. "the sheet is too big, narrow the filter").
 */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'لا يوجد اتصال بالخادم، حاول مرة أخرى');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, typeof body?.message === 'string' && /[؀-ۿ]/.test(body.message) ? body.message : res.status === 429 ? 'تصدير كثير في وقت قصير، انتظر دقيقة وحاول مرة أخرى' : 'تعذّر التصدير، حاول مرة أخرى');
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  const cd = res.headers.get('content-disposition') ?? '';
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1];
  let name = /filename="([^"]+)"/.exec(cd)?.[1] ?? fallbackName;
  if (utf8) try { name = decodeURIComponent(utf8); } catch { /* keep the plain name */ }
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
