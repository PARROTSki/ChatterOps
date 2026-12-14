// electron-builder's afterPack hook (electron-builder.yml), for every packaged program, in this order:
//
// 1. Electron's fuses (switches built into its binary: https://www.electronjs.org/docs/latest/tutorial/fuses), so the
//    installed program only ever runs its own code. A chatter could otherwise take it over without changing a file:
//    ELECTRON_RUN_AS_NODE (it runs any script), NODE_OPTIONS (--require a script into it) and --inspect (a debugger on
//    the main process) are switched off; the app is only ever loaded from its app.asar, and on Windows and macOS that
//    app.asar is checked against the hash electron-builder writes into the program (Linux has no such check). They're
//    read back after: the build fails if they aren't as set. (The test and development variables are ignored by an
//    installed program itself: src/main/env.ts.)
// 2. On macOS the app is then signed ad hoc ("-": no certificate), because there's no Apple Developer ID: an Apple
//    Silicon Mac refuses to run an app whose signature is broken (packing renames and changes Electron's signed files,
//    and so do the fuses), and with a valid ad-hoc signature Gatekeeper offers "Open Anyway" (System Settings → Privacy
//    & Security) instead of saying the app is damaged.
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { flipFuses, getCurrentFuseWire, FuseV1Options, FuseVersion } = require('@electron/fuses');

/** How the fuse wire holds a fuse that's on or off: the characters '1' and '0'. */
const ON = 0x31;
const OFF = 0x30;

/** Each fuse set, and what it must read back as. The others keep Electron's defaults. */
const FUSES = {
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
};

/** The packaged program's Electron binary, as electron-builder names it (a Mac's .app: the fuses are in its framework). */
function electronBinary(context) {
  const { appOutDir, electronPlatformName, packager } = context;
  if (electronPlatformName === 'darwin' || electronPlatformName === 'mas') return path.join(appOutDir, `${packager.appInfo.productFilename}.app`);
  if (electronPlatformName === 'win32') return path.join(appOutDir, `${packager.appInfo.productFilename}.exe`);
  return path.join(appOutDir, packager.executableName);
}

async function setFuses(binary) {
  await flipFuses(binary, { version: FuseVersion.V1, ...FUSES });
  const wire = await getCurrentFuseWire(binary);
  const wrong = Object.entries(FUSES)
    .filter(([index, on]) => wire[index] !== (on ? ON : OFF))
    .map(([index]) => FuseV1Options[index]);
  if (wrong.length) throw new Error(`These fuses didn't take in ${binary}: ${wrong.join(', ')}`);
  console.log(`  • fuses set  ${Object.entries(FUSES).map(([index, on]) => `${FuseV1Options[index]}=${on ? 'on' : 'off'}`).join(' ')}`);
}

exports.default = async function afterPack(context) {
  await setFuses(electronBinary(context));
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  console.log(`  • signing ad hoc  ${app}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { stdio: 'inherit' });
};
