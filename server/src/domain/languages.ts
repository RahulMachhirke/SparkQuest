export type LanguageKey = 'python' | 'cpp' | 'c' | 'java';

export interface LanguageInfo {
  key: LanguageKey;
  label: string;
  /** Regexes matched against Judge0 /languages names during discovery (first match wins). */
  judgeNamePatterns: RegExp[];
  fileName: string;
}

export const LANGUAGES: Record<LanguageKey, LanguageInfo> = {
  python: { key: 'python', label: 'Python 3', judgeNamePatterns: [/^python \(3\./i], fileName: 'main.py' },
  cpp: { key: 'cpp', label: 'C++', judgeNamePatterns: [/^c\+\+ \(gcc/i, /^c\+\+ \(clang/i], fileName: 'main.cpp' },
  c: { key: 'c', label: 'C', judgeNamePatterns: [/^c \(gcc/i, /^c \(clang/i], fileName: 'main.c' },
  java: { key: 'java', label: 'Java', judgeNamePatterns: [/^java \(openjdk/i, /^java/i], fileName: 'Main.java' },
};

export const LANGUAGE_KEYS = Object.keys(LANGUAGES) as LanguageKey[];

export function isLanguageKey(v: unknown): v is LanguageKey {
  return typeof v === 'string' && v in LANGUAGES;
}

/**
 * Pick a Judge0 language id for every app language from the instance's /languages list.
 * Prefers the highest version among matching names. Never assumes ids are stable across
 * deployments; organisers can override the result in configuration.
 */
export function mapJudgeLanguages(list: { id: number; name: string }[]): Partial<Record<LanguageKey, { id: number; name: string }>> {
  const out: Partial<Record<LanguageKey, { id: number; name: string }>> = {};
  for (const key of LANGUAGE_KEYS) {
    for (const pattern of LANGUAGES[key].judgeNamePatterns) {
      const matches = list.filter((l) => pattern.test(l.name));
      if (matches.length) {
        matches.sort((a, b) => compareVersionInName(b.name, a.name) || b.id - a.id);
        out[key] = matches[0];
        break;
      }
    }
  }
  return out;
}

function compareVersionInName(a: string, b: string): number {
  const va = (a.match(/(\d+(?:\.\d+)*)/)?.[1] ?? '0').split('.').map(Number);
  const vb = (b.match(/(\d+(?:\.\d+)*)/)?.[1] ?? '0').split('.').map(Number);
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const d = (va[i] ?? 0) - (vb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
