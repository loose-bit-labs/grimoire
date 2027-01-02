'use strict'

/**
 * qwen-hook — give Qwen Code the Commons mail check Claude Code gets from the plugin.
 *
 * Adds one UserPromptSubmit hook to ~/.qwen/settings.json; its output joins the prompt.
 * Everything else in the file is left alone, and a file we cannot parse is not touched.
 */

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const COMMAND = '"$HOME/.grimoire/bin/node" "$HOME/.grimoire/bin/grim-commons.js" news --quiet'

// {} if there is no file; throws if it can't be read or parsed, so nobody overwrites it
function readSettings (file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`${file}: ${e.message}`)
    return {}
  }
}

function writeSettings (file, settings) {
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file   // keep a symlinked settings file a symlink
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target + '.tmp', JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(target + '.tmp', target)
}

// → 'added' | 'present'; throws if the settings can't be read, parsed or written
function ensureMailHook (file = path.join(os.homedir(), '.qwen', 'settings.json')) {
  const settings = readSettings(file)
  const groups = settings.hooks?.UserPromptSubmit || []
  if (groups.some(g => (g.hooks || []).some(h => String(h.command).includes('grim-commons')))) return 'present'

  settings.hooks = {
    ...settings.hooks,
    UserPromptSubmit: [...groups, { hooks: [{ type: 'command', name: 'grimoire-mail', command: COMMAND, timeout: 15 }] }],
  }
  writeSettings(file, settings)
  return 'added'
}

module.exports = { ensureMailHook, readSettings, writeSettings }
