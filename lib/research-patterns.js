#!/usr/bin/env node
'use strict'

/**
 * research-patterns — discover patterns across the KB research surface.
 *
 * Uses grimoire server API (no filesystem, no hardcoded paths).
 *
 * Three analyses:
 *
 * 1. Common concepts: tags that co-occur across many entities
 * 2. Convergent goals: clusters of entities sharing tag profiles
 * 3. System signals: gaps that appear 3+ times → "build this" signal
 */

const client = require('./grimoire-client')

// Broad topic seeds to cover the KB landscape
const SEED_TOPICS = [
  'grimoire', 'skill', 'deployment', 'server', 'database',
  'research', 'chatbot', 'discord', 'ai', 'machine-learning',
  'image', 'generation', 'character', 'roleplay', 'world',
  'game', 'deployment', 'monitoring', 'infrastructure',
  'neurocom', 'bci', 'neural', 'signal', 'hardware',
  'bounty', 'bounty-board', 'workflow', 'automation',
  'nim', 'nixe', 'fLimfLaMs', 'swandive',
  'comfyui', 'diffusion', 'wan', 'video', 'llama',
  'optimization', 'performance', 'cache', 'gpu', 'cuda',
  'fleet', 'homelab', 'systemd', 'dns', 'network'
]

/**
 * Get a broad sample of entities by querying seed topics.
 * Returns deduplicated list of entities with their tags.
 */
async function getEntitySample (limitPerTopic = 8) {
  const allEntities = new Map()

  for (const topic of SEED_TOPICS) {
    try {
      const results = await client.oracle(topic, { limit: limitPerTopic })
      const items = Array.isArray(results) ? results : (results.results || [])
      for (const item of items) {
        const entity = item.entity || item
        if (entity.id && !allEntities.has(entity.id)) {
          allEntities.set(entity.id, {
            id: entity.id,
            type: entity.type || '',
            name: entity.name || entity.title || entity.id,
            description: entity.description || '',
            tags: (entity.tags || []).map(t => String(t).toLowerCase()),
            score: item.score || 0
          })
        }
      }
    } catch (e) { /* skip on error */ }
    // If we already have enough, stop
    if (allEntities.size >= 500) break
  }

  return Array.from(allEntities.values())
}

// ── 1. Common concepts ─────────────────────────────────────────────

/**
 * Find tags that appear across many entities.
 */
async function findCommonConcepts (entities, minCooccurrence = 3) {
  const tagCount = {}
  for (const e of entities) {
    for (const tag of e.tags) {
      tagCount[tag] = (tagCount[tag] || 0) + 1
    }
  }

  return Object.entries(tagCount)
    .filter(([, count]) => count >= minCooccurrence)
    .sort((a, b) => b[1] - a[1])
    .map(([tag, count]) => ({
      tag,
      count,
      coverage: (count / entities.length * 100).toFixed(1)
    }))
}

// ── 2. Convergent goals ────────────────────────────────────────────

/**
 * Find clusters of entities that share tag profiles.
 */
async function findConvergentGoals (entities, minOverlap = 2) {
  // Build tag → entities map
  const tagMap = {}
  for (const e of entities) {
    for (const tag of e.tags) {
      if (!tagMap[tag]) tagMap[tag] = []
      tagMap[tag].push(e.id)
    }
  }

  // Find tag pairs that co-occur in multiple entities
  const pairOverlap = {}
  for (const e of entities) {
    const tags = [...new Set(e.tags)].sort()
    for (let i = 0; i < tags.length; i++) {
      for (let j = i + 1; j < tags.length; j++) {
        const pair = `${tags[i]}::${tags[j]}`
        pairOverlap[pair] = (pairOverlap[pair] || 0) + 1
      }
    }
  }

  // Find high-overlap tag pairs
  const strongPairs = Object.entries(pairOverlap)
    .filter(([, count]) => count >= minOverlap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)

  // Build clusters from strong pairs
  const clusters = []
  const used = new Set()
  for (const [pair, count] of strongPairs) {
    const [tag1, tag2] = pair.split('::')
    if (used.has(tag1) && used.has(tag2)) continue

    const clusterTags = new Set([tag1, tag2])
    // Expand: find entities that use these tags
    const clusterEntityIds = new Set()
    for (const tag of clusterTags) {
      for (const id of (tagMap[tag] || [])) {
        clusterEntityIds.add(id)
      }
    }

    if (clusterEntityIds.size >= 5) {
      clusters.push({
        theme: `${tag1} + ${tag2}`,
        tags: [...clusterTags].slice(0, 5),
        entityCount: clusterEntityIds.size,
        entities: [...clusterEntityIds].slice(0, 5).map(id => ({ id }))
      })
      used.add(tag1)
      used.add(tag2)
    }
  }

  return clusters.slice(0, 8)
}

// ── 3. System signals ──────────────────────────────────────────────

/**
 * Find cross-cutting patterns: tags appearing across diverse entity types.
 */
async function findSystemSignals (entities) {
  // Group by entity type
  const typeGroups = {}
  for (const e of entities) {
    const type = e.type || 'unknown'
    if (!typeGroups[type]) typeGroups[type] = []
    typeGroups[type].push(e)
  }

  // Find tags that appear in multiple types
  const tagTypes = {}
  for (const [type, members] of Object.entries(typeGroups)) {
    for (const e of members) {
      for (const tag of e.tags) {
        if (!tagTypes[tag]) tagTypes[tag] = new Set()
        tagTypes[tag].add(type)
      }
    }
  }

  const crossCutting = Object.entries(tagTypes)
    .filter(([, types]) => types.size >= 3)
    .sort((a, b) => b[1].size - a[1].size)
    .map(([tag, types]) => ({
      pattern: tag,
      categories: types.size,
      types: [...types].slice(0, 5),
      signal: types.size >= 4 ? 'system-wide' : 'cross-cutting',
      action: `"${tag}" appears across ${types.size} entity types — consider shared infrastructure`
    }))

  // Category-based system candidates
  const categorySignals = []
  for (const [type, members] of Object.entries(typeGroups)) {
    if (members.length < 3) continue

    // Find common tags in this type
    const tagCounts = {}
    for (const m of members) {
      for (const t of m.tags) {
        tagCounts[t] = (tagCounts[t] || 0) + 1
      }
    }

    // Tags present in most members (common pattern)
    const common = Object.entries(tagCounts)
      .filter(([, count]) => count >= members.length * 0.4)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)

    if (common.length > 0) {
      categorySignals.push({
        category: type,
        memberCount: members.length,
        commonPatterns: common.map(([tag]) => tag),
        signal: 'pattern-detected'
      })
    }
  }

  return { crossCutting: crossCutting.slice(0, 10), categorySignals: categorySignals.slice(0, 8) }
}

// ── Main analysis ──────────────────────────────────────────────────

async function analyze () {
  const entities = await getEntitySample()

  const commonConcepts = findCommonConcepts(entities)
  const convergentGoals = await findConvergentGoals(entities)
  const systemSignals = await findSystemSignals(entities)

  return {
    entityCount: entities.length,
    commonConcepts,
    convergentGoals,
    systemSignals
  }
}

module.exports = { analyze, findCommonConcepts, findConvergentGoals, findSystemSignals, getEntitySample }
