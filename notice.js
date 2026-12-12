'use strict'
const { ERR_INVALID_MANIFEST } = require('pear-errors')

function text(value, multiline = false) {
  if (typeof value !== 'string') return ''
  const clean = value
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
  return multiline ? clean : clean.replace(/\s+/g, ' ')
}

module.exports = function notice({ name, productName, author, license, homepage, pear }, link) {
  link = text(link)
  const publisher = text(author?.name ?? author)
  const disclaimer = text(pear?.disclaimer?.text, true)
  const prompt = pear?.disclaimer?.prompt ?? false
  const terms = text(pear?.terms?.url)
  license = text(license)
  homepage = text(homepage)
  if (typeof prompt !== 'boolean' || (prompt && !disclaimer)) {
    throw ERR_INVALID_MANIFEST(
      'pear.disclaimer.prompt must be boolean and cannot request confirmation without a disclaimer'
    )
  }
  if (!(publisher || license || homepage || terms || disclaimer)) return { text: link, prompt }

  const lines = [text(productName) || text(name) || link]
  if (publisher) lines.push(`Publisher: ${publisher}`)
  lines.push(`License: ${license || 'not declared'}`)
  if (homepage) lines.push(`Docs: ${homepage}`)
  if (terms) lines.push(`Terms: ${terms}`)
  if (terms && pear.terms.inApp === true) {
    lines.push('You will be asked to accept the Terms of Service when you first open the app.')
  }
  if (disclaimer) lines.push('', disclaimer)
  return { text: lines.join('\n'), prompt }
}
