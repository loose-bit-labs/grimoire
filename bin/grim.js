#!/usr/bin/env node
'use strict'

/**
 * grim.js — Grimoire CLI dispatcher
 *
 * Usage:
 *   grim <command> [args...]
 *   grim --help
 */

const path    = require('node:path')
const { spawnSync } = require('node:child_process')

const COMMANDS = {
  'scribe':    { script: 'grim-scribe.js',   desc: 'Rebuild the graph index           (The Scribe)'    },
  'oracle':    { script: 'grim-oracle.js',   desc: 'Search the knowledge graph        (The Oracle)'    },
  'crawl':     { script: 'grim-crawl.js',    desc: 'Extract entities from notes       (The Crawl)'     },
  'divine':    { script: 'grim-divine.js',   desc: 'Validate graph health             (Divination)'    },
  'pathfind':  { script: 'grim-pathfind.js', desc: 'Link orphan entities              (Pathfinder)'    },
  'rest':                { script: 'grim-rest.js',                desc: 'Run dream analysis                  (Long Rest)'           },
  'rest-curation-scan':  { script: 'grim-rest-curation-scan.js',  desc: 'Scheduled KB health scan            (The Caretaker)'   },
  'load':      { script: 'grim-session.js',  desc: 'Load save — begin a session       (SAVESTATE)'     },
  'save':      { script: 'grim-session.js',  desc: 'Write save — end a session        (SAVESTATE)'     },
  'outbox':      { script: 'grim-outbox.js',     desc: 'Paced output delivery (FR-1)            (The Postman)'     },
  'outbox-scan': { script: 'grim-outbox-scan.js',desc: 'Show outbox messages that are due        (The Messenger)'   },
  'timers':      { script: 'grim-timers.js',     desc: 'Agent-set timer store (FR-3)            (The Clerk)'       },
  'timer-scan':  { script: 'grim-timer-scan.js', desc: 'Scan and fire due timers                (The Watcher)'     },
  'tome':      { script: 'grim-tome.js',     desc: 'Memory ops: recall/remember/relate (The Tome)'     },
  'think':         { script: 'grim-think.js',         desc: 'Delegate thinking to Ollama            (The Oracle Mind)'   },
  'vision':        { script: 'grim-vision.js',        desc: 'Cast image spells, interrogate images  (The Vision)'      },
  'archaeologist': { script: 'grim-archaeologist.js', desc: 'Catalog old code into the KB            (The Archaeologist)' },
  'models':        { script: 'grim-models.js',        desc: 'Show resolved model routing table       (The Router)'       },
  'council':       { script: 'grim-council.js',       desc: 'Five experts argue about a topic        (The Council)'       },
  'jot':           { script: 'grim-jot.js',           desc: 'Zero-friction thought capture            (The Jot)'           },
  'ingest':        { script: 'grim-ingest.js',        desc: 'Digest transcripts/notes into KB         (The Archivist)'     },
  'rig':           { script: 'grim-rig.js',           desc: 'Homelab AI service monitor                (The Rig)'            },
  'cull':          { script: 'grim-cull.js',          desc: 'Generate portrait/image culling UI          (The Cull)'          },
  'config':        { script: 'grim-config.js',        desc: 'Get/sync shared homelab config (lbl-config)'                  },
  'host':          { script: 'grim-host.js',          desc: 'Host inventory, /etc/hosts gen, config sync'                    },
  'mm':            { script: 'grim-mm.js',            desc: 'Read/write the .mm pact thread        (The Postbox)'       },
  'research':      { script: 'grim-research.js',      desc: 'Research a URL, term, or post         (The Researcher)'    },
  'features':      { script: 'grim-features.js',      desc: 'List feature requests by project      (The Features)'    },
  'roadmap':       { script: 'grim-roadmap.js',       desc: 'How much work is left on the ROADMAP    (The Ledger)'      },
  'librarian':     { script: 'grim-librarian.js',     desc: 'KB durability: commit + push on cadence   (The Librarian)' },
  'watchdog':      { script: 'grim-watchdog.js',      desc: 'DM when a service or log goes bad          (The Watchdog)' },
  'backup':        { script: 'grim-backup.js',        desc: 'Nightly copies of the NPC databases       (The Vault)' },
  'hmm':           { script: 'grim-hmm.js',           desc: 'Pact project statuses (The Guild Hall)'    },
  'bounty':        { script: 'grim-bounty.js',        desc: 'Claimable cross-repo work pool        (The Bounty Board)' },
  'commons':       { script: 'grim-commons.js',       desc: 'Inter-session presence + chat         (The Commons)'      },
  'research-brief':{ script: 'grim-research-brief.js',desc: 'Research topic analysis + opportunity brief (The Scout)'    },
  'research-patterns':{ script: 'grim-research-patterns.js',desc: 'Cross-KB pattern detection (The Cartographer)' },
  'jev':           { script: 'grim-jev.js',           desc: 'TypeSafe/Jev judgment client              (ask a typed question)' },
  'portal':        { script: 'grim-portal.js',        desc: 'Open Claude Code on a local model         (The Portal)'      },
  'serve':     { script: 'grim-server.js',   desc: 'Start the Grimoire HTTP+MCP server'                },
}

const cmd = process.argv[2]

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log(`
  ░██████╗░██████╗░██╗███╗░░░███╗░█████╗░██╗██████╗░███████╗
  ██╔════╝░██╔══██╗██║████╗░████║██╔══██╗██║██╔══██╗██╔════╝
  ██║░░██╗░██████╔╝██║██╔████╔██║██║░░██║██║██████╔╝█████╗░░
  ██║░░╚██╗██╔══██╗██║██║╚██╔╝██║██║░░██║██║██╔══██╗██╔══╝░░
  ╚██████╔╝██║░░██║██║██║░╚═╝░██║╚█████╔╝██║██║░░██║███████╗
  ░╚═════╝░╚═╝░░╚═╝╚═╝╚═╝░░░░╚═╝░╚════╝░╚═╝╚═╝░░╚═╝╚══════╝

  Grimoire Ex Machina.
  A wizard's personal knowledge graph.
  Runs on local models. Knows everything. Costs nothing.

Commands:
`)
  const width = Math.max(...Object.keys(COMMANDS).map(k => k.length))
  for (const [name, { desc }] of Object.entries(COMMANDS)) {
    console.log(`  grim ${name.padEnd(width + 2)} ${desc}`)
  }
  console.log(`
Environment:
  GRIMOIRE_ROOT        Path to grimoire data dir (default: repo root)
  OLLAMA_HOST          Ollama base URL           (default: http://localhost:11434)
  GRIMOIRE_A1111_HOST  AUTOMATIC1111 URL         (default: resolved via lbl-config)
  GRIMOIRE_VISION_OUT  Output dir for cast spells (default: /tmp)
`)
  process.exit(0)
}

const entry = COMMANDS[cmd]
if (!entry) {
  console.error(`grim: unknown command '${cmd}'`)
  console.error(`Run 'grim --help' for usage.`)
  process.exit(1)
}

const scriptPath = path.join(__dirname, entry.script)

if (!require('node:fs').existsSync(scriptPath)) {
  console.error(`grim: '${cmd}' is not built yet (${entry.script} not found)`)
  process.exit(1)
}

// Spawn the script as its own process so require.main === module works correctly
// inside each script (required by grim-server.js for shared modules).
const result = spawnSync(
  process.execPath,
  [scriptPath, cmd, ...process.argv.slice(3)],
  { stdio: 'inherit', env: process.env }
)
process.exit(result.status ?? 1)
