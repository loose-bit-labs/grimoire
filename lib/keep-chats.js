#!/usr/bin/env node
'use strict'

/**
 * keep-chats — stop Claude Code and Qwen Code deleting old chats.
 *
 * Both have a cleanupPeriodDays setting that defaults to 30:
 *   Claude Code  cleanupPeriodDays          deletes old transcripts
 *   Qwen Code    general.cleanupPeriodDays  deletes subagent transcripts, /rewind backups and debug
 *                                           logs; its main chats are kept (checked in 0.33.1)
 * Neither has an "off" value (Claude Code rejects 0, Qwen Code treats it as one hour), so this sets
 * a very long time. A longer value that is already there is left alone.
 */

const os = require('node:os')
const path = require('node:path')
const { readSettings, writeSettings } = require('./qwen-hook')

const DAYS = 36500   // 100 years

// → 'kept' | 'set'; throws if the settings can't be read, parsed or written
function keepChats (file, section) {
  const settings = readSettings(file)
  const where = section ? (settings[section] ??= {}) : settings
  if (where.cleanupPeriodDays >= DAYS) return 'kept'
  where.cleanupPeriodDays = DAYS
  writeSettings(file, settings)
  return 'set'
}

if (require.main === module) {
  for (const [dir, section] of [['.claude', null], ['.qwen', 'general']]) {
    const file = path.join(os.homedir(), dir, 'settings.json')
    try {
      console.log(`  ${file}: ${keepChats(file, section) === 'set' ? `now keeps chats for ${DAYS} days` : 'already keeps chats'}`)
    } catch (e) {
      console.error(`  ${e.message}`)
      process.exitCode = 1
    }
  }
}

module.exports = { keepChats, DAYS }
