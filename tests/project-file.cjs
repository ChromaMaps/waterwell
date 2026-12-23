'use strict'
// Project save and restore, tested in the real app with invented data. See "Tests" in README.md.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const { chromium } = require('playwright')

const root = path.join(__dirname, '..')
const lib = f => path.join(root, 'node_modules', f)
const LIBS = {
  'leaflet.js': lib('leaflet/dist/leaflet.js'), 'leaflet.css': lib('leaflet/dist/leaflet.css'), 'proj4.js': lib('proj4/dist/proj4.js'),
  'shp.min.js': lib('shpjs/dist/shp.min.js'), 'jszip.min.js': lib('jszip/dist/jszip.min.js'), 'xlsx.full.min.js': lib('xlsx/dist/xlsx.full.min.js')
}
const serve = () => new Promise(res => {
  const s = http.createServer((q, r) => {
    const f = path.join(root, decodeURIComponent(q.url.split('?')[0]))
    if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() }
    r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r)
  }).listen(0, '127.0.0.1', () => res(s))
})

const nan = NaN
const FIX = {
  bh: [
    { id: 'T-1', name: 'Test <b>one</b> "é"', lat: 53.5, lon: -113.5, elev: 670.25, elevSrc: 'file', depth: 20, date: '2020-01-02', method: 'Auger', source: 'Synthetic', dataset: 'Synthetic', link: null, extra: { note: 'a,b\nc', 7: 'x' },
      intervals: [{ top: 0, bot: 8.5, desc: 'silty clay', colour: 'brown', cat: 'clay', water: false }, { top: 8.5, bot: 20, desc: 'shale, wet', colour: '', cat: 'shale', water: true }] },
    { id: 'T-2', name: 'T-2', lat: 53.51, lon: -113.48, elev: null, elevSrc: null, depth: null, date: '', method: '', source: 'Synthetic', dataset: 'Synthetic', link: null, extra: {}, intervals: [] }
  ],
  line: [[53.499, -113.51], [53.505, -113.49], [53.512, -113.47]],
  brIgnore: ['Synthetic|T-1'],
  fences: [{ id: 1, name: 'Fence A', pts: [[53.49, -113.5], [53.52, -113.5]] }],
  testBH: [{ id: 'tbh_1', name: 'TBH-1', lat: 53.503, lon: -113.495, depth: 30, elev: 668.1, elevSrc: 'DEM (90 m)' }]
}
const GRID = { nc: 3, nr: 2, cs: 500, x0: 599000, yTop: 5930500, valid: 4, name: 'synthetic.asc', crs: 'NAD83 10TM (test)', key: 'synthetic.asc|1', values: [650.1, null, 651.5, 649, null, 648.25] }
const PREFS = { strataBase: 'Imagery', strataLabels: '0', strataExtra: '1', strataSideCollapsed: '0', strataV3Set: 'all', strataV3Spread: '0', strataV3Sec: '1', strataSkipLanding: '1' }

let browser
const errors = []
async function open(origin, ctx) {
  ctx = ctx || await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  await ctx.route('**/*', r => {
    const u = new URL(r.request().url())
    if (u.origin === origin) return r.continue()
    const f = LIBS[u.pathname.split('/').pop()]
    return f ? r.fulfill({ path: f, headers: { 'access-control-allow-origin': '*' } }) : r.abort()
  })
  const p = await ctx.newPage()
  p.on('pageerror', e => errors.push(e.message))
  await p.goto(origin + '/app.html'); await ready(p)
  return p
}
const ready = p => p.waitForFunction(() => window._booted === true && (BTOPO || !/Loading/.test(document.getElementById('gridStatus').textContent)), null, { timeout: 30000 })
const seed = async (p, fix, grid, prefs) => {
  await p.evaluate(async ([fix, g, prefs]) => {
    for (const k in fix) await DB.put(k, fix[k])
    if (g) { const { values, ...rest } = g; await DB.put('btopo', { ...rest, data: Float32Array.from(values, v => v === null ? NaN : v) }) }
    for (const k in prefs) localStorage.setItem(k, prefs[k])
  }, [fix, grid, prefs])
  await p.reload(); await ready(p)
}
const state = p => p.evaluate(async () => {
  const o = {}
  for (const k of ['bh', 'line', 'brIgnore', 'fences', 'testBH', 'btopo']) o[k] = (await DB.get(k)) ?? null
  if (o.btopo) o.btopo = o.btopo.builtin ? { builtin: true } : { ...o.btopo, data: [...o.btopo.data].map(v => Number.isNaN(v) ? 'no data' : v) }
  o.prefs = projReadPrefs()
  o.memory = { bh: BH, line: LINE, brIgnore: [...BR_IGNORE], fences: FENCES, testBH: TEST_BH }
  return o
})
const tab = p => p.evaluate(() => { document.body.classList.remove('on-landing') // the start screen shows only on local addresses
  document.getElementById('tab-export').click() })
const save = async (p, file) => {
  await tab(p)
  const [d] = await Promise.all([p.waitForEvent('download').catch(async e => { throw new Error('no download: ' + await p.textContent('#projStatus'), { cause: e }) }), p.click('#btnProjSave')])
  assert.match(d.suggestedFilename(), /^waterwell-\d{4}-\d\d-\d\d-\d{4}\.wwproj$/)
  await d.saveAs(file)
}
// Chooses a file; answer is what the person clicks if asked. Returns the question asked, if any.
const restore = async (p, file, { answer = true, ok = true } = {}) => {
  await tab(p); let asked = null
  const h = d => { asked = d.message(); return answer ? d.accept() : d.dismiss() }
  p.on('dialog', h)
  if (ok) { await Promise.all([p.waitForEvent('load'), p.setInputFiles('#fProj', file)]); await ready(p) } else {
    await p.setInputFiles('#fProj', file)
    await p.waitForFunction(() => /nothing changed/i.test(document.getElementById('projStatus').textContent))
  }
  p.off('dialog', h)
  return asked
}

;(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wwproj-'))
  const servers = [await serve(), await serve()]
  const [A, B] = servers.map(s => 'http://127.0.0.1:' + s.address().port)
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
  let n = 0
  const test = async (name, fn) => { await fn(); n++; console.log('ok ' + n + ' ' + name) }
  try {
    const a = await open(A), file = path.join(dir, 'a.wwproj')
    await seed(a, FIX, GRID, PREFS)
    const before = await state(a)
    let b
    await test('a full project moves to another address and survives a new session', async () => {
      assert.deepEqual(before.bh, FIX.bh); assert.equal(before.btopo.data[1], 'no data')
      await save(a, file)
      assert.deepEqual(await state(a), before, 'saving changes nothing')
      b = await open(B)
      assert.deepEqual((await state(b)).bh, null)
      assert.equal(await restore(b, file), null, 'no question when nothing is open')
      assert.deepEqual(await state(b), before)
      const ctx = b.context(); await b.close(); b = await open(B, ctx)
      assert.deepEqual(await state(b), before)
      assert.deepEqual((await state(b)).memory, { bh: FIX.bh, line: FIX.line, brIgnore: FIX.brIgnore, fences: FIX.fences, testBH: FIX.testBH })
    })
    await test('restored logs open and render as text', async () => {
      await b.evaluate(() => openBH(BH[0]))
      assert.equal(await b.textContent('#dTitle'), FIX.bh[0].name)
      assert.equal(await b.locator('#dBody .intlist > div').count(), 2)
    })
    const other = { bh: [{ ...FIX.bh[1], id: 'KEEP' }], line: null, brIgnore: [], fences: [], testBH: [] }
    const c = await open(B); await seed(c, other, null, { strataV3Set: 'sel' })
    const mine = await state(c)
    await test('cancelling keeps the open project', async () => {
      const q = await restore(c, file, { answer: false, ok: false })
      assert.match(q, /2 boreholes, 1 section line, 1 fence, 1 test borehole/); assert.match(q, /replaces what is open now: 1 borehole/)
      assert.deepEqual(await state(c), mine)
    })
    await test('damaged, changed, newer and unrelated files are rejected', async () => {
      const raw = fs.readFileSync(file), text = zlib.gunzipSync(raw).toString(), j = JSON.parse(text)
      const flipped = Buffer.from(raw); flipped[raw.length >> 1] ^= 0xff
      // Rebuild a valid checksum so that these reach the content checks
      const forge = fn => c.evaluate(([t, src]) => { const j = JSON.parse(t); new Function('p', src)(j.project); j.crc = projCrc(JSON.stringify(j.project)); return JSON.stringify(j) }, [text, fn])
      const cases = {
        truncated: [raw.subarray(0, raw.length - 40), /damaged/], 'flipped byte': [flipped, /damaged|not a WaterWell/],
        'edited text': [text.replace('silty clay', 'sandy clay'), /damaged or was changed/],
        'newer version': [JSON.stringify({ ...j, version: 2 }), /newer version/],
        'unrelated JSON': ['{"a":1}', /not a WaterWell project/], 'null JSON': ['null', /not a WaterWell project/], CSV: ['id,lat,lon\n1,53,-113', /not a WaterWell project/], empty: ['', /not a WaterWell project/],
        'missing list': [await forge('delete p.fences'), /Fence data/], 'no project': [JSON.stringify({ ...j, project: undefined }), /damaged/],
        coordinates: [await forge('p.bh[0].lat="53"'), /invalid coordinates/], interval: [await forge('p.bh[0].intervals[0].top="<img src=x>"'), /invalid interval/],
        lithology: [await forge('p.bh[0].intervals[0].cat="constructor"'), /invalid interval/], link: [await forge('p.bh[0].link="javascript:alert(1)"'), /invalid link/],
        'test hole': [await forge('p.testBH[0].depth="<b>"'), /Test borehole 1/], line: [await forge('p.line=[[1,2]]'), /section line/],
        grid: [await forge('p.grid.nc=4'), /grid is incomplete/]
      }
      for (const [name, [data, msg]] of Object.entries(cases)) {
        const f = path.join(dir, 'bad.wwproj'); fs.writeFileSync(f, data)
        await c.evaluate(() => { document.getElementById('projStatus').textContent = '' })
        assert.equal(await restore(c, f, { ok: false }), null, name + ' never reaches the question')
        assert.match(await c.textContent('#projStatus'), msg, name)
        assert.deepEqual(await state(c), mine, name)
      }
    })
    await test('a failed write leaves everything as it was', async () => {
      await c.evaluate(() => { const put = IDBObjectStore.prototype.put; window.putBack = () => { IDBObjectStore.prototype.put = put }; IDBObjectStore.prototype.put = function (v, k) { if (k === 'testBH') throw new Error('disk full'); return put.call(this, v, k) } })
      await restore(c, file, { ok: false }); await c.evaluate(() => window.putBack())
      assert.match(await c.textContent('#projStatus'), /disk full/)
      assert.deepEqual(await state(c), mine)
    })
    await test('a restore can be undone once', async () => {
      await restore(c, file); assert.deepEqual(await state(c), before)
      await tab(c); assert.equal(await c.isVisible('#btnProjUndo'), true)
      c.once('dialog', d => d.accept())
      await Promise.all([c.waitForEvent('load'), c.click('#btnProjUndo')]); await ready(c)
      assert.deepEqual(await state(c), mine)
      await tab(c); assert.equal(await c.isVisible('#btnProjUndo'), false)
    })
    await test('clearing data also removes the undo copy', async () => {
      await restore(c, file); c.once('dialog', d => d.accept())
      await c.evaluate(() => document.getElementById('btnClear').onclick())
      assert.equal(await c.evaluate(() => DB.get('restoreUndo')), null)
    })
    await test('a project on the built-in grid returns to it, and an uncompressed file works', async () => {
      const d = await open(A), f = path.join(dir, 'd.wwproj'); await seed(d, FIX, null, PREFS)
      const s = await state(d); assert.deepEqual(s.btopo, { builtin: true })
      await d.evaluate(() => { window.CompressionStream = undefined }); await save(d, f)
      assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).project.grid.builtin, true)
      await restore(b, f); assert.deepEqual(await state(b), s)
      assert.deepEqual(await b.evaluate(() => [BTOPO.nc, BTOPO.nr, BTOPO.valid > 0]), [1399, 2469, true])
    })
    await test('a CSV import and a full-size grid survive', async () => {
      const e = await open(A), f = path.join(dir, 'e.wwproj')
      await e.evaluate(async () => {
        const rows = Array.from({ length: 3000 }, (_, i) => ({ id: 'S' + i, latitude: String(53 + i / 1e4), longitude: '-113.5', depth: '12' })), ints = rows.flatMap(r => [{ id: r.id, top: '0', bottom: '5', description: 'clay till' }, { id: r.id, top: '5', bottom: '12', description: 'sandstone' }])
        await importTables({ B: { headers: Object.keys(rows[0]), rows }, I: { headers: Object.keys(ints[0]), rows: ints } }, 'Synthetic CSV', {})
        BTOPO = { ...BTOPO, builtin: undefined, name: 'own.asc', key: 'own|1' }; delete BTOPO.builtin; await DB.put('btopo', BTOPO)
      })
      const digest = p => p.evaluate(async () => { const g = await DB.get('btopo'); return [projCrc(JSON.stringify(await DB.get('bh'))), (await DB.get('bh')).length, g.name, projCrc(new Uint32Array(g.data.buffer).join())] })
      const want = await digest(e); assert.equal(want[1], 3000)
      await save(e, f); await restore(b, f); assert.deepEqual(await digest(b), want)
      console.log('   file size ' + (fs.statSync(f).size / 1e6).toFixed(1) + ' MB')
    })
    assert.deepEqual(errors, [], 'no page errors')
    console.log(n + ' passed')
  } finally { await browser.close(); servers.forEach(s => s.close()); fs.rmSync(dir, { recursive: true, force: true }) }
})().catch(e => { console.error(e); process.exit(1) })
