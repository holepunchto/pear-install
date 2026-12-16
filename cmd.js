'use strict'
const process = require('process')
const path = require('path')
const os = require('os')
const fs = require('fs')
const crypto = require('hypercore-crypto')
const Corestore = require('corestore')
const Hyperswarm = require('hyperswarm')
const Opstream = require('pear-opstream')
const byteSize = require('tiny-byte-size')
const { isWindows } = require('which-runtime')
const plink = require('pear-link')
const pkg = require('./package.json')
const Install = require('.')

const down = isWindows ? '↓' : '⬇'

class InstallCmd extends Opstream {
  static outputs = {
    notice: ({ text }) => text,
    installing: ({ link }) => `Installing... ${link}`,
    app: ({ app, version, upgrade, dest, key, verlink }) =>
      `App: ${app}\nVersion: ${version}\nLink: ${typeof upgrade === 'string' ? upgrade : JSON.stringify(upgrade, null, 2)}\nVerlink: ${verlink}\nPathname: ${key}\nTarget: ${dest}`,
    stats({ download, peers }) {
      const dl =
        download.bytes + download.speed === 0
          ? ''
          : ` [ ${down} ${byteSize(download.bytes)} - ${byteSize(download.speed)}/s ] `
      return `[ Peers: ${peers} ]${dl}`
    },
    path: ({ dir }) => `Added to User PATH: ${dir}\n  Restart shell for change to take effect.`,
    error: ({ message }) => message,
    final: ({ success, message }) => (success ? 'Installed.' : (message ?? ''))
  }
  static async output(json, stream, confirmed) {
    let status = false
    for await (const { tag, data } of stream) {
      if (tag === 'final' && data.success === false) process.exitCode = 1
      if (json) {
        process.stdout.write(JSON.stringify({ cmd: 'install', tag, data }) + '\n')
        if (tag === 'final') return data
        continue
      }
      if (!this.outputs[tag]) continue
      const line = this.outputs[tag](data)
      const clear = status ? '\r\x1B[2K' : ''
      if (tag === 'stats') {
        process.stdout.write('\r\x1B[2K' + line)
        status = true
        continue
      }
      if ((tag !== 'notice' && tag !== 'installing') || !confirmed) {
        // dont print notice or installing after confirm
        process.stdout.write(clear + line + '\n')
      }
      status = false
      if (tag === 'final') return data
    }
  }

  static async runner(cmd) {
    const { json, arch, only, to, dhtBootstrap, yes } = cmd.flags
    const timeout = (cmd.flags.timeout || 30) * 1000
    const link = cmd.args.link ?? pkg.pear.platform.key
    const bootstrap = dhtBootstrap
      ? dhtBootstrap.split(',').map((tuple) => {
          const [host, port] = tuple.split(':')
          const int = +port
          if (Number.isInteger(int) === false) throw new Error(`Invalid port: ${port}`)
          return { host, port: int }
        })
      : undefined

    const rand = crypto.randomBytes(16).toString('hex')
    const base = path.join(os.tmpdir(), 'pear-install-' + rand)
    const corestore = new Corestore(base)
    const swarm = new Hyperswarm({ bootstrap })
    swarm.on('connection', (c) => corestore.replicate(c))

    const { drive } = plink.parse(link)
    swarm.join(crypto.discoveryKey(drive.key), { server: false, client: true })

    const canPrompt = !json && process.stdin.isTTY && process.stdout.isTTY

    try {
      let manualConfirm = false
      while (true) {
        const stream = new InstallCmd({
          link,
          arch,
          only,
          to,
          timeout,
          yes: yes || manualConfirm,
          corestore,
          swarm
        })
        const result = await InstallCmd.output(json, stream, manualConfirm)

        if (result.installed || json || !canPrompt) break
        if (result.confirmationRequired) {
          const confirmation = await InstallCmd.confirm()
          if (!confirmation) break
          manualConfirm = true
        } else {
          break
        }
      }
    } finally {
      await swarm.destroy()
      await corestore.close()
      fs.rmSync(base, { recursive: true, force: true })
    }
  }

  constructor(params) {
    super((...args) => this.#op(...args), params)
  }

  async #op(opts) {
    const install = new Install(opts)
    install.on('notice', (data) => {
      this.push({ tag: 'notice', data })
    })
    install.on('installing', (data) => {
      this.push({ tag: 'installing', data })
    })
    install.on('app', (data) => {
      this.push({ tag: 'app', data })
    })
    install.on('stats', (data) => {
      this.push({ tag: 'stats', data })
    })
    install.on('path', (data) => {
      this.push({ tag: 'path', data })
    })
    install.on('final', (data) => {
      this.final = data
    })
    try {
      await install.ready()
    } finally {
      await install.close()
    }
  }
}

async function confirm() {
  const { stdin, stdout } = process
  const input = new stdin.constructor(stdin.fd)
  let line = ''
  try {
    stdout.write('Continue to install? (y/N) ')
    for await (const chunk of input) {
      line += chunk.toString()
      const end = line.search(/[\r\n]/)
      if (end !== -1) {
        stdout.write('\n')
        return /^y(?:es)?$/i.test(line.slice(0, end).trim())
      }
    }
    return false
  } finally {
    input.destroy()
  }
}

InstallCmd.confirm = confirm

module.exports = InstallCmd
