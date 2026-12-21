// For mac.sh: the start script put into a copy of the installed ChatterOps to see what macOS asks a chatter. It does
// exactly what ChatterOps does when a chatter presses "Open System Settings" on "Allow screen recording"
// (src/main/monitor/screenAccess.ts), and shows a notification as ChatterOps does.
const { app, BrowserWindow, desktopCapturer, Notification, shell, systemPreferences } = require('electron');

app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 440, height: 640, title: 'ChatterOps' });
  await w.loadURL('data:text/html,<title>ChatterOps</title>');
  if (process.argv.includes('--notify')) {
    new Notification({ title: 'ChatterOps is still running', body: 'It stays in the menu bar.' }).show();
    return;
  }
  try {
    await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 16, height: 16 }, fetchWindowIcons: false });
  } catch {
    // Refused: System Settings below.
  }
  if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  }
});
