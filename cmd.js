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
const { ERR_INVALID_INPUT, ERR_OPERATION_FAILED } = require('pear-errors')
const pkg = require('./package.json')
const Install = require('.')

const down = isWindows ? '↓' : '⬇'

class InstallCmd extends Opstream {
  static outputs = {
    notice: ({ text }) => text,
    confirmation: () => 'Continue to install? yes (--yes)',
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
    final({ success, message }) {
      if (success) return 'Installed.'
      return message ?? 'Failed'
    }
  }
  static async output(json, stream) {
    let status = false
    for await (const { tag, data } of stream) {
      if (tag === 'final' && data.success === false) process.exitCode = 1
      if (json) {
        process.stdout.write(JSON.stringify({ cmd: 'install', tag, data }) + '\n')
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
      process.stdout.write(clear + line + '\n')
      status = false
      if (tag === 'final') return data
    }
  }

  static async runner(cmd, run) {
    const { json, dhtBootstrap } = cmd.flags
    const link = plink.normalize(cmd.args.link ?? pkg.pear.platform.key)
    const install = (run) => InstallCmd.output(json, reviewAndInstall(link, cmd.flags, run))
    if (run) return install(run)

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

    try {
      const { drive } = plink.parse(link)
      swarm.join(crypto.discoveryKey(drive.key), { server: false, client: true })
      return await install((opts) => new InstallCmd({ ...opts, corestore, swarm }))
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

async function* reviewAndInstall(link, { arch, only, to, timeout, yes, json }, run) {
  const opts = { arch, only, to, timeout: (timeout || 30) * 1000 }
  try {
    let review
    // Omit `link` so an older sidecar cannot mistake a review for an install.
    for await (const { tag, data } of run({ reviewLink: link, ...opts })) {
      if (tag === 'error') throw data
      if (tag === 'final') review = data
    }
    if (
      !review?.success ||
      typeof review.notice?.prompt !== 'boolean' ||
      !review.verlink ||
      !review.manifestHash
    ) {
      throw ERR_OPERATION_FAILED('Unable to review this install.')
    }
    const { notice, verlink, manifestHash } = review
    yield { tag: 'notice', data: notice }
    if (notice.prompt) {
      if (yes) yield { tag: 'confirmation', data: { source: '--yes' } }
      else {
        if (json || !process.stdin.isTTY || !process.stdout.isTTY) {
          throw ERR_INVALID_INPUT('Install requires confirmation. Pass --yes to continue.')
        }
        if (!(await confirm())) throw ERR_OPERATION_FAILED('Install cancelled.')
      }
    }
    for await (const event of run({ link: verlink, manifestHash, ...opts })) {
      if (!json && (event.tag === 'installing' || event.tag === 'app')) continue
      if (!json && event.tag === 'stats' && !process.stdout.isTTY) continue
      yield event
    }
  } catch ({ code, message, stack, info }) {
    yield { tag: 'error', data: { code, message, stack, info, success: false } }
    yield { tag: 'final', data: { success: false } }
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
      if (end !== -1) return /^y(?:es)?$/i.test(line.slice(0, end).trim())
    }
    return false
  } finally {
    input.destroy()
  }
}

module.exports = InstallCmd
