// The answer to a request of the page's scheme: GET only, for its own host only. No Electron.
import { readPageFile, type PageLocation } from './files';
import { PAGE_SCHEME, pathNames, responseHeaders } from './policy';

export function answerPageRequest(request: { url: string; method: string }, host: string, page: PageLocation, onRefused: () => void = () => undefined): Response {
  const refuse = (status: number): Response => {
    onRefused();
    return new Response(null, { status, headers: responseHeaders(host) });
  };
  if (request.method !== 'GET') return refuse(405);
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return refuse(404);
  }
  if (url.protocol !== `${PAGE_SCHEME}:` || url.host !== host || url.username || url.password) return refuse(404);
  const names = pathNames(url.pathname);
  const file = names && readPageFile(page, names);
  // A missing file and a refused one look the same to the page. A browser asks for a favicon by itself: no notice for it.
  if (!file) return names?.join('/') === 'favicon.ico' ? new Response(null, { status: 404, headers: responseHeaders(host) }) : refuse(404);
  return new Response(new Uint8Array(file.data), { status: 200, headers: responseHeaders(host, file.type) });
}
