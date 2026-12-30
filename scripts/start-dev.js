const { spawn } = require('child_process');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

console.log('====================================================');
console.log('  Starting KS Sentinel 2.0 Development Environment  ');
console.log('====================================================');
console.log('  Frontend (Client Web OS):  http://localhost:5173');
console.log('  Backend  (Server Gateway): http://localhost:5000');
console.log('  API Health Check:          http://localhost:5000/api/health');
console.log('  Local Sentinel Agent:      npm run agent (separate terminal)');
console.log('====================================================');

// Start Server Gateway
const serverProc = spawn(npmCmd, ['--prefix', 'server', 'run', 'dev'], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: true
});

// Start Client Web OS
const clientProc = spawn(npmCmd, ['--prefix', 'client', 'run', 'dev'], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: true
});

const cleanup = () => {
  console.log('\nStopping development servers...');
  serverProc.kill();
  clientProc.kill();
  process.exit();
};

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

