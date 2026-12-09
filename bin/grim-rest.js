#!/usr/bin/env node
'use strict'

/**
 * grim-rest.js — Long Rest
 *
 * Nightly dream analysis. Sends graph state to Ollama for deep reflection:
 * gaps, missing connections, patterns, stale threads.
 * Writes output as a meta-dream entity.
 *
 * In D&D terms: the party camps, recovers, and the GM preps the next session.
 *
 * Local only.
 *
 * CLI:
 *   grim rest             Run dream analysis, write meta-dream entity
 *   grim rest --json      Machine-readable output
 *   grim rest --dry-run   Print analysis without saving
 */

const minimist = require('minimist')
const { ask }         = require('./model-ask')
const { loadGraph }   = require('../lib/graph')
const { writeEntity } = require('../lib/entities')
const { scribe }      = require('./grim-scribe')
const { requireMode } = require('../lib/env')

requireMode('local')

// ── Dream prompt ──────────────────────────────────────────────────────────────

const GM_SYSTEM = `You are the GM — the Game Master of this knowledge graph. You know everything that's been recorded. You think slowly, in systems and consequences. You surface what matters. Your output is JSON. Respond in English only.`

function dreamPrompt(stats, recentIds, orphanSample, denseTags, filed = []) {
  return `Analyze this knowledge graph state and dream about what it means.

GRAPH STATS:
${JSON.stringify(stats, null, 2)}

RECENTLY MODIFIED ENTITIES (last 24h):
${JSON.stringify(recentIds, null, 2)}

ORPHAN SAMPLE (unconnected entities):
${JSON.stringify(orphanSample, null, 2)}

DENSEST TAGS (most entities):
${JSON.stringify(denseTags, null, 2)}
${filed.length ? `\nTOPICS FILED BY SESSIONS FOR THIS DREAM (think about each; reflect them in patterns/gaps/suggestions):\n${filed.map(d => `- (${d.name}) ${d.text}`).join('\n')}\n` : ''}
Return a JSON object with:
{
  "summary": "2-3 sentence overview of what the graph reveals",
  "patterns": ["pattern or theme you observe"],
  "gaps": ["missing connections or underrepresented areas"],
  "suggestions": ["concrete actions to improve the graph"],
  "staleThreads": ["topics that haven't been updated but seem important"],
  "insight": "one surprising or non-obvious observation"
}`
}

// ── Curation pass (FR-4, phase 106) ────────────────────────────────────────
//
// Deterministic scan of the KB for stale, orphaned, and redundant entities.
// Produces a structured report: flagged entities, merge suggestions,
// orphan count, decay scores. Nothing is deleted — flagged entities are
// presented for human review.

function findOrphans(graph) {
	const connected = new Set()
	for (const edge of graph.edges) { connected.add(edge.from); connected.add(edge.to) }
	return Object.entries(graph.entities)
		.filter(([id]) => !connected.has(id))
		.map(([id, e]) => ({ id, name: e.name, type: e['@type'], tags: e.tags || [] }))
}

function findStale(graph) {
	const now = Date.now()
	// Build set of referenced entity IDs
	const referenced = new Set()
	for (const edge of graph.edges) { referenced.add(edge.from); referenced.add(edge.to) }

	return Object.entries(graph.entities)
		.filter(([, e]) => e['@type'] !== 'Dream') // skip meta/dream entities
		.map(([id, e]) => {
			const isOrphan = !referenced.has(id)
			const neverVerified = !e.metadata?.lastVerified
			// Age from lastVerified (if set) or dateCreated, else unknown
			let ageDays = 0
			if (e.metadata?.lastVerified) {
				ageDays = Math.floor((now - Date.parse(e.metadata.lastVerified)) / (24 * 60 * 60 * 1000))
			} else if (e.metadata?.dateCreated) {
				ageDays = Math.floor((now - Date.parse(e.metadata.dateCreated)) / (24 * 60 * 60 * 1000))
			}
			// Decay score: orphans + unverified decay fastest
			let decay = 0
			if (isOrphan && neverVerified) decay = 1.0
			else if (isOrphan) decay = 0.7
			else if (neverVerified && ageDays > 30) decay = 0.5
			else if (ageDays > 90) decay = 0.3
			return {
				id, name: e.name, type: e['@type'],
				ageDays, decay: +decay.toFixed(2),
				reasons: [
					isOrphan && 'orphaned',
					neverVerified && 'unverified',
					ageDays > 90 && 'old',
				].filter(Boolean),
			}
		})
		.filter(e => e.decay > 0) // flag anything with a decay score
		.sort((a, b) => b.decay - a.decay)
}

function findSimilarPairs(graph) {
	const entities = Object.entries(graph.entities).filter(([, e]) => e['@type'] !== 'Dream')
	const pairs = []

	// Group by first word of name (very coarse)
	const byFirstWord = new Map()
	for (const [id, e] of entities) {
		const first = (e.name || '').split(/\s/)[0]?.toLowerCase()
		if (!first) continue
		const bucket = byFirstWord.get(first) || []
		bucket.push({ id, name: e.name, type: e['@type'], tags: e.tags || [] })
		byFirstWord.set(first, bucket)
	}

	// Within each bucket, check for overlaps
	for (const [, bucket] of byFirstWord) {
		if (bucket.length < 2) continue
		for (let i = 0; i < bucket.length; i++) {
			for (let j = i + 1; j < bucket.length; j++) {
				const a = bucket[i], b = bucket[j]
				// Count shared tags
				const sharedTags = a.tags.filter(t => b.tags.includes(t)).length
				// Normalize names for substring check
				const na = a.name.toLowerCase().replace(/[^a-z0-9]/g, '')
				const nb = b.name.toLowerCase().replace(/[^a-z0-9]/g, '')
				const isSub = na.includes(nb) || nb.includes(na)
				if (sharedTags >= 5 || (isSub && Math.max(a.name.length, b.name.length) > 20)) {
					pairs.push({
						aId: a.id, aName: a.name,
						bId: b.id, bName: b.name,
						sharedTags, isSub,
						reason: isSub ? 'substring' : 'shared_tags',
					})
				}
			}
		}
	}
	return pairs
}

async function curate() {
	const graph = await loadGraph()
	const orphans = findOrphans(graph)
	const stale = findStale(graph)
	const similar = findSimilarPairs(graph)

	return {
		summary: {
			entities: Object.keys(graph.entities).length,
			edges: graph.edges.length,
			orphans: orphans.length,
			stale: stale.length,
			mergeSuggestions: similar.length,
		},
		orphans,
		stale,
		mergeSuggestions: similar,
	}
}

// ── Core ──────────────────────────────────────────────────────────────────────

// Topics sessions filed via `grim commons dream`. Dry runs only look; real runs take them.
// Never fatal — the dream is fine without them.
async function takeFiledDreams(peekOnly) {
  try {
    const base = require('../lib/env').lblEndpoint('grimoire')
    if (!base) return []
    const res = await fetch(new URL(peekOnly ? '/api/commons/dreams' : '/api/commons/dreams/take', base),
      { method: peekOnly ? 'GET' : 'POST', signal: AbortSignal.timeout(5000) })
    return (await res.json()).dreams || []
  } catch { return [] }
}

async function longRest({ dryRun = false } = {}) {
  const graph = await loadGraph()
  const now   = new Date()
  const meta  = graph._meta || {}

  // Graph stats for the prompt
  const stats = {
    entityCount: meta.entityCount || Object.keys(graph.entities).length,
    edgeCount:   meta.edgeCount   || graph.edges.length,
    tagCount:    meta.tagCount    || Object.keys(graph.tags).length,
    builtAt:     meta.builtAt,
  }

  // Entities modified in last 24h
  const cutoff = new Date(now - 24 * 60 * 60 * 1000).toISOString()
  const recentIds = Object.entries(graph.entities)
    .filter(([, e]) => (e.file && true)) // we don't have mtime in the index easily
    .slice(0, 10)
    .map(([id, e]) => ({ id, name: e.name, type: e['@type'] }))

  // Orphan sample
  const connected = new Set()
  for (const edge of graph.edges) { connected.add(edge.from); connected.add(edge.to) }
  const orphanSample = Object.entries(graph.entities)
    .filter(([id]) => !connected.has(id))
    .slice(0, 15)
    .map(([id, e]) => ({ id, name: e.name, type: e['@type'] }))

  // Densest tags
  const denseTags = Object.entries(graph.tags)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 10)
    .map(([tag, ids]) => ({ tag, count: ids.length }))

  stats.orphanCount = Object.keys(graph.entities).length - connected.size

  console.log(`\n  Long Rest begins...\n`)
  process.stdout.write(`  The GM is dreaming... `)

  const raw = await ask({
    prompt:  dreamPrompt(stats, recentIds, orphanSample, denseTags, await takeFiledDreams(dryRun)),
    system:  GM_SYSTEM,
    task:    'dreaming',
    json:    true,
    timeout: 300000,  // 5 min — thinking models need time on complex prompts
  })

  console.log('done.\n')

  // Garble check — reject if non-ASCII ratio exceeds 5% (repetition collapse, multilingual drift)
  const nonAscii = (raw.match(/[^\x00-\x7F]/g) || []).length
  if (nonAscii / Math.max(raw.length, 1) > 0.05) {
    console.error(`  Dream generation failed: garbled output (${nonAscii} non-ASCII chars in ${raw.length} total). Not saving.`)
    console.error(`  Raw preview: ${raw.slice(0, 200)}`)
    process.exit(1)
  }

  let dream = {}
  try {
    dream = JSON.parse(raw)
  } catch {
    const stripped = raw.replace(/^```(?:json)?\n?/m, '').replace(/\n?```$/m, '').trim()
    try { dream = JSON.parse(stripped) } catch {
      dream = { summary: raw.slice(0, 500), error: 'parse_failed' }
    }
  }

  const dateStr = now.toISOString().slice(0, 10)
  const dreamEntity = {
    '@type':      'Dream',
    '@id':        `meta_dream_${dateStr.replace(/-/g, '_')}`,
    name:         `Long Rest — ${dateStr}`,
    description:  dream.summary || '',
    summary:      dream.summary,
    patterns:     dream.patterns  || [],
    gaps:         dream.gaps      || [],
    suggestions:  dream.suggestions || [],
    staleThreads: dream.staleThreads || [],
    insight:      dream.insight   || '',
    graphStats:   stats,
    tags:         ['meta/dream'],
    relationships: {},
    metadata: { dateCreated: dateStr, source: 'long-rest' },
  }

  if (!dryRun) {
    writeEntity(dreamEntity, graph)
    scribe()
    console.log(`  Dream saved: ${dreamEntity['@id']}`)
  }

  return { dream: dreamEntity, stats }
}

// ── CLI ───────────────────────────────────────────────────────────────────────

async function main() {
  // grim.js dispatches as: script rest --curate (argv[2]='rest')
  // Direct invocation: script --curate (argv[2]='--curate')
  let argv = process.argv.slice(2)
  if (argv[0] === 'rest') argv = argv.slice(1)
  const args = minimist(argv, {
    boolean: ['json', 'dry-run', 'curate'],
    alias:   { j: 'json', n: 'dry-run', c: 'curate' },
  })

  // --curate runs only the curation pass, no LLM call needed
  if (args.curate) {
    const report = await curate()
    if (args.json) {
      console.log(JSON.stringify(report, null, 2))
      return
    }
    console.log(`\n  ░ Curation Report\n`)
    console.log(`  Entities: ${report.summary.entities}`)
    console.log(`  Edges: ${report.summary.edges}`)
    console.log(`  Orphans: ${report.summary.orphans}`)
    console.log(`  Stale (decay > 0.1): ${report.summary.stale}`)
    console.log(`  Merge suggestions: ${report.summary.mergeSuggestions}`)
    if (report.stale.length > 0) {
      console.log(`\n  Stale entities:`)
      for (const s of report.stale) {
        console.log(`    ${s.decay.toFixed(2)}  ${s.name} — ${s.reasons.join(', ')}`)
      }
    }
    if (report.mergeSuggestions.length > 0) {
      console.log(`\n  Merge suggestions:`)
      for (const m of report.mergeSuggestions) {
        console.log(`    [${m.reason}] "${m.aName}" ↔ "${m.bName}"`)
      }
    }
    if (report.summary.orphans === 0 && report.summary.stale === 0 && report.summary.mergeSuggestions === 0) {
      console.log(`\n  ✨ Graph is healthy — nothing to curate.`)
    }
    return
  }

  const result = await longRest({ dryRun: args['dry-run'] })

  if (args.json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }

  const d = result.dream
  console.log(`\n  ░ Dream Report — ${d.name}\n`)
  if (d.summary) console.log(`  ${d.summary}\n`)

  if (d.patterns?.length) {
    console.log('  Patterns:')
    d.patterns.forEach(p => console.log(`    • ${p}`))
    console.log()
  }
  if (d.gaps?.length) {
    console.log('  Gaps:')
    d.gaps.forEach(g => console.log(`    • ${g}`))
    console.log()
  }
  if (d.suggestions?.length) {
    console.log('  Suggestions:')
    d.suggestions.forEach(s => console.log(`    • ${s}`))
    console.log()
  }
  if (d.insight) {
    console.log(`  Insight: ${d.insight}\n`)
  }
}

if (require.main === module) {
  main().catch(e => { console.error(e.message); process.exit(1) })
}

module.exports = { longRest, curate }
