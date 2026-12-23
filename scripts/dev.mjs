import { spawn } from 'node:child_process'

const isWin = process.platform === 'win32'
const npmCmd = isWin ? 'npm.cmd' : 'npm'
const children = [
  spawn(npmCmd, ['run', 'server:dev'], { stdio: 'inherit', shell: isWin }),
  spawn(npmCmd, ['run', 'dev:app'], { stdio: 'inherit', shell: isWin }),
]

const shutdown = (signal) => {
  for (const child of children) {
    if (!child.killed) child.kill(signal)
  }
}

process.once('SIGINT', () => shutdown('SIGINT'))
process.once('SIGTERM', () => shutdown('SIGTERM'))
for (const child of children) {
  child.on('exit', (code) => {
    if (code && code !== 0) process.exitCode = code
  })
}
