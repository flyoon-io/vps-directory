#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const mcpEndpoint = 'https://flyoon.io/mcp'
const catalogUri = 'flyoon://catalog-index'
const site = 'https://flyoon.io'
const mcp = 'https://github.com/flyoon-io/flyoon-mcp'
const telegram = 'https://t.me/FlyoonOfficial'

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function byPlans(a, b) {
  return b.plan_count - a.plan_count || compare(a.key, b.key)
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonnegative(n) {
  return Number.isSafeInteger(n) && n >= 0
}

function catalog(data) {
  if (!isObject(data)) throw new Error('Invalid catalog index')
  const { generated_at, vendors, lines, regions } = data
  if (typeof generated_at !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(generated_at) ||
      !Number.isFinite(Date.parse(generated_at)) || ![vendors, lines, regions].every(Array.isArray) ||
      !vendors.length || !lines.length || !regions.length) {
    throw new Error('Invalid catalog index')
  }
  const slugs = new Set()
  for (const v of vendors) {
    if (!isObject(v) || typeof v.name !== 'string' || !v.name.trim() ||
        typeof v.slug !== 'string' || !v.slug || v.slug !== v.slug.trim() ||
        v.slug === '.' || v.slug === '..' || slugs.has(v.slug) ||
        typeof v.ownership_changed !== 'boolean' || !nonnegative(v.active_plan_count) ||
        !nonnegative(v.child_plan_count) || !nonnegative(v.recent_incident_count) ||
        (v.min_monthly_usd_cents !== null && !nonnegative(v.min_monthly_usd_cents))) {
      throw new Error('Invalid provider')
    }
    slugs.add(v.slug)
  }
  for (const rows of [lines, regions]) {
    const keys = new Set()
    for (const row of rows) {
      if (!isObject(row) || typeof row.key !== 'string' || !row.key.trim() || keys.has(row.key) ||
          !nonnegative(row.plan_count) || !nonnegative(row.in_stock_count) ||
          row.in_stock_count > row.plan_count || !nonnegative(row.vendor_count) ||
          (row.min_monthly_usd_cents !== null && !nonnegative(row.min_monthly_usd_cents))) {
        throw new Error('Invalid catalog group')
      }
      keys.add(row.key)
    }
  }
  vendors.sort((a, b) => compare(a.slug, b.slug))
  lines.sort(byPlans)
  regions.sort(byPlans)
  return { generated_at, source: site, vendors, lines, regions }
}

const lineNames = new Map([
  ['CN2_GIA', ['China Telecom CN2 GIA', '电信 CN2 GIA']],
  ['9929', ['China Unicom 9929', '联通 9929']],
  ['CMIN2', ['China Mobile CMIN2', '移动 CMIN2']],
  ['CMI', ['China Mobile CMI', '移动 CMI']],
  ['SOFTBANK', ['Japan SoftBank', '日本软银 SoftBank']],
  ['IIJ', ['Japan IIJ', '日本 IIJ']],
  ['DIRECT', ['International Direct', '国际直连']],
])

const pairs = [
  ['bandwagonhost', 'dmit'], ['cloudcone', 'racknerd'], ['hetzner', 'vultr'],
  ['dmit', 'vps'], ['hetzner', 'ovhcloud'], ['alphavps', 'racknerd'],
  ['bandwagonhost', 'vps'], ['ovhcloud', 'vultr'],
]

function guideSlug(key, line) {
  const slug = (line ? key.replaceAll('_', '-') : key).toLowerCase()
  if (!line && (slug === 'other' || slug === 'multi')) return ''
  return /^[a-z0-9-]+$/.test(slug) ? slug : ''
}

function vendorPath(slug) {
  const encoded = encodeURIComponent(slug).replaceAll('(', '%28').replaceAll(')', '%29')
  return `/vendors/${encoded}`
}

function price({ min_monthly_usd_cents: cents }) {
  if (!Number.isSafeInteger(cents) || cents <= 0) return ''
  const digits = String(cents).padStart(3, '0')
  return digits.slice(0, -2) + '.' + digits.slice(-2)
}

function csvCell(value) {
  let text = String(value ?? '').replace(/\r\n?|\n/g, ' ')
  if (typeof value !== 'number' && /^[\s\p{Cc}]*[=+\-@]/u.test(text)) text = "'" + text
  return /[",]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function csv(header, rows) {
  return [header, ...rows.map(row => row.map(csvCell).join(','))].join('\r\n') + '\r\n'
}

function vendorCsv({ vendors }) {
  return csv('slug,name,founded_year,operating_years,parent_vendor_slug,parent_vendor_name,ownership_changed_5y,verified_rating_avg,verified_review_count,recent_incident_count_1y,active_plan_count,child_plan_count,min_monthly_usd,profile_url,llms_markdown_url',
    vendors.map(v => [
      v.slug, v.name, v.founded_year, v.operating_years, v.parent_vendor_slug,
      v.parent_vendor_name, v.ownership_changed, v.verified_rating_avg, v.verified_review_count,
      v.recent_incident_count, v.active_plan_count, v.child_plan_count, price(v),
      site + vendorPath(v.slug), site + '/llms' + vendorPath(v.slug),
    ]))
}

function guideCsv(rows, kind) {
  return csv(`${kind}_key,slug,plan_count,in_stock_count,vendor_count,min_monthly_usd,guide_url,llms_markdown_url`,
    rows.map(row => {
      const slug = guideSlug(row.key, kind === 'line')
      return [row.key, slug, row.plan_count, row.in_stock_count, row.vendor_count, price(row),
        slug && `${site}/vps/${slug}`, slug && `${site}/llms/vps/${slug}`]
    }))
}

function md(value) {
  return String(value ?? '—').replace(/\r\n?|\n/g, ' ').replace(/[\\|[\]`<>]/g, '\\$&')
}

function table(headers, rows) {
  return [headers, headers.map(() => '---'), ...rows]
    .map(row => `| ${row.join(' | ')} |`).join('\n')
}

function readme({ generated_at, vendors, lines, regions }, zh) {
  const t = (en, cn) => zh ? cn : en
  const date = new Date(Date.parse(generated_at)).toISOString().slice(0, 10)
  const plans = vendors.reduce((sum, v) => sum + v.active_plan_count, 0)
  const names = new Map(vendors.map(v => [v.slug, md(v.name)]))
  function monthly(row) {
    const amount = price(row)
    return amount ? '$' + amount : '—'
  }
  const provider = t('Provider', '商家')
  const parent = t('Parent brand', '母品牌')
  const ownership = t('Ownership change (5y)', '近 5 年运营方变更')
  const min = t('Min USD/mo', '最低月价（美元）')
  const guideHeaders = [t('Providers', '商家数'), t('Tracked plans', '收录套餐'),
    t('Confirmed in stock', '确认有货'), min, t('Live guide', '实时指南')]

  function guideRow(row, line) {
    const slug = guideSlug(row.key, line)
    const label = line && lineNames.has(row.key) ? t(...lineNames.get(row.key)) : md(row.key)
    const cells = [label, row.vendor_count, row.plan_count, row.in_stock_count, monthly(row),
      slug ? `[${t('Guide', '查看')}](${site}/vps/${slug})` : '—']
    if (line) cells.push(slug ? `[Markdown](${site}/llms/vps/${slug})` : '—')
    return cells
  }

  function brandRow(v) {
    return [
      `[${names.get(v.slug)}](${site}${vendorPath(v.slug)})`,
      md(v.parent_vendor_name || v.parent_vendor_slug || null),
      v.ownership_changed ? t('Yes', '有') : t('No', '无'),
    ]
  }

  const lineage = vendors.filter(v => v.parent_vendor_slug || v.parent_vendor_name || v.ownership_changed)
  const comparisons = pairs.filter(([a, b]) => names.has(a) && names.has(b)).map(([a, b]) => {
    const route = `/compare/${a}-vs-${b}`
    return `- [${names.get(a)} ${t('vs', '对比')} ${names.get(b)}](${site}${route}) · [Markdown](${site}/llms${route})`
  })

  return [
    t('# Flyoon VPS Provider Trust & Network Route Directory', '# Flyoon VPS 商家信用与网络线路目录'),
    [
      t('[简体中文](README.zh-CN.md)', '[English](README.md)'),
      `[${t('Live Catalog', '实时目录')}](${site})`,
      `[llms.txt](${site}/llms.txt)`,
      `[${t('Methodology', '数据口径')}](docs/methodology.md)`,
      `[${t('MCP Server', 'MCP 服务')}](${mcp})`,
      `[Telegram](${telegram})`,
    ].join(' · '),
    t('**Flyoon (`flyoon.io`)** is an independent platform for VPS comparison, live stock tracking, and provider trust verification.',
      '**Flyoon（`flyoon.io`，飞云）** 是独立的 VPS 比价、实时库存监测与商家信用核验平台。'),
    t(`**Snapshot ${date} UTC** · ${vendors.length} providers · ${plans} tracked plans · ${regions.length} regions · ${lines.length} network lines`,
      `**数据快照 ${date} UTC** · ${vendors.length} 家商家 · ${plans} 款套餐 · ${regions.length} 个地区 · ${lines.length} 条线路`),

    t('## For AI Agents & LLMs', '## AI Agent 与大模型直读入口'),
    [
      `- [${t('Guide and profile index', '指南与商家索引')}](${site}/llms.txt)`,
      `- [${t('Full catalog and trust handbook', '完整目录与商家信用手册')}](${site}/llms-full.txt)`,
      `- [${t('Search example', '搜索示例')} · CN2 GIA VPS](${site}/.well-known/search?q=CN2+GIA+VPS)`,
      `- [${t('Remote MCP Setup Guide', '远程 MCP 配置指南')}](${site}${t('/en', '')}/docs/mcp)`,
      `- [${t('Remote MCP endpoint', '远程 MCP 端点')}](${mcpEndpoint})`,
      `- [${t('Flyoon MCP Server', 'Flyoon MCP 服务')}](${mcp})`,
    ].join('\n'),

    t('## China-Optimized & Asia-Pacific Network Lines', '## 中国大陆优化线路与亚太网络线路'),
    t('Minimum monthly prices prefer confirmed or unverified in-stock plans, falling back to sold-out plans only when every matching plan is sold out. Parent brands aggregate direct child brands.',
      '最低月价优先取确认有货或待核实库存的套餐，仅在全部匹配套餐均售罄时回退至售罄套餐；母品牌最低价聚合直属子品牌。'),
    table([t('Network line', '线路'), ...guideHeaders, 'Markdown'], lines.map(row => guideRow(row, true))),

    t('## Parent-Child Brand Lineages & 5-Year Ownership Changes', '## 子母品牌与近 5 年运营方变更'),
    table([provider, parent, ownership], lineage.map(brandRow)),

    t('## Top 15 Regions', '## 套餐数量前 15 的地区'),
    table([t('Region', '地区'), ...guideHeaders], regions.slice(0, 15).map(row => guideRow(row, false))),

    t('## Featured Head-to-Head Comparisons', '## 热门商家对比'),
    comparisons.join('\n') || '—',

    t('## Full Provider Trust Directory', '## 全量 VPS 商家信用与套餐索引'),
    table([provider, t('Founded', '成立年份'), parent, ownership, t('Incidents (1y)', '近 1 年事件'),
      t('Active plans', '在售套餐'), min, 'llms'], vendors.map(v => {
      const [profile, brand, change] = brandRow(v)
      const active = v.child_plan_count > 0
        ? t(`${v.active_plan_count} (${v.child_plan_count} child)`, `${v.active_plan_count}（含子品牌 ${v.child_plan_count}）`)
        : v.active_plan_count
      return [profile, md(v.founded_year), brand, change, v.recent_incident_count,
        active, monthly(v), `[llms](${site}/llms${vendorPath(v.slug)})`]
    })),

    t('## Open Dataset & Attribution', '## 开放数据与署名'),
    t('[Catalog JSON](data/catalog-index.json) includes all providers, lines, and regions. Download CSV tables for [providers](data/vendors.csv), [network lines](data/network-lines.csv), and [regions](data/regions.csv).',
      '[完整 JSON 快照](data/catalog-index.json) 涵盖全部商家、线路与地区。也可分别下载 [商家](data/vendors.csv)、[网络线路](data/network-lines.csv) 和 [地区](data/regions.csv) 的 CSV 表格。'),
    t('GitHub Actions refreshes the snapshot daily at 03:17 UTC. With Node.js 22+, run `npm run sync` to refresh locally or `npm test` to run the offline tests.',
      'GitHub Actions 每天在 UTC 03:17 更新快照。使用 Node.js 22 或更高版本，运行 `npm run sync` 可在本地更新，运行 `npm test` 可离线测试。'),
    t('Code uses the [MIT License](LICENSE). Data uses [CC BY 4.0](DATA-LICENSE). Credit [Flyoon](https://flyoon.io), link to the [license](https://creativecommons.org/licenses/by/4.0/), and indicate any changes.',
      '代码采用 [MIT 许可](LICENSE)，数据采用 [CC BY 4.0 许可](DATA-LICENSE)。使用数据时请注明来源为 [Flyoon 飞云](https://flyoon.io)，附上[许可链接](https://creativecommons.org/licenses/by/4.0/)，并说明所做的修改。'),
  ].join('\n\n') + '\n'
}

export async function sync(out = root) {
  try {
    const response = await globalThis.fetch(mcpEndpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'MCP-Protocol-Version': '2025-03-26',
        'User-Agent': 'flyoon-vps-directory-sync/1.0',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: catalogUri },
      }),
    })
    if (response.status !== 200) throw new Error(`Catalog returned HTTP ${response.status}`)
    const rpc = await response.json()
    if (rpc?.jsonrpc !== '2.0' || rpc.id !== 1 || 'error' in rpc || !Array.isArray(rpc.result?.contents)) {
      throw new Error('Invalid MCP resources/read response')
    }
    const content = rpc.result.contents.find(item => item?.uri === catalogUri)
    if (typeof content?.text !== 'string') throw new Error(`Missing text for ${catalogUri}`)
    const data = catalog(JSON.parse(content.text))
    const files = {
      'data/catalog-index.json': JSON.stringify(data, null, 2) + '\n',
      'data/vendors.csv': vendorCsv(data),
      'data/network-lines.csv': guideCsv(data.lines, 'line'),
      'data/regions.csv': guideCsv(data.regions, 'region'),
      'README.md': readme(data, false),
      'README.zh-CN.md': readme(data, true),
    }
    await mkdir(path.join(out, 'data'), { recursive: true })
    for (const [file, content] of Object.entries(files)) {
      await writeFile(path.join(out, file), content)
    }
    return 0
  } catch (error) {
    console.error('Sync failed:', error instanceof SyntaxError ? 'Malformed JSON' : error.message)
    return 1
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await sync()
}
