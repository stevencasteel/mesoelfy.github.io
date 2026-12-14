const { app, BrowserWindow, session, shell } = require('electron');
const path = require('path');

// --- FIX: Handle ESM/CJS interoperability ---
const serveExport = require('electron-serve');
const serve = serveExport.default || serveExport;

const appServe = app.isPackaged ? serve({ directory: path.join(__dirname, '../out') }) : null;

const isAllowedNavigationUrl = (url) => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'app:') return true;
    if (
      !app.isPackaged &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
};

const createWindow = () => {
  const win = new BrowserWindow({
    width: 1600,
    height: 1200,
    title: "MESOELFY_OS",
    icon: path.join(__dirname, '../app-icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true // Keep true, we will handle Referer via session
    }
  });

  win.setMenuBarVisibility(false);

  // Open only https: external links in the default OS browser; deny all in-app popups
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:') {
        shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignore malformed URLs
    }
    return { action: 'deny' };
  });

  // Block top-level navigation away from app:// (or localhost in dev)
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigationUrl(url)) {
      event.preventDefault();
    }
  });

  if (app.isPackaged) {
    appServe(win).then(() => {
      win.loadURL('app://-');
    });
  } else {
    win.loadURL('http://localhost:3000');
    // win.webContents.openDevTools();
  }
};

app.whenReady().then(() => {
  // --- YOUTUBE 153 FIX ---
  // Intercept requests to YouTube embeds only and inject valid 'Referer' AND 'Origin' headers.
  // This tricks YouTube into thinking the video is playing on the hosted site, bypassing 'app://' restrictions.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['*://*.youtube.com/embed/*', '*://*.youtube-nocookie.com/embed/*'] },
    (details, callback) => {
      details.requestHeaders['Referer'] = 'https://mesoelfy.github.io/';
      details.requestHeaders['Origin'] = 'https://mesoelfy.github.io';
      callback({ cancel: false, requestHeaders: details.requestHeaders });
    }
  );

  // Enforce Content Security Policy on app responses
  const cspDirectives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'" + (app.isPackaged ? '' : " 'unsafe-eval'"),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://assets.stevencasteel.com https://media.giphy.com https://grainy-gradients.vercel.app https://i.ytimg.com",
    "media-src 'self' blob: data: https://assets.stevencasteel.com",
    "font-src 'self' data:",
    "connect-src 'self' https://assets.stevencasteel.com https://formspree.io" +
      (app.isPackaged ? '' : ' http://localhost:3000 ws://localhost:3000'),
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
    "object-src 'none'",
    "base-uri 'self'"
  ].join('; ');

  session.defaultSession.webRequest.onHeadersReceived(
    { urls: app.isPackaged ? ['app://*/*'] : ['http://localhost:3000/*'] },
    (details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [cspDirectives]
        }
      });
    }
  );

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
