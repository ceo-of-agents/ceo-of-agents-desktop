// One in-memory session per page: nothing leaves it, nothing is granted, nothing is kept.
import { session, type Session } from 'electron';
import type { PageLocation } from './files';
import { answerPageRequest } from './handler';
import { PAGE_SCHEME, requestAllowed } from './policy';

export interface PageSession {
  session: Session;
  /** Settles when the dead proxy is in force: nothing is loaded before. */
  ready: Promise<void>;
  dispose(): void;
}

export function createPageSession(host: string, page: PageLocation, onBlocked: () => void): PageSession {
  // A new partition each time, with no `persist:` and no cache.
  const own = session.fromPartition(`${PAGE_SCHEME}-${host}`, { cache: false });
  own.protocol.handle(PAGE_SCHEME, (request) => answerPageRequest(request, host, page, onBlocked));
  own.webRequest.onBeforeRequest((details, done) => {
    const allowed = requestAllowed(details.url, host);
    if (!allowed) onBlocked();
    done({ cancel: !allowed });
  });
  // What the request guard does not see (WebRTC over TCP) goes to a proxy that is not there; `<-loopback>` sends it
  // this computer's addresses too.
  const ready = own.setProxy({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1', proxyBypassRules: '<-loopback>' });
  ready.catch(() => undefined); // load() reports it
  // With no handler Electron grants every permission.
  own.setPermissionRequestHandler((_contents, _permission, done) => {
    onBlocked();
    done(false);
  });
  own.setPermissionCheckHandler(() => false);
  own.setDevicePermissionHandler(() => false);
  own.setDisplayMediaRequestHandler((_request, done) => {
    onBlocked();
    done(null);
  });
  own.on('select-hid-device', (event, _details, done) => {
    event.preventDefault();
    onBlocked();
    done(null);
  });
  own.on('select-usb-device', (event, _details, done) => {
    event.preventDefault();
    onBlocked();
    done();
  });
  own.on('select-serial-port', (event, _ports, _contents, done) => {
    event.preventDefault();
    onBlocked();
    done('');
  });
  own.on('will-download', (event) => {
    event.preventDefault();
    onBlocked();
  });
  return {
    session: own,
    ready,
    dispose() {
      // Electron keeps the session object until the app ends: empty it. The deny handlers and the guard stay.
      own.protocol.unhandle(PAGE_SCHEME);
      void own.clearStorageData().catch(() => undefined);
      void own.clearCache().catch(() => undefined);
      void own.closeAllConnections().catch(() => undefined);
    },
  };
}
