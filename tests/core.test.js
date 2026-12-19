// Pokretanje: node tests/core.test.js [mapa-s-primjerima-jpg]
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const S = require('../core.js');

let passed = 0;
function t(name, fn) { fn(); passed++; console.log('ok  ' + name); }
function ab(file) { const b = fs.readFileSync(file); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }

const samples = process.argv[2];
if (samples) {
  t('EXIF DateTimeOriginal ima prednost', () => {
    assert.deepStrictEqual(S.parseExifDate(ab(path.join(samples, 'with_exif.jpg'))), { y: 2021, m: 7, d: 15, hh: 18, mm: 30, ss: 5 });
  });
  t('EXIF samo IFD0 datum (rezervno)', () => {
    assert.deepStrictEqual(S.parseExifDate(ab(path.join(samples, 'only_ifd0.jpg'))), { y: 2019, m: 12, d: 31, hh: 23, mm: 59, ss: 58 });
  });
  t('bez EXIF-a vraća null', () => {
    assert.strictEqual(S.parseExifDate(ab(path.join(samples, 'no_exif.jpg'))), null);
  });
}
t('oštećen/prazan buffer ne ruši', () => {
  assert.strictEqual(S.parseExifDate(new ArrayBuffer(0)), null);
  assert.strictEqual(S.parseExifDate(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE1, 0x00, 0x02]).buffer), null);
  assert.strictEqual(S.parseExifDate(new Uint8Array([1, 2, 3, 4, 5]).buffer), null);
});

t('datum iz imena', () => {
  assert.deepStrictEqual(S.dateFromName('IMG_20230326_104600.jpg'), { y: 2023, m: 3, d: 26, hh: 10, mm: 46, ss: 0 });
  assert.deepStrictEqual(S.dateFromName('2023-03-26 izlet.jpg'), { y: 2023, m: 3, d: 26, hh: 0, mm: 0, ss: 0 });
  assert.strictEqual(S.dateFromName('Tori_i_Nara_32.jpg'), null);
  assert.strictEqual(S.dateFromName('20231345.jpg'), null);
  assert.strictEqual(S.dateFromName('scan_12345678901.jpg'), null);
});

t('redoslijed izvora datuma', () => {
  const ex = { y: 2020, m: 1, d: 2, hh: 3, mm: 4, ss: 5 };
  assert.strictEqual(S.pickDate(ex, 'IMG_20230326.jpg', 0).source, 'snimanje');
  assert.strictEqual(S.pickDate(null, 'IMG_20230326.jpg', 0).source, 'ime');
  assert.strictEqual(S.pickDate(null, 'x.jpg', Date.UTC(2022, 5, 5, 12)).source, 'izmjena');
  assert.strictEqual(S.pickDate(null, 'IMG_20230326.jpg', Date.UTC(2022, 5, 5, 12)).source, 'izmjena'); // izmjena ima prednost pred imenom
  assert.strictEqual(S.pickDate(null, 'x.jpg', 0).source, 'nepoznato');
});

t('klasifikacija', () => {
  assert.strictEqual(S.classify('a.JPG'), 'foto');
  assert.strictEqual(S.classify('a.MP4'), 'video');
  assert.strictEqual(S.classify('a.pdf'), 'dokument');
  assert.strictEqual(S.classify('a.xyz'), 'ostalo');
  assert.strictEqual(S.classify('bezekstenzije'), 'ostalo');
  assert.ok(S.isIgnored('Thumbs.db'));
});

t('ciljni put: snimanje ima vrijeme, izmjena nema', () => {
  assert.strictEqual(
    S.targetPath({ name: 'Tori Nara 32.jpg', date: { y: 2021, m: 7, d: 15, hh: 18, mm: 30, ss: 5 }, dateSource: 'snimanje' }),
    '2021/2021-07/2021-07-15_183005_Tori Nara 32.jpg');
  assert.strictEqual(
    S.targetPath({ name: 'x.mp4', date: { y: 2024, m: 2, d: 6, hh: 19, mm: 32, ss: 6 }, dateSource: 'izmjena' }),
    '2024/2024-02/2024-02-06_x.mp4');
  assert.strictEqual(S.targetPath({ name: 'a.pdf', date: null, dateSource: 'nepoznato' }), 'Bez datuma/a.pdf');
});

t('ime koje već počinje datumom se ne duplicira', () => {
  const d = { y: 2023, m: 3, d: 26, hh: 10, mm: 46, ss: 0 };
  assert.strictEqual(S.targetPath({ name: 'IMG_20230326_104600.jpg', date: d, dateSource: 'ime' }), '2023/2023-03/2023-03-26_104600.jpg');
  assert.strictEqual(S.targetPath({ name: '2023-03-26 izlet na more.jpg', date: { y: 2023, m: 3, d: 26, hh: 0, mm: 0, ss: 0 }, dateSource: 'ime' }), '2023/2023-03/2023-03-26_izlet na more.jpg');
  assert.strictEqual(S.targetPath({ name: 'Tori_i_Nara_32.jpg', date: d, dateSource: 'snimanje' }), '2023/2023-03/2023-03-26_104600_Tori_i_Nara_32.jpg');
});

t('opasni znakovi u imenu se čiste', () => {
  const p = S.targetPath({ name: 'a:b*c?.jpg', date: { y: 2020, m: 1, d: 1, hh: 0, mm: 0, ss: 0 }, dateSource: 'izmjena' });
  assert.ok(!/[:*?]/.test(p.split('/').pop()));
});

t('duplikati: ostaje kopija s najkraćim putem', () => {
  const files = [
    { path: 'b/dugi/put/a.jpg', size: 10, key: 'k1' },
    { path: 'a.jpg', size: 10, key: 'k1' },
    { path: 'c.jpg', size: 10, key: null },
    { path: 'd.jpg', size: 10, key: 'k2' }
  ];
  const g = S.groupDuplicates(files);
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].keep.path, 'a.jpg');
  assert.strictEqual(g[0].extras.length, 1);
});

t('plan: duplikat se ne kopira, sudar odredišta dobiva sufiks, ništa se ne gubi', () => {
  const d = { y: 2022, m: 5, d: 5, hh: 1, mm: 2, ss: 3 };
  const files = [
    { path: 'x/a.jpg', name: 'a.jpg', size: 5, kind: 'foto', date: d, dateSource: 'snimanje', key: 'k' },
    { path: 'y/a.jpg', name: 'a.jpg', size: 5, kind: 'foto', date: d, dateSource: 'snimanje', key: 'k' },
    { path: 'z/a.jpg', name: 'a.jpg', size: 7, kind: 'foto', date: d, dateSource: 'snimanje', key: null }
  ];
  const plan = S.buildPlan(files, S.groupDuplicates(files));
  assert.strictEqual(plan.length, 3);
  assert.strictEqual(plan.filter(r => r.action === 'duplikat').length, 1);
  const targets = plan.filter(r => r.to).map(r => r.to.toLowerCase());
  assert.strictEqual(new Set(targets).size, targets.length);
  assert.ok(plan.every(r => r.action === 'kopiraj' || r.action === 'duplikat'));
});

t('grupiranje po mapi prve razine', () => {
  const files = [
    { path: 'a.jpg', name: 'a.jpg', size: 1, kind: 'foto' },
    { path: 'Ljeto/b.heic', name: 'b.heic', size: 2, kind: 'foto' },
    { path: 'Ljeto/pod/c.jpg', name: 'c.jpg', size: 3, kind: 'foto' },
    { path: 'Ljeto/d.pdf', name: 'd.pdf', size: 4, kind: 'dokument' },
    { path: 'Papiri/e.pdf', name: 'e.pdf', size: 5, kind: 'dokument' }
  ];
  const g = S.groupByFolder(files);
  assert.strictEqual(g[0].name, 'Ljeto');
  assert.strictEqual(g[0].count, 3);
  assert.strictEqual(g[0].size, 9);
  assert.strictEqual(g[0].kinds.foto, 2);
  assert.strictEqual(g[0].thumb.name, 'c.jpg'); // heic se ne koristi kao sličica
  assert.ok(g.some(x => x.name === '(glavna mapa)' && x.count === 1));
  assert.ok(S.groupByFolder(files, 'Moje fotke').some(x => x.name === 'Moje fotke' && x.count === 1)); // korijen nosi ime odabrane mape
  assert.strictEqual(S.folderOf('x/y/z.jpg'), 'x');
  assert.strictEqual(S.folderOf('z.jpg'), '');
});

t('CSV: zaglavlje, navodnici i BOM', () => {
  const csv = S.planToCsv([{ action: 'kopiraj', from: 'a;b.jpg', to: 'x', note: 'n "q"', size: 1, kind: 'foto' }]);
  assert.ok(csv.charCodeAt(0) === 0xFEFF);
  assert.ok(csv.includes('"a;b.jpg"'));
  assert.ok(csv.includes('"n ""q"""'));
});

t('humanSize', () => {
  assert.strictEqual(S.humanSize(0), '0 B');
  assert.strictEqual(S.humanSize(1536), '1,50 KB');
  assert.strictEqual(S.humanSize(4005056731), '3,73 GB');
});

console.log('\n' + passed + ' testova prošlo');
