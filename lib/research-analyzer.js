#!/usr/bin/env node
'use strict'

/**
 * research-analyzer — analyze a research topic, find KB opportunities.
 *
 * Uses grimoire server API (no filesystem, no hardcoded paths).
 */

const client = require('./grimoire-client')

/**
 * Search KB for entities matching a topic.
 * Uses oracle with depth=0 (self) + depth=2 (2 hops for adjacency).
 * Returns { results: [], adjacent: [] }
 */
async function search (topic, limit = 15) {
  // Self search: direct matches
  const selfResults = await client.oracle(topic, { limit })
  const results = (selfResults.results || [])
    .filter(r => !r._isEdge) // filter out edge entries from depth search
    .slice(0, limit)

  // Adjacency search: find entities at depth=2 that aren't in results
  const resultIds = new Set(results.map(r => r.id))
  let adjacent = []
  try {
    const adjResults = await client.oracle(topic, { limit: limit * 2, depth: 2 })
    adjacent = (adjResults.results || [])
      .filter(r => !r._isEdge && !resultIds.has(r.id))
      .slice(0, 10)
  } catch (e) {
    // Degraded: no adjacency data
  }

  return { results, adjacent }
}

/**
 * Find knowledge gaps — topics where the KB has thin or no coverage.
 * For each token in the query, check coverage.
 */
async function findGaps (query) {
  const gaps = []
  const tokens = query.toLowerCase().split(/\s+/).filter(t => t.length >= 3)

  // Check each token
  for (const token of tokens) {
    try {
      const results = await client.oracle(token, { limit: 5 })
      const count = (results.results || []).filter(r => !r._isEdge).length
      if (count <= 1 && count > 0) {
        gaps.push({
          concept: token,
          depth: 'thin',
          note: `Only ${count} KB entity(s) for "${token}" — sparse coverage`
        })
      } else if (count === 0) {
        gaps.push({
          concept: token,
          depth: 'missing',
          note: `No KB entities found for "${token}" — potential research gap`
        })
      }
    } catch (e) { /* skip on error */ }
  }

  // Check bigrams
  for (let i = 0; i < tokens.length - 1; i++) {
    const bigram = `${tokens[i]} ${tokens[i + 1]}`
    try {
      const results = await client.oracle(bigram, { limit: 3 })
      const count = (results.results || []).filter(r => !r._isEdge).length
      if (count === 0) {
        // Check if individual tokens have coverage
        const t1Results = await client.oracle(tokens[i], { limit: 3 })
        const t2Results = await client.oracle(tokens[i + 1], { limit: 3 })
        const t1Count = (t1Results.results || []).filter(r => !r._isEdge).length
        const t2Count = (t2Results.results || []).filter(r => !r._isEdge).length
        if (t1Count > 0 && t2Count > 0) {
          gaps.push({
            concept: bigram,
            depth: 'combinatorial',
            note: `Both "${tokens[i]}" and "${tokens[i + 1]}" exist in KB, but no entities connect them`
          })
        }
      }
    } catch (e) { /* skip on error */ }
  }

  return gaps.slice(0, 5)
}

/**
 * Analyze a topic for research opportunities.
 * Returns { topic, results, adjacent, gaps, opportunities }
 */
async function analyze (topic) {
  const { results, adjacent } = await search(topic, 15)
  const gaps = await findGaps(topic)

  // Build opportunities from all signals
  const opportunities = []

  // Adjacent topics
  for (const adj of adjacent.slice(0, 10)) {
    opportunities.push({
      type: 'adjacent',
      title: adj.name || adj.title || adj.id,
      description: (adj.description || '').slice(0, 150),
      score: 6, // will be recalculated
      action: `Explore "${adj.name || adj.id}" — related to your topic`
    })
  }

  // Gaps
  for (const gap of gaps) {
    opportunities.push({
      type: 'gap',
      title: `${gap.concept} (${gap.depth})`,
      description: gap.note,
      score: gap.depth === 'missing' ? 8 : gap.depth === 'combinatorial' ? 7 : 6,
      action: `Research "${gap.concept}" — ${gap.note.toLowerCase()}`
    })
  }

  // Deepen: dive deeper into top results
  for (const r of results.slice(0, 5)) {
    opportunities.push({
      type: 'deepen',
      title: r.name || r.title || r.id,
      description: (r.description || '').slice(0, 100),
      score: 5,
      action: `Dive deeper: "${r.name || r.id}"`
    })
  }

  // Score and sort
  opportunities.forEach((o, i) => {
    if (o.type === 'adjacent') {
      o.score = Math.min(10, 5 + (i < 3 ? 3 : i < 6 ? 2 : 1))
    } else if (o.type === 'gap') {
      // scores already set
    } else {
      o.score = Math.min(10, 4 + Math.round((5 - Math.min(4, i)) * 0.5))
    }
  })
  opportunities.sort((a, b) => b.score - a.score)

  return {
    topic,
    resultCount: results.length,
    adjacentCount: adjacent.length,
    gapCount: gaps.length,
    results: results.slice(0, 8),
    adjacent: adjacent.slice(0, 5),
    gaps,
    opportunities: opportunities.slice(0, 6)
  }
}

module.exports = { analyze, search, findGaps }
