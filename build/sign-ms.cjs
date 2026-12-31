// electron-builder calls this for every exe it makes: the app, the uninstaller and the setup (Microsoft Artifact Signing).
// Only on the signing computer; elsewhere (GitHub Actions) nothing is signed and nothing breaks.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const BASH = 'C:/Program Files/Git/bin/bash.exe';
// NOTE_SIGN_SCRIPT: a script that is called with "public <file>" and signs that file
const SIGN = process.env.NOTE_SIGN_SCRIPT || '';
exports.default = async (c) => {
  if (!SIGN || !fs.existsSync(SIGN)) {
    if (process.env.NOTE_MUST_SIGN) throw new Error('signing is not possible on this computer');
    console.warn('not signed: ' + c.path);
    return;
  }
  execFileSync(BASH, [SIGN, 'public', c.path], { stdio: 'inherit' });
};
