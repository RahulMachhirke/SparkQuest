import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, startRound, type Client, type Harness } from '../helpers';
import { strToU8, zipSync } from 'fflate';
import { parseQuestionFile, parseQuestionRows } from '../../server/src/services/question-file';

const HEAD = [null, 'Question - 120 max length', 'Answer 1 - 75 max length', 'Answer 2 - 75 max length', 'Answer 3 - 75 max length', 'Answer 4 - 75 max length', 'Time limit', 'Correct answer(s)'];
const sheet = (...rows: unknown[][]) => parseQuestionRows([[null, 'Quiz template'], HEAD, ...rows.map((r, i) => [i + 1, ...r])]);

describe('question sheet rules', () => {
  it('reads single and multi-select questions and skips blank numbered rows', () => {
    const r = sheet(['What is 2 + 2?', 3, 4, null, null, 20, 2], [null, null, null, null, null, null, null], ['Pick the primes', '2', '3', '4', '5', '30', '1, 2,4']);
    expect(r.errors).toEqual([]);
    expect(r.questions).toHaveLength(2);
    expect(r.questions[0]).toMatchObject({ row: 3, type: 'single', options: ['3', '4'], correct: [1], timeLimitSec: 20 });
    expect(r.questions[1]).toMatchObject({ row: 5, type: 'multiple', correct: [0, 1, 3], timeLimitSec: 30 });
  });

  it('keeps the right answer when an answer column in between is empty', () => {
    expect(sheet(['Capital of India?', 'Pune', null, 'New Delhi', null, 20, 3]).questions[0]).toMatchObject({ options: ['Pune', 'New Delhi'], correct: [1] });
  });

  it.each([
    ['empty question', [null, 'a', 'b', null, null, 20, 1], /question is empty/],
    ['long question', ['x'.repeat(121), 'a', 'b', null, null, 20, 1], /121 characters/],
    ['long answer', ['Why?', 'a'.repeat(76), 'b', null, null, 20, 1], /answer 1 has 76/],
    ['one answer', ['Why?', 'a', null, null, null, 20, 1], /two answers are needed/],
    ['repeated answers', ['Why?', 'a', 'a', null, null, 20, 1], /same/],
    ['no time', ['Why?', 'a', 'b', null, null, null, 1], /time limit is empty/],
    ['bad time', ['Why?', 'a', 'b', null, null, 'fast', 1], /whole number/],
    ['no correct answer', ['Why?', 'a', 'b', null, null, 20, null], /no correct answer/],
    ['correct answer out of range', ['Why?', 'a', 'b', null, null, 20, 5], /from 1 to 4/],
    ['Excel joined 1,3 into a number', ['Why?', 'a', 'b', 'c', null, 20, 13], /format the cell as Text/],
    ['correct answer is blank', ['Why?', 'a', 'b', null, null, 20, 4], /empty answer/],
    ['date cell', ['Why?', 'a', 'b', null, null, 20, new Date()], /date/],
  ])('reports %s with its Excel row', (_name, row, message) => {
    const r = sheet(row as unknown[]);
    expect(r.questions).toEqual([]);
    expect(r.errors.every((e) => e.row === 3)).toBe(true);
    expect(r.errors.map((e) => e.message).join('; ')).toMatch(message);
  });

  it('refuses a sheet without the template headings', () => {
    expect(() => parseQuestionRows([['Name', 'College'], ['a', 'b']])).toThrow(/heading row/);
  });
});

/** A minimal workbook whose cells are [value, style]. Styles: 0 plain, 1 "0%", 2 custom "0.0%", 3 text with a percent sign in quotes. */
function workbook(rows: (string | [number, number])[][]) {
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const cell = (v: string | [number, number], ref: string) => (typeof v === 'string' ? `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>` : `<c r="${ref}" s="${v[1]}"><v>${v[0]}</v></c>`);
  const data = rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => (v === '' ? '' : cell(v, 'ABCDEFG'[j]! + (i + 1)))).join('')}</row>`).join('');
  return Buffer.from(zipSync(Object.fromEntries(Object.entries({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    'xl/workbook.xml': `<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="Quiz" sheetId="1" r:id="rId7"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId8" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${M}"><numFmts count="2"><numFmt numFmtId="164" formatCode="0.0%"/><numFmt numFmtId="165" formatCode="0.0&quot; of %&quot;"/></numFmts><cellStyleXfs count="1"><xf numFmtId="9"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="9"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${M}"><sheetData>${data}</sheetData></worksheet>`,
  }).map(([k, v]) => [k, strToU8(v)]))));
}

it('reads percentages the way Excel shows them, and leaves other numbers alone', async () => {
  const head = ['Question', 'Answer 1', 'Answer 2', 'Answer 3', 'Answer 4', 'Time limit', 'Correct answer(s)'];
  const r = await parseQuestionFile(workbook([head,
    ['What share is one half?', [0.5, 1], [1, 1], [0.125, 2], [1.5, 1], [20, 0], [1, 0]],
    ['Which number is one half?', [0.5, 0], '', [0.07, 1], [0.25, 3], [20, 0], [1, 0]],
  ]));
  expect(r.errors).toEqual([]);
  expect(r.questions.map((q) => q.options)).toEqual([['50%', '100%', '12.5%', '150%'], ['0.5', '7%', '0.25']]);
});

describe('uploading the sheet', () => {
  let h: Harness;
  let admin: Client;
  let cookie: string;
  const file = readFileSync(new URL('../fixtures/question-template.xlsx', import.meta.url));
  const upload = async (body: Buffer, query = '', as = cookie) => {
    const r = await h.app.inject({ method: 'POST', url: `/api/admin/rounds/r1/questions/file${query}`, payload: body, headers: { cookie: as, 'x-anvay-csrf': '1', 'content-type': 'application/octet-stream' } });
    return { status: r.statusCode, body: r.json() };
  };
  const signIn = async (username: string) => {
    const r = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password: 'test-password-123' }, headers: { 'x-anvay-csrf': '1' } });
    return `anvay_sid=${r.cookies.find((c) => c.name === 'anvay_sid')!.value}`;
  };
  beforeAll(async () => {
    h = await createHarness({ teams: 2 });
    cookie = await signIn('admin');
    admin = await h.login('admin');
  });
  afterAll(async () => h?.close());

  it('checks the file without changing the questions', async () => {
    const before = (await admin.get('/api/admin/rounds/r1/questions')).body.length;
    const r = await upload(file);
    expect(r.status).toBe(200);
    expect(r.body.questions).toHaveLength(1);
    expect(r.body.warnings[0]).toMatchObject({ row: 9 });
    expect((await admin.get('/api/admin/rounds/r1/questions')).body).toHaveLength(before);
  });

  it('refuses teams and files that are not Excel', async () => {
    expect((await upload(file, '?apply=1', await signIn('anv001'))).status).toBe(403);
    expect((await upload(Buffer.from('not a workbook'), '?apply=1')).status).toBe(400);
  });

  it('replaces the stored questions, can be repeated, and the quiz serves them', async () => {
    expect((await upload(file, '?apply=1')).status).toBe(200);
    expect((await upload(file, '?apply=1')).status).toBe(200);
    const rows = await h.ctx.sql`select q.prompt, q.type, q.correct, q.time_limit_sec from questions q join rounds r on r.id = q.round_id where r.key = 'r1'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'multiple', correct: [0, 1, 2, 3], time_limit_sec: 30 });

    await startRound(admin, 'r1', { mode: 'rapid' });
    const team = await h.login('anv002');
    const quiz = await team.get('/api/rounds/r1/quiz');
    expect(quiz.body.current).toMatchObject({ prompt: rows[0]!.prompt, options: ['Excel', 'Google Docs', 'Numbers', 'LibreOffice'] });
    const a = await team.post(`/api/rounds/r1/quiz/rapid/${quiz.body.current.id}`, { selected: [0, 1, 2, 3] });
    expect(a.status).toBe(200);
    expect(a.body.outcome).toBe('correct');
  });

  it('is locked once the round has started', async () => {
    expect((await upload(file, '?apply=1')).status).toBe(409);
  });
});
