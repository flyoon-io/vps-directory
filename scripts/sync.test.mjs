import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, test } from 'node:test'
import { sync } from './sync.mjs'

const endpoint = 'https://flyoon.io/mcp'
const uri = 'flyoon://catalog-index'
const vendor = {
  slug: 'dmit', name: 'DMIT', founded_year: 2018, operating_years: 8,
  parent_vendor_slug: null, parent_vendor_name: null, ownership_changed: false,
  verified_rating_avg: 4.5, verified_review_count: 3, recent_incident_count: 1,
  active_plan_count: 3, child_plan_count: 0, min_monthly_usd_cents: 305, updated_at: null,
}

function group(key, plan_count, min_monthly_usd_cents = 99) {
  return { key, plan_count, in_stock_count: 1, vendor_count: 1, min_monthly_usd_cents, updated_at: null }
}

function fixture() {
  return {
    generated_at: '2026-06-12T18:33:00.123456789Z',
    vendors: [
      vendor,
      { ...vendor, slug: 'bandwagonhost', name: 'BandwagonHost', parent_vendor_slug: 'it7',
        parent_vendor_name: 'IT7', child_plan_count: 4, min_monthly_usd_cents: null },
      { ...vendor, slug: 'alpha', name: 'Alpha', ownership_changed: true, min_monthly_usd_cents: 0 },
    ],
    lines: [group('NEW_ROUTE', 2), group('CN2_GIA', 7), group('9929', 2, null)],
    regions: [group('US-West', 2), group('OTHER', 3, 0), group('MULTI', 3), group('HK', 8)],
  }
}

function envelope(data) {
  return {
    jsonrpc: '2.0', id: 1,
    result: { contents: [{ uri, text: JSON.stringify(data) }] },
  }
}

beforeEach(async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(envelope(fixture())))
  t.mock.method(console, 'error', () => {})
  t.dir = await mkdtemp(path.join(os.tmpdir(), 'flyoon-'))
  t.after(() => rm(t.dir, { recursive: true, force: true }))
  t.read = file => readFile(path.join(t.dir, file), 'utf8')
})

test('one request generates six repeatable files from a sorted snapshot', async t => {
  const timeout = t.mock.method(AbortSignal, 'timeout')
  assert.equal(await sync(t.dir), 0)
  assert.deepEqual(timeout.mock.calls[0].arguments, [15_000])
  assert.equal(fetch.mock.callCount(), 1)
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url, endpoint)
  assert.equal(options.method, 'POST')
  assert.equal(options.redirect, 'error')
  assert.deepEqual(JSON.parse(options.body), {
    jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri },
  })
  assert.ok(options.signal instanceof AbortSignal)
  assert.deepEqual(options.headers, {
    'Content-Type': 'application/json', Accept: 'application/json',
    'MCP-Protocol-Version': '2025-03-26', 'User-Agent': 'flyoon-vps-directory-sync/1.0',
  })

  const files = ['data/catalog-index.json', 'data/vendors.csv', 'data/network-lines.csv',
    'data/regions.csv', 'README.md', 'README.zh-CN.md']
  const first = await Promise.all(files.map(t.read))
  const [json, vendors, lines, regions, en, zh] = first
  const data = JSON.parse(json)
  assert.equal(json, JSON.stringify(data, null, 2) + '\n')
  assert.equal(data.source, 'https://flyoon.io')
  assert.equal(data.generated_at, fixture().generated_at)
  assert.deepEqual(data.vendors.map(v => v.slug), ['alpha', 'bandwagonhost', 'dmit'])
  assert.deepEqual(data.lines.map(v => v.key), ['CN2_GIA', '9929', 'NEW_ROUTE'])
  assert.deepEqual(data.regions.map(v => v.key), ['HK', 'MULTI', 'OTHER', 'US-West'])
  assert.ok(vendors.includes('dmit,DMIT,2018,8,,,false,4.5,3,1,3,0,3.05,https://flyoon.io/vendors/dmit,https://flyoon.io/llms/vendors/dmit'))
  assert.match(vendors, /alpha,Alpha,2018,8,,,true,4.5,3,1,3,0,,https:/)
  assert.match(vendors, /bandwagonhost,BandwagonHost,2018,8,it7,IT7,false,4.5,3,1,3,4,,https:/)
  assert.ok(lines.includes('CN2_GIA,cn2-gia,7,1,1,0.99,https://flyoon.io/vps/cn2-gia,https://flyoon.io/llms/vps/cn2-gia'))
  assert.match(lines, /9929,9929,2,1,1,,https:/)
  assert.match(lines, /NEW_ROUTE,new-route,/)
  assert.ok(regions.includes('MULTI,,3,1,1,0.99,,\r\nOTHER,,3,1,1,,,\r\n'))
  assert.ok(regions.includes('US-West,us-west,2,1,1,0.99,https://flyoon.io/vps/us-west,https://flyoon.io/llms/vps/us-west'))

  assert.match(en, /2026-06-12 UTC.*3 providers · 9 tracked plans · 4 regions · 3 network lines/)
  assert.ok(en.includes('Minimum monthly prices prefer confirmed or unverified in-stock plans'))
  assert.ok(zh.includes('最低月价优先取确认有货或待核实库存的套餐'))
  assert.match(zh, /联通 9929/)
  assert.match(zh, /AI Agent 与大模型直读入口/)
  assert.match(zh, /全量 VPS 商家信用与套餐索引/)
  assert.ok(en.includes('(https://flyoon.io/en/docs/mcp)'))
  assert.ok(zh.includes('(https://flyoon.io/docs/mcp)'))
  for (const doc of [en, zh]) {
    assert.ok(doc.includes(`(${endpoint})`))
    assert.ok(doc.includes('(https://github.com/flyoon-io/flyoon-mcp)'))
    assert.ok(doc.split('\n')[2].includes('[Telegram](https://t.me/FlyoonOfficial)'))
    assert.doesNotMatch(doc, /Fly\.io/i)
    const lineage = doc.split(/## (?:Parent-Child|子母品牌与近 5 年运营方变更)/)[1].split('##')[0]
    assert.match(lineage, /vendors\/alpha\) \| — \| (Yes|有) \|/)
    assert.match(lineage, /vendors\/bandwagonhost\) \| IT7 \| (No|无) \|/)
    assert.doesNotMatch(lineage, /DMIT/)
    assert.ok(doc.includes('(https://flyoon.io/compare/bandwagonhost-vs-dmit)'))
    assert.ok(doc.includes('(https://flyoon.io/llms/compare/bandwagonhost-vs-dmit)'))
    assert.equal(doc.match(/\/compare\//g).length, 2)
    assert.ok(doc.includes('| OTHER | 1 | 3 | 1 | — | — |'))
    assert.ok(doc.includes('| MULTI | 1 | 3 | 1 | $0.99 | — |'))
    assert.doesNotMatch(doc, /\/vps\/(?:multi|other)|\$0\.00/)
    assert.ok(doc.includes('| 3 | $3.05 | [llms]'))
    assert.ok(doc.includes('| 3 | — | [llms]'))
    assert.match(doc, /\| 3(?: \(4 child\)|（含子品牌 4）) \| — \| \[llms\]/)
  }

  for (const rows of [data.vendors, data.lines, data.regions]) rows.reverse()
  fetch.mock.mockImplementation(async () => Response.json(envelope(data)))
  assert.equal(await sync(t.dir), 0)
  assert.deepEqual(await Promise.all(files.map(t.read)), first)
})

test('escape CSV, Markdown and URL path segments without changing JSON', async t => {
  const data = fixture()
  const name = '=ACME, "Cloud"\r\n[West]|A\\B'
  data.vendors = [{ ...vendor, name, slug: '+a/b) c', parent_vendor_name: ' @test',
    parent_vendor_slug: '-owner', min_monthly_usd_cents: null }]
  data.lines = [group('a|[b]\nc', 1, 0)]
  data.regions = [group('bad/key', 2)]
  fetch.mock.mockImplementation(async () => Response.json(envelope(data)))
  assert.equal(await sync(t.dir), 0)

  const csv = await t.read('data/vendors.csv')
  assert.equal(csv.split('\r\n').length, 3)
  assert.ok(csv.includes("'+a/b) c,\"'=ACME, \"\"Cloud\"\" [West]|A\\B\",2018,8,'-owner,' @test,false,4.5,3,1,3,0,,"))
  assert.ok(csv.includes('https://flyoon.io/vendors/%2Ba%2Fb%29%20c'))
  assert.ok((await t.read('data/network-lines.csv')).includes('a|[b] c,,1,1,1,,,\r\n'))
  assert.ok((await t.read('data/regions.csv')).includes('bad/key,,2,1,1,0.99,,\r\n'))
  assert.equal(JSON.parse(await t.read('data/catalog-index.json')).vendors[0].name, name)
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const doc = await t.read(file)
    assert.ok(doc.includes('[=ACME, "Cloud" \\[West\\]\\|A\\\\B](https://flyoon.io/vendors/%2Ba%2Fb%29%20c)'))
    assert.ok(doc.includes('| a\\|\\[b\\] c |'))
    assert.doesNotMatch(doc, /\/vps\/bad|\/vps\/a\||\r/)
  }
})

test('only the top 15 regions appear in the guides, with UTF-16 code unit ordering for ties', async t => {
  const regions = Array.from({ length: 16 }, (_, n) => group('R' + n, n + 1))
  const lines = ['😀', '\uE000', 'a', 'Z'].map(key => group(key, 1))
  fetch.mock.mockImplementation(async () => Response.json(envelope({ ...fixture(), regions, lines })))
  assert.equal(await sync(t.dir), 0)
  const data = JSON.parse(await t.read('data/catalog-index.json'))
  assert.deepEqual(data.lines.map(row => row.key), ['Z', 'a', '😀', '\uE000'])
  assert.equal(data.regions.length, 16)
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const doc = await t.read(file)
    assert.ok(doc.includes('| R1 |'))
    assert.ok(!doc.includes('| R0 |'))
  }
})

test('Other and multi regions have no guide slugs or links regardless of case', async t => {
  const regions = [group('Other', 1), group('multi', 1)]
  fetch.mock.mockImplementation(async () => Response.json(envelope({ ...fixture(), regions })))
  assert.equal(await sync(t.dir), 0)
  const csv = await t.read('data/regions.csv')
  assert.ok(csv.endsWith('Other,,1,1,1,0.99,,\r\nmulti,,1,1,1,0.99,,\r\n'))
  for (const file of ['README.md', 'README.zh-CN.md']) {
    assert.doesNotMatch(await t.read(file), /\/vps\/(?:other|multi)/i)
  }
})

test('UTC snapshot counts own plans once and shows child plans and parent names', async t => {
  const data = fixture()
  data.generated_at = '2026-12-25T23:30:00-05:00'
  data.vendors = [
    { ...vendor, slug: 'parent', name: 'Parent', active_plan_count: 0,
      child_plan_count: 39, min_monthly_usd_cents: 500 },
    { ...vendor, parent_vendor_name: 'Parent', active_plan_count: 39, min_monthly_usd_cents: 500 },
  ]
  fetch.mock.mockImplementation(async () => Response.json(envelope(data)))
  assert.equal(await sync(t.dir), 0)
  const en = await t.read('README.md')
  const zh = await t.read('README.zh-CN.md')
  assert.match(en, /2026-12-26 UTC.*2 providers · 39 tracked plans/)
  assert.match(zh, /2026-12-26 UTC.*2 家商家 · 39 款套餐/)
  assert.ok(en.includes('| 0 (39 child) | $5.00 |'))
  assert.ok(zh.includes('| 0（含子品牌 39） | $5.00 |'))
  for (const doc of [en, zh]) {
    assert.match(doc, /vendors\/dmit\) \| Parent \| (No|无) \|/)
  }
})

test('invalid MCP responses fail before writing any files', async t => {
  const valid = envelope(fixture())
  for (const rpc of [
    null, { ...valid, jsonrpc: '1.0' }, { ...valid, id: '1' },
    { ...valid, error: { code: -32603, message: 'Internal error' } },
    { ...valid, result: null }, { ...valid, result: { contents: {} } },
    { ...valid, result: { contents: [] } },
    { ...valid, result: { contents: [{ uri: 'flyoon://other', text: JSON.stringify(fixture()) }] } },
    { ...valid, result: { contents: [{ uri, text: fixture() }] } },
    { ...valid, result: { contents: [{ uri, text: '{' }] } },
  ]) {
    fetch.mock.mockImplementation(async () => Response.json(rpc))
    assert.equal(await sync(t.dir), 1)
    assert.deepEqual(await readdir(t.dir), [])
  }
})

test('invalid catalogs fail before writing any files', async t => {
  async function reject(data, reason) {
    fetch.mock.mockImplementation(async () => Response.json(envelope(data)))
    assert.equal(await sync(t.dir), 1, reason)
    assert.deepEqual(await readdir(t.dir), [], reason)
  }

  for (const root of [null, [], 'invalid']) await reject(root, 'invalid root')
  for (const generated_at of ['2026-12-25T23:30:00', '2026-12-25T23:30:00-0500', '2026-13-25T23:30:00Z']) {
    await reject({ ...fixture(), generated_at }, generated_at)
  }
  for (const key of ['vendors', 'lines', 'regions']) {
    const row = fixture()[key][0]
    for (const rows of [undefined, {}, [], [null], [42], [row, { ...row }]]) {
      await reject({ ...fixture(), [key]: rows }, key)
    }
    const invalid = key === 'vendors'
      ? [{ name: ' ' }, { slug: ' ' }, { slug: ' dmit' }, { slug: '.' }, { slug: '..' },
        { ownership_changed: 'false' }, { active_plan_count: -1 }, { child_plan_count: -1 },
        { recent_incident_count: -1 }, { active_plan_count: Number.MAX_SAFE_INTEGER + 1 }]
      : [{ key: ' ' }, { plan_count: -1 }, { in_stock_count: -1 }, { vendor_count: -1 },
        { in_stock_count: row.plan_count + 1 }, { plan_count: 1.5 }]
    for (const cents of [-5, 1.5, Number.MAX_SAFE_INTEGER + 2, undefined]) {
      invalid.push({ min_monthly_usd_cents: cents })
    }
    for (const fields of invalid) {
      await reject({ ...fixture(), [key]: [{ ...row, ...fields }] }, key + JSON.stringify(fields))
    }
  }
})

test('HTTP errors, redirects and invalid responses return 1 without writing', async t => {
  for (const response of [
    Response.json(envelope(fixture()), { status: 201 }), new Response(null, { status: 503 }),
    Response.redirect('https://example.org', 307), new Response('{'),
  ]) {
    fetch.mock.mockImplementation(async () => response)
    assert.equal(await sync(t.dir), 1)
  }
  fetch.mock.mockImplementation(async () => { throw new Error('Timed out') })
  assert.equal(await sync(t.dir), 1)
  assert.deepEqual(await readdir(t.dir), [])
})
