#!/usr/bin/env node
'use strict'

/**
 * research-brief — format opportunity brief for a research analysis.
 */

/**
 * Format an analysis into a structured brief.
 */
function format (analysis) {
  const lines = []
  const { topic, concepts, opportunities, gaps } = analysis

  lines.push(`\`${'─'.repeat(60)}\``)
  lines.push(`Research Opportunity Brief`)
  lines.push(`Topic: ${topic}`)
  lines.push(`KB matches: ${analysis.resultCount}  |  Adjacent: ${analysis.adjacentCount}  |  Gaps: ${analysis.gapCount}`)
  lines.push('')

  if (opportunities.length === 0) {
    lines.push('No strong opportunities identified. Try a different topic.')
    lines.push('')
  } else {
    lines.push('Proposed directions:')
    lines.push('')

    for (let i = 0; i < opportunities.length; i++) {
      const o = opportunities[i]
      const marker = `[${i + 1}]`
      const tier = o.score >= 7.0 ? '🔥' : o.score >= 5.0 ? '👉' : '💭'
      lines.push(`  ${tier} ${marker} ${o.title}`)
      lines.push(`      Score: ${o.score.toFixed(1)}  |  Type: ${o.type}`)
      lines.push(`      → ${o.action}`)
      lines.push('')
    }
  }

  // Gaps
  if (gaps.length > 0) {
    lines.push(`Knowledge gaps detected:`)
    lines.push('')
    for (const gap of gaps) {
      lines.push(`  ⚠ ${gap.concept}: ${gap.note}`)
    }
    lines.push('')
  }

  // Do something else
  lines.push(`\`${'─'.repeat(60)}\``)
  lines.push(`💡 DO SOMETHING ELSE`)
  lines.push(`Go somewhere else — tell me what to research`)
  lines.push('')
  lines.push(`Reply with a number (1-${opportunities.length}) to explore a direction,`)
  lines.push(`or type a new topic to research it instead.`)

  return lines.join('\n')
}

/**
 * Short summary for logging.
 */
function summary (analysis) {
  const n = analysis.opportunities.length
  return `[research-brief] ${analysis.opportunities.length} opportunities for "${analysis.topic}"`
}

module.exports = { format, summary }
