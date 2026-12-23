import { strFromU8, unzipSync } from 'fflate';
import readXlsxFile from 'read-excel-file/node';
import { badRequest } from '../lib/errors.js';
import type { QuestionInput } from './content.js';

/**
 * Reads the Round 1 question sheet: the standard Kahoot import template (.xlsx).
 * Columns: Question, Answer 1–4, Time limit, Correct answer(s). Columns are found by their
 * headings, so the instructions above the table and the numbering column do not matter.
 */
export const MAX_QUESTION = 120;
export const MAX_ANSWER = 75;
const MIN_TIME = 5;
const MAX_TIME = 240;
/** Points per question, on the same scale as the rest of the question bank. */
const POINTS = 10;
const TEMPLATE_SAMPLE = 'which spreadsheet tools can read this sheet and export to xlsx format?';

export interface SheetIssue {
  row: number; // as numbered in Excel
  message: string;
}
export interface ParsedSheet {
  questions: (QuestionInput & { row: number })[];
  errors: SheetIssue[];
  warnings: SheetIssue[];
}

type Cell = unknown;
const text = (v: Cell): string => (v == null || v instanceof Date ? '' : typeof v === 'boolean' ? String(v).toUpperCase() : String(v).trim());
const length = (s: string) => [...s].length;

function findColumns(rows: Cell[][]) {
  for (let i = 0; i < rows.length; i++) {
    const head = rows[i]!.map((c) => text(c).toLowerCase());
    const col = (re: RegExp) => head.findIndex((h) => re.test(h));
    const question = col(/^question\b/);
    const answers = [1, 2, 3, 4].map((n) => col(new RegExp(`^answer ?${n}\\b`)));
    if (question < 0 || answers[0]! < 0) continue;
    const cols = { header: i, question, answers, time: col(/^time/), correct: col(/^correct/) };
    const missing = [...answers.map((a, n) => (a < 0 ? `Answer ${n + 1}` : '')), cols.time < 0 ? 'Time limit' : '', cols.correct < 0 ? 'Correct answer(s)' : ''].filter(Boolean);
    if (missing.length) throw badRequest(`The heading row is missing: ${missing.join(', ')}. Use the question template without renaming its columns.`);
    return cols;
  }
  throw badRequest('Could not find the heading row (Question, Answer 1 … Correct answer(s)). Use the question template.');
}

export function parseQuestionRows(rows: Cell[][]): ParsedSheet {
  const cols = findColumns(rows);
  const out: ParsedSheet = { questions: [], errors: [], warnings: [] };
  const seen = new Map<string, number>();

  for (let i = cols.header + 1; i < rows.length; i++) {
    const cells = rows[i]!;
    const row = i + 1;
    const used = [cols.question, ...cols.answers, cols.time, cols.correct];
    if (used.every((c) => cells[c] == null || text(cells[c]) === '' && !(cells[c] instanceof Date))) continue;

    const problems: string[] = [];
    if (used.some((c) => cells[c] instanceof Date)) problems.push('Excel turned a cell into a date; format it as Text and type it again');

    const prompt = text(cells[cols.question]);
    if (!prompt) problems.push('the question is empty');
    else if (length(prompt) < 3) problems.push('the question is too short');
    else if (length(prompt) > MAX_QUESTION) problems.push(`the question has ${length(prompt)} characters (maximum ${MAX_QUESTION})`);

    const answers = cols.answers.map((c) => text(cells[c]));
    const filled = answers.map((a, n) => (a ? n : -1)).filter((n) => n >= 0);
    if (filled.length < 2) problems.push('at least two answers are needed');
    for (const n of filled) if (length(answers[n]!) > MAX_ANSWER) problems.push(`answer ${n + 1} has ${length(answers[n]!)} characters (maximum ${MAX_ANSWER})`);
    if (new Set(filled.map((n) => answers[n])).size !== filled.length) problems.push('two answers are the same');

    const timeText = text(cells[cols.time]);
    const time = Number(timeText);
    if (!timeText) problems.push('the time limit is empty');
    else if (!Number.isInteger(time) || time < MIN_TIME || time > MAX_TIME) problems.push(`the time limit "${timeText}" must be a whole number of seconds from ${MIN_TIME} to ${MAX_TIME}`);

    // Answer numbers refer to the sheet's columns, so an empty answer in between does not shift them.
    const correctText = text(cells[cols.correct]);
    const parts = correctText.split(/[\s,;]+/).filter(Boolean);
    let correct: number[] = [];
    if (!parts.length) problems.push('no correct answer is given');
    else if (parts.some((p) => !/^[1-4]$/.test(p))) {
      problems.push(`correct answer "${correctText}" must be answer numbers from 1 to 4, separated by commas (like 1,3)${/^\d[\d.]+$/.test(correctText) ? '. Excel may have changed it to a number: format the cell as Text' : ''}`);
    } else {
      correct = [...new Set(parts.map((p) => Number(p) - 1))].sort((a, b) => a - b);
      const blank = correct.filter((n) => !answers[n]);
      if (blank.length) problems.push(`correct answer ${blank.map((n) => n + 1).join(', ')} points to an empty answer`);
    }

    const same = JSON.stringify([prompt, ...answers]).toLowerCase();
    if (prompt && seen.has(same)) problems.push(`this question repeats row ${seen.get(same)}`);
    else seen.set(same, row);

    if (problems.length) {
      out.errors.push(...problems.map((message) => ({ row, message })));
      continue;
    }
    if (prompt.toLowerCase() === TEMPLATE_SAMPLE) out.warnings.push({ row, message: 'this is the template’s sample question; replace it before the event' });
    out.questions.push({
      row,
      type: correct.length > 1 ? 'multiple' : 'single',
      category: 'General',
      prompt,
      options: filled.map((n) => answers[n]!),
      correct: correct.map((n) => filled.indexOf(n)),
      marks: POINTS,
      negativeMarks: 0,
      timeLimitSec: time,
      active: true,
    });
  }
  if (!out.questions.length && !out.errors.length) throw badRequest('The file has no questions under the heading row.');
  return out;
}

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/**
 * Excel stores 50% as the number 0.5 plus a cell format, and the library returns only the number.
 * This puts back what the sheet shows, with the same number of decimals.
 */
function restorePercentages(file: Buffer, rows: Cell[][]) {
  const parts = unzipSync(file, { filter: (f) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|styles\.xml|worksheets\/[^/]+\.xml)$/.test(f.name) });
  const xml = (name: string) => (parts[name] ? strFromU8(parts[name]) : '');
  const styles = xml('xl/styles.xml');
  const formats = new Map([['9', '0%'], ['10', '0.00%']]);
  for (const [tag] of styles.matchAll(/<(?:\w+:)?numFmt\s[^>]*>/g)) formats.set(attr(tag, 'numFmtId') ?? '', attr(tag, 'formatCode') ?? '');
  const cellStyles = /<(?:\w+:)?cellXfs[\s>][\s\S]*?<\/(?:\w+:)?cellXfs>/.exec(styles)?.[0] ?? '';
  /** Decimals shown by each percentage style; undefined for every other style. */
  const decimals = [...cellStyles.matchAll(/<(?:\w+:)?xf\s[^>]*>/g)].map(([tag]) => {
    const shown = (formats.get(attr(tag, 'numFmtId') ?? '') ?? '').split(';')[0]!.replace(/&quot;.*?&quot;|\\./g, '');
    return shown.includes('%') ? (/\.([0#?]+)/.exec(shown)?.[1]!.length ?? 0) : undefined;
  });
  if (decimals.every((d) => d === undefined)) return rows;

  // The first sheet in the workbook, which is the one the library reads.
  const first = attr(/<(?:\w+:)?sheet\s[^>]*>/.exec(xml('xl/workbook.xml'))?.[0] ?? '', 'r:id');
  const link = [...xml('xl/_rels/workbook.xml.rels').matchAll(/<(?:\w+:)?Relationship\s[^>]*>/g)].find(([tag]) => attr(tag, 'Id') === first)?.[0] ?? '';
  const target = attr(link, 'Target') ?? '';
  const sheet = xml(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  for (const [, tag] of sheet.matchAll(/<(?:\w+:)?c(\s[^>]*[^/])>/g)) {
    const places = decimals[Number(attr(tag!, 's') ?? 0)];
    const at = /^([A-Z]+)(\d+)$/.exec(attr(tag!, 'r') ?? '');
    if (places === undefined || !at) continue;
    const row = rows[Number(at[2]) - 1];
    const col = [...at[1]!].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const value = row?.[col];
    if (typeof value === 'number') row![col] = `${(value * 100).toFixed(places)}%`;
  }
  return rows;
}

async function readRows(file: Buffer): Promise<Cell[][]> {
  try {
    return restorePercentages(file, (await readXlsxFile(file)) as Cell[][]);
  } catch {
    throw badRequest('This file could not be read. Save it as an Excel workbook (.xlsx) and try again.');
  }
}

export const parseQuestionFile = async (file: Buffer): Promise<ParsedSheet> => parseQuestionRows(await readRows(file));

/** The first sheet as text, for the team import. */
export const readSheetText = async (file: Buffer) => (await readRows(file)).map((r) => r.map(text));
