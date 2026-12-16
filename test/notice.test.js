'use strict'
const test = require('brittle')
const notice = require('../notice.js')

const link = 'pear://example'
const pkg = { name: 'pkg', productName: 'App' }
const publisher = { author: { name: 'Publisher' }, license: 'MIT', homepage: 'https://example.org' }
const detail = 'App\nLicense: not declared'
const terms = { url: 'https://example.org/terms', inApp: true }
const termsText = `${detail}\nTerms: ${terms.url}\nYou will be asked to accept the Terms of Service when you first open the app.`
const disclaimer = { text: 'Demo only.' }

for (const [label, fields, prompt, output] of [
  ['no details', {}, false, link],
  [
    'standard fields',
    publisher,
    false,
    'App\nPublisher: Publisher\nLicense: MIT\nDocs: https://example.org'
  ],
  ['disclaimer', { pear: { disclaimer } }, false, `${detail}\n\nDemo only.`],
  [
    'prompt',
    { pear: { disclaimer: { ...disclaimer, prompt: true } } },
    true,
    `${detail}\n\nDemo only.`
  ],
  ['in-app terms', { pear: { terms } }, false, termsText],
  ['both', { pear: { terms, disclaimer } }, false, `${termsText}\n\nDemo only.`]
]) {
  test('install notice: ' + label, (t) => {
    t.alike(notice({ ...pkg, ...fields }, link), { text: output, prompt })
  })
}

test('install notice rejects malformed prompts and strips terminal controls', (t) => {
  for (const disclaimer of [
    { text: '\x1b[31m', prompt: true },
    { text: 'Demo', prompt: 'true' }
  ]) {
    t.exception(() => notice({ pear: { disclaimer } }, link), /pear\.disclaimer\.prompt/)
  }
  t.alike(notice({ author: '\x1b[31mA\x1b[0m\r\u202ePublisher' }, link), {
    text: `${link}\nPublisher: A Publisher\nLicense: not declared`,
    prompt: false
  })
  t.alike(notice({ pear: { terms: { inApp: true } } }, link), { text: link, prompt: false })
})
