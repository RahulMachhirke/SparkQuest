import { describe, expect, it } from 'vitest';
import readXlsxFile from 'read-excel-file/node';
import { writeXlsx } from '../../server/src/lib/xlsx';

describe('Excel writer', () => {
  it('writes sheets that an Excel reader opens, with text and numbers intact', async () => {
    const file = writeXlsx([
      { name: 'Standings', rows: [['Rank', 'Team', 'Score'], [1, 'Null <Pointers> & "Co"', 953.5], [2, 'टीम', 0]], widths: [6, 20, 8] },
      { name: 'Answers', rows: [['Q', 'Answer'], [1, null], [2, 'B. Stack']] },
    ]);
    expect((await readXlsxFile(file)) as unknown[][]).toEqual([['Rank', 'Team', 'Score'], [1, 'Null <Pointers> & "Co"', 953.5], [2, 'टीम', 0]]);
    expect((await readXlsxFile(file, { sheet: 'Answers' })) as unknown[][]).toEqual([['Q', 'Answer'], [1, null], [2, 'B. Stack']]);
  });
});
