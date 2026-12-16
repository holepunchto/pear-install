'use strict'
const test = require('brittle')
const path = require('path')
const fs = require('fs')
const process = require('process')
const { spawn } = require('child_process')
const createTestnet = require('hyperdht/testnet')
const hypercoreCrypto = require('hypercore-crypto')
const hid = require('hypercore-id-encoding')
const plink = require('pear-link')
const { isWindows } = require('which-runtime')
const tmp = require('test-tmp')
const Corestore = require('corestore')
const Hyperdrive = require('hyperdrive')
const Hyperswarm = require('hyperswarm')
const Install = require('..')
const { seed, run, arch, bootstrapArg } = require('./helper')

test('successful bin install via testnet', { skip: isWindows }, async function (t) {
  t.timeout(60000)
  const testnet = await createTestnet(3, t.teardown)
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
    files: { ['/by-arch/' + arch + '/app/tbin']: 'BIN' }
  })
  const link = plink.serialize({ drive: { key } })
  const target = await tmp(t)
  const { events } = await run([
    '--json',
    '--to',
    target,
    '--dht-bootstrap',
    bootstrapArg(testnet),
    link
  ])
  const final = events.find((e) => e.tag === 'final')
  t.ok(final, 'final event emitted')
  t.is(final.data.success, true, 'success')
  t.is(fs.readFileSync(path.join(target, 'tbin'), 'utf8'), 'BIN', 'bin written to target')
})

test('JSON install shows the notice and requires --yes', { skip: isWindows }, async function (t) {
  t.timeout(60000)
  const testnet = await createTestnet(3, t.teardown)
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: {
      name: 'tbin',
      bin: 'cli.js',
      pear: { disclaimer: { text: 'Demo only.', prompt: true } }
    },
    files: { ['/by-arch/' + arch + '/app/tbin']: 'BIN' }
  })
  const link = plink.serialize({ drive: { key } })
  const target = await tmp(t)
  const args = ['--json', '--to', target, '--dht-bootstrap', bootstrapArg(testnet)]

  const refused = await run([...args, link])
  const refusedFinal = refused.events.find((e) => e.tag === 'final')
  t.is(refusedFinal?.data.success, false, 'install not confirmed')
  t.ok(refusedFinal?.data.confirmationRequired, 'final event flags confirmation required')
  t.is(refused.exitCode, 1)
  t.alike(fs.readdirSync(target), [], 'no files written without confirmation')

  const { events } = await run([...args, '--yes', link])
  const notice = events.find((e) => e.tag === 'notice')
  t.ok(notice, 'notice emitted')
  t.is(notice?.data.text, 'tbin\nLicense: not declared\n\nDemo only.')
  t.is(events.find((e) => e.tag === 'final')?.data.success, true)
  t.is(fs.readFileSync(path.join(target, 'tbin'), 'utf8'), 'BIN', 'bin written to target')
})

test('--to creates missing target directory', { skip: isWindows }, async function (t) {
  const testnet = await createTestnet(3, t.teardown)
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin', bin: 'cli.js' },
    files: { ['/by-arch/' + arch + '/app/tbin']: 'BIN' }
  })
  const link = plink.serialize({ drive: { key } })
  const target = path.join(await tmp(t), 'a', 'b')
  await run(['--to', target, '--dht-bootstrap', bootstrapArg(testnet), link])
  t.ok(fs.existsSync(path.join(target, 'tbin')))
})

test(
  'installs pinned version when link encodes a length (checkout)',
  { skip: isWindows },
  async function (t) {
    t.timeout(60000)
    const testnet = await createTestnet(3, t.teardown)
    const storage = await tmp(t)
    const corestore = new Corestore(storage)
    const drive = new Hyperdrive(corestore)
    await drive.ready()
    await drive.put(
      '/package.json',
      Buffer.from(
        JSON.stringify({ name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' })
      )
    )
    await drive.put('/by-arch/' + arch + '/app/tbin', Buffer.from('OLD'))
    const v1Length = drive.core.length
    await drive.put('/by-arch/' + arch + '/app/tbin', Buffer.from('NEW'))

    const swarm = new Hyperswarm({ bootstrap: testnet.bootstrap })
    swarm.on('connection', (c) => corestore.replicate(c))
    swarm.join(drive.discoveryKey, { server: true, client: false })
    await swarm.flush()
    t.teardown(async () => {
      await swarm.destroy()
      await drive.close()
      await corestore.close()
    })

    const link = plink.serialize({
      drive: { key: drive.core.key, fork: drive.core.fork, length: v1Length }
    })
    const target = await tmp(t)
    const { events } = await run([
      '--json',
      '--to',
      target,
      '--dht-bootstrap',
      bootstrapArg(testnet),
      link
    ])
    const final = events.find((e) => e.tag === 'final')
    t.ok(final, 'final event emitted')
    t.is(final.data.success, true, 'success')
    t.is(
      fs.readFileSync(path.join(target, 'tbin'), 'utf8'),
      'OLD',
      'installed the pinned version, not the latest'
    )
  }
)

test('notFound emits full pear:// link when platform binary missing', async function (t) {
  t.timeout(60000)
  const testnet = await createTestnet(3, t.teardown)
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
    files: {}
  })
  const link = plink.serialize({ drive: { key } })
  const target = await tmp(t)
  const { events } = await run([
    '--json',
    '--to',
    target,
    '--dht-bootstrap',
    bootstrapArg(testnet),
    link
  ])
  const final = events.find((e) => e.tag === 'final')
  const error = events.find((e) => e.tag === 'error')
  t.ok(final, 'final event emitted')
  t.is(final.data.success, false, 'failure')
  t.is(error?.data.code, 'ERR_NOT_FOUND', 'ERR_NOT_FOUND emitted')
  t.ok(error?.data.message.includes('pear://'), 'error message includes pear link')
  t.ok(
    error?.data.message.includes('/by-arch/' + arch + '/app/tbin'),
    'error message includes platform path'
  )
})

test('refuses to overwrite an existing install', { skip: isWindows }, async function (t) {
  t.timeout(60000)
  const testnet = await createTestnet(3, t.teardown)
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
    files: { ['/by-arch/' + arch + '/app/tbin']: 'NEW' }
  })
  const link = plink.serialize({ drive: { key } })
  const target = await tmp(t)
  fs.writeFileSync(path.join(target, 'tbin'), 'EXISTING')
  const { events } = await run([
    '--json',
    '--to',
    target,
    '--dht-bootstrap',
    bootstrapArg(testnet),
    link
  ])
  const final = events.find((e) => e.tag === 'final')
  const error = events.find((e) => e.tag === 'error')
  t.ok(final, 'final event emitted')
  t.is(final.data.success, false, 'failure')
  t.is(error?.data.code, 'ERR_EXISTS', 'ERR_EXISTS emitted')
  t.ok(
    error?.data.message.includes('Refusing to overwrite existing'),
    'error message reports refusal'
  )
  t.ok(
    error?.data.message.includes(path.join(target, 'tbin')),
    'error message lists existing target path'
  )
  t.is(fs.readFileSync(path.join(target, 'tbin'), 'utf8'), 'EXISTING', 'existing file untouched')
})

test('invalid port in --dht-bootstrap reaches bail handler', async function (t) {
  const { bail: info } = await run([
    '--dht-bootstrap',
    '127.0.0.1:nope',
    'pear://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  ])
  t.ok(info, 'bail handler invoked')
  t.is(info.err?.message, 'Invalid port: nope')
})

test('link with pathname emits error event', async function (t) {
  const key = hid.encode(hypercoreCrypto.keyPair().publicKey)
  const link = `pear://${key}/some/path`
  const { events } = await run(['--json', link])
  const error = events.find((e) => e.tag === 'error')
  t.ok(error, 'error event emitted')
  t.is(error.data.message, 'Link must not have pathname')
})

test(
  'non-json output prints installing, app and Installed',
  { skip: isWindows },
  async function (t) {
    t.timeout(60000)
    const testnet = await createTestnet(3, t.teardown)
    const key = await seed(t, {
      bootstrap: testnet.bootstrap,
      manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
      files: { ['/by-arch/' + arch + '/app/tbin']: 'BIN' }
    })
    const link = plink.serialize({ drive: { key } })
    const target = await tmp(t)
    const { stdout } = await run(['--to', target, '--dht-bootstrap', bootstrapArg(testnet), link])
    t.ok(stdout.includes('Installing...'), 'installing message printed')
    t.ok(stdout.includes('App: tbin'), 'app message printed')
    t.ok(stdout.includes('Installed.'), 'final installed message printed')
  }
)

test(
  'non-json output prints Not found for missing platform binary',
  { skip: isWindows },
  async function (t) {
    t.timeout(60000)
    const testnet = await createTestnet(3, t.teardown)
    const key = await seed(t, {
      bootstrap: testnet.bootstrap,
      manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
      files: {}
    })
    const link = plink.serialize({ drive: { key } })
    const target = await tmp(t)
    const { stdout } = await run(['--to', target, '--dht-bootstrap', bootstrapArg(testnet), link])
    t.ok(stdout.includes('Not found: pear://'), 'not found message printed')
  }
)

test('non-json output prints unsupported platform failure', async function (t) {
  t.timeout(60000)
  const testnet = await createTestnet(3, t.teardown)
  const otherArch = arch === 'darwin-arm64' ? 'linux-arm64' : 'darwin-arm64'
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
    files: { ['/by-arch/' + otherArch + '/app/tbin']: 'BIN' }
  })
  const link = plink.serialize({ drive: { key } })
  const target = await tmp(t)
  const { stdout } = await run(['--to', target, '--dht-bootstrap', bootstrapArg(testnet), link])
  t.ok(
    stdout.includes(
      `Target platform ${arch} was not found in application drive.\nAvailable: ${otherArch}`
    ),
    'hint'
  )
})

test(
  'non-json output prints Refusing to overwrite for existing target',
  { skip: isWindows },
  async function (t) {
    t.timeout(60000)
    const testnet = await createTestnet(3, t.teardown)
    const key = await seed(t, {
      bootstrap: testnet.bootstrap,
      manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
      files: { ['/by-arch/' + arch + '/app/tbin']: 'BIN' }
    })
    const link = plink.serialize({ drive: { key } })
    const target = await tmp(t)
    fs.writeFileSync(path.join(target, 'tbin'), 'EXISTING')
    const { stdout } = await run(['--to', target, '--dht-bootstrap', bootstrapArg(testnet), link])
    t.ok(stdout.includes('Refusing to overwrite existing'), 'refusing message printed')
    t.ok(stdout.includes('manually remove then rerun'), 'fix hint printed')
  }
)

test('_move falls back to copy+rm on EXDEV', { skip: isWindows }, async function (t) {
  t.timeout(60000)
  const testnet = await createTestnet(3, t.teardown)
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
    files: { ['/by-arch/' + arch + '/app/tbin']: 'BIN' }
  })
  const link = plink.serialize({ drive: { key } })
  const target = await tmp(t)
  const renameSync = fs.renameSync
  fs.renameSync = function () {
    const err = new Error('cross-device link not permitted')
    err.code = 'EXDEV'
    throw err
  }
  t.teardown(() => {
    fs.renameSync = renameSync
  })
  const { events } = await run([
    '--json',
    '--to',
    target,
    '--dht-bootstrap',
    bootstrapArg(testnet),
    link
  ])
  const final = events.find((e) => e.tag === 'final')
  t.is(final?.data?.success, true, 'install succeeded via copy+rm fallback')
  t.is(fs.readFileSync(path.join(target, 'tbin'), 'utf8'), 'BIN', 'bin content copied to target')
})

test('throws when corestore is missing', function (t) {
  t.exception(
    () => new Install({ link: 'pear://x', swarm: {} }),
    /corestore is required/,
    'corestore is mandatory'
  )
})

test('throws when swarm is missing', function (t) {
  t.exception(
    () => new Install({ link: 'pear://x', corestore: {} }),
    /swarm is required/,
    'swarm is mandatory'
  )
})

test('accepts injected corestore and swarm', { skip: isWindows }, async function (t) {
  t.timeout(60000)
  const testnet = await createTestnet(3, t.teardown)
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
    files: { ['/by-arch/' + arch + '/app/tbin']: 'BIN' }
  })
  const storage = await tmp(t)
  const corestore = new Corestore(storage)
  await corestore.ready()
  const swarm = new Hyperswarm({ bootstrap: testnet.bootstrap })
  swarm.on('connection', (c) => corestore.replicate(c))
  swarm.join(hypercoreCrypto.discoveryKey(key), { server: false, client: true })
  t.teardown(async () => {
    await swarm.destroy()
    await corestore.close()
  })
  const link = plink.serialize({ drive: { key } })
  const target = await tmp(t)
  const install = new Install({
    link,
    to: target,
    bootstrap: testnet.bootstrap,
    corestore,
    swarm
  })
  await install.ready()
  t.is(fs.readFileSync(path.join(target, 'tbin'), 'utf8'), 'BIN', 'bin written to target')
  await install.close()
  t.is(corestore.closed, false, 'injected corestore not closed by install')
  t.is(swarm.destroyed, false, 'injected swarm not destroyed by install')
})

test('injected corestore reused for second install', { skip: isWindows }, async function (t) {
  t.timeout(60000)
  const testnet = await createTestnet(3, t.teardown)
  const keyA = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin-a', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
    files: { ['/by-arch/' + arch + '/app/tbin-a']: 'A' }
  })
  const keyB = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin-b', version: '1.0.0', upgrade: 'pear://y', bin: 'cli.js' },
    files: { ['/by-arch/' + arch + '/app/tbin-b']: 'B' }
  })
  const storage = await tmp(t)
  const corestore = new Corestore(storage)
  await corestore.ready()
  const swarm = new Hyperswarm({ bootstrap: testnet.bootstrap })
  swarm.on('connection', (c) => corestore.replicate(c))
  t.teardown(async () => {
    await swarm.destroy()
    await corestore.close()
  })
  const targetA = await tmp(t)
  const targetB = await tmp(t)

  swarm.join(hypercoreCrypto.discoveryKey(keyA), { server: false, client: true })
  const first = new Install({
    link: plink.serialize({ drive: { key: keyA } }),
    to: targetA,
    bootstrap: testnet.bootstrap,
    corestore,
    swarm
  })
  await first.ready()
  await first.close()
  t.is(fs.readFileSync(path.join(targetA, 'tbin-a'), 'utf8'), 'A', 'first install wrote bin')

  swarm.join(hypercoreCrypto.discoveryKey(keyB), { server: false, client: true })
  const second = new Install({
    link: plink.serialize({ drive: { key: keyB } }),
    to: targetB,
    bootstrap: testnet.bootstrap,
    corestore,
    swarm
  })
  await second.ready()
  await second.close()
  t.is(fs.readFileSync(path.join(targetB, 'tbin-b'), 'utf8'), 'B', 'second install wrote bin')
})

test('permission denied when target dir is read-only', { skip: isWindows }, async function (t) {
  t.timeout(60000)
  const testnet = await createTestnet(3, t.teardown)
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
    files: { ['/by-arch/' + arch + '/app/tbin']: 'BIN' }
  })
  const link = plink.serialize({ drive: { key } })
  const target = await tmp(t)
  fs.chmodSync(target, 0o555)
  t.teardown(() => {
    try {
      fs.chmodSync(target, 0o755)
    } catch {}
  })
  const { events, stdout } = await run([
    '--to',
    target,
    '--dht-bootstrap',
    bootstrapArg(testnet),
    link
  ])
  // since no --json, events is empty; assert via stdout
  t.is(events.length, 0, 'no json events (non-json mode)')
  t.ok(stdout.includes('Permission denied'), 'permission message printed')
})

test('_detectShellConfig does not throw when SHELL is unset', { skip: isWindows }, function (t) {
  const install = new Install({ link: 'pear://x', corestore: {}, swarm: {} })
  let cfg
  t.execution(() => {
    cfg = install._detectShellConfig(undefined)
  }, 'does not throw with SHELL unset')
  t.is(cfg.shell, '', 'shell falls back to empty string')
  t.ok(cfg.configFile.endsWith('.profile'), 'defaults to ~/.profile config file')
})

test('_detectShellConfig derives shell name from SHELL', { skip: isWindows }, function (t) {
  const install = new Install({ link: 'pear://x', corestore: {}, swarm: {} })
  const cfg = install._detectShellConfig('/usr/bin/zsh')
  t.is(cfg.shell, 'zsh', 'shell basename extracted from SHELL')
})

test('force install overwrites a running executable', async function (t) {
  t.timeout(120000)

  const ext = isWindows ? '.exe' : ''
  const testnet = await createTestnet(3, t.teardown)
  const key = await seed(t, {
    bootstrap: testnet.bootstrap,
    manifest: { name: 'tbin', version: '1.0.0', upgrade: 'pear://x', bin: 'cli.js' },
    files: { ['/by-arch/' + arch + '/app/tbin' + ext]: 'UPGRADED' }
  })

  const target = await tmp(t)
  const dest = path.join(target, 'tbin' + ext)
  const args = isWindows ? ['-n', '999', '127.0.0.1'] : []

  if (isWindows) {
    const system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    fs.copyFileSync(path.join(system32, 'ping.exe'), dest)
  } else {
    fs.writeFileSync(dest, '#!/bin/sh\nexec sleep 90\n')
    fs.chmodSync(dest, 0o755)
  }

  const child = spawn(dest, args, { stdio: 'ignore' })
  t.teardown(() => child.kill())

  t.ok(child.pid > 0, 'destination executable is running')

  if (isWindows) {
    const blocked = path.join(target, 'blocked' + ext)
    fs.writeFileSync(blocked, 'BLOCKED')
    t.exception(() => fs.renameSync(blocked, dest), 'plain overwrite of a running image is refused')
  }

  const path0 = process.env.PEAR_INSTALL_NO_PATH
  process.env.PEAR_INSTALL_NO_PATH = '1'
  t.teardown(() => {
    process.env.PEAR_INSTALL_NO_PATH = path0 === undefined ? '' : path0
  })

  const storage = await tmp(t)
  const corestore = new Corestore(storage)
  await corestore.ready()
  const swarm = new Hyperswarm({ bootstrap: testnet.bootstrap })
  swarm.on('connection', (c) => corestore.replicate(c))
  swarm.join(hypercoreCrypto.discoveryKey(key), { server: false, client: true })
  t.teardown(async () => {
    await swarm.destroy()
    await corestore.close()
  })

  const link = plink.serialize({ drive: { key } })
  const install = new Install({ link, to: target, force: true, corestore, swarm })

  await install.ready()
  t.is(fs.readFileSync(dest, 'utf8'), 'UPGRADED', 'running executable replaced by drive bytes')
  await install.close()
})
