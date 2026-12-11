import type { ProblemVersionInput } from '../services/content.js';
import { SOLVERS } from './solvers.js';

/**
 * Demonstration problem set. Organisers replace these with their own before the event.
 * Expected outputs are generated from the reference behaviour, and the reference programs are
 * checked against them by `tests/integration/seed-references.test.ts` when compilers are
 * available locally.
 */

type T = { kind: 'sample' | 'hidden' | 'edge'; input: string; weight?: number; explanation?: string };

function withOutputs(slug: string, tests: T[]): ProblemVersionInput['tests'] {
  const solve = SOLVERS[slug]!;
  return tests.map((t) => ({ kind: t.kind, input: t.input, expectedOutput: solve(t.input), weight: t.weight ?? 1, explanation: t.explanation ?? null }));
}

function randArray(seed: number, n: number, lo: number, hi: number) {
  let x = seed >>> 0;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out.push(lo + (x % (hi - lo + 1)));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Round 2 — Bug Hunt
// ---------------------------------------------------------------------------

const pairSum: { slug: string; title: string; version: ProblemVersionInput } = {
  slug: 'pair-sum',
  title: 'Pair Count',
  version: {
    statement:
      'You are given an array of n integers and a target k. Count the number of index pairs (i, j) with i < j such that a[i] + a[j] = k.\n\nThe program below is supposed to do this, but it contains bugs. Fix it without rewriting the approach.',
    inputSpec: 'The first line contains n and k. The second line contains n integers a[0..n-1].',
    outputSpec: 'Print a single integer: the number of valid pairs.',
    constraints: '1 ≤ n ≤ 2000\n-10^6 ≤ a[i], k ≤ 10^6',
    bugNotes: 'Planted: syntax error (Python missing colon / C++ missing semicolon / Java missing semicolon / C missing semicolon); inner loop starts at i instead of i + 1 (counts a[i] + a[i]).',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    compareMode: 'trim_lines',
    floatTolerance: 1e-6,
    maxScore: 100,
    scoring: 'weighted',
    starterCode: {
      python: `def count_pairs(arr, k)
    count = 0
    for i in range(len(arr)):
        for j in range(i, len(arr)):
            if arr[i] + arr[j] == k:
                count += 1
    return count

n, k = map(int, input().split())
arr = list(map(int, input().split()))
print(count_pairs(arr, k))
`,
      cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    int n, k;
    cin >> n >> k;
    vector<int> a(n);
    for (int i = 0; i < n; i++) cin >> a[i];
    long long count = 0
    for (int i = 0; i < n; i++)
        for (int j = i; j < n; j++)
            if (a[i] + a[j] == k) count++;
    cout << count << endl;
    return 0;
}
`,
      c: `#include <stdio.h>

int main() {
    int n, k;
    scanf("%d %d", &n, &k);
    int a[2000];
    for (int i = 0; i < n; i++) scanf("%d", &a[i]);
    long long count = 0
    for (int i = 0; i < n; i++)
        for (int j = i; j < n; j++)
            if (a[i] + a[j] == k) count++;
    printf("%lld\\n", count);
    return 0;
}
`,
      java: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt(), k = sc.nextInt();
        int[] a = new int[n];
        for (int i = 0; i < n; i++) a[i] = sc.nextInt();
        long count = 0
        for (int i = 0; i < n; i++)
            for (int j = i; j < n; j++)
                if (a[i] + a[j] == k) count++;
        System.out.println(count);
    }
}
`,
    },
    referenceSolution: {
      python: `def count_pairs(arr, k):
    count = 0
    for i in range(len(arr)):
        for j in range(i + 1, len(arr)):
            if arr[i] + arr[j] == k:
                count += 1
    return count

n, k = map(int, input().split())
arr = list(map(int, input().split()))
print(count_pairs(arr, k))
`,
      cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    int n, k;
    cin >> n >> k;
    vector<int> a(n);
    for (int i = 0; i < n; i++) cin >> a[i];
    long long count = 0;
    for (int i = 0; i < n; i++)
        for (int j = i + 1; j < n; j++)
            if (a[i] + a[j] == k) count++;
    cout << count << endl;
    return 0;
}
`,
      c: `#include <stdio.h>

int main() {
    int n, k;
    scanf("%d %d", &n, &k);
    int a[2000];
    for (int i = 0; i < n; i++) scanf("%d", &a[i]);
    long long count = 0;
    for (int i = 0; i < n; i++)
        for (int j = i + 1; j < n; j++)
            if (a[i] + a[j] == k) count++;
    printf("%lld\\n", count);
    return 0;
}
`,
      java: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt(), k = sc.nextInt();
        int[] a = new int[n];
        for (int i = 0; i < n; i++) a[i] = sc.nextInt();
        long count = 0;
        for (int i = 0; i < n; i++)
            for (int j = i + 1; j < n; j++)
                if (a[i] + a[j] == k) count++;
        System.out.println(count);
    }
}
`,
    },
    tests: withOutputs('pair-sum', [
      { kind: 'sample', input: '5 6\n1 5 3 3 2\n', explanation: 'Pairs: (1,5) and (3,3).' },
      { kind: 'sample', input: '4 10\n1 2 3 4\n' },
      { kind: 'hidden', input: '6 4\n2 2 2 2 2 2\n', weight: 2 },
      { kind: 'hidden', input: `2000 0\n${randArray(7, 2000, -50, 50).join(' ')}\n`, weight: 2 },
      { kind: 'edge', input: '1 2\n1\n', weight: 1 },
      { kind: 'edge', input: '3 -4\n-2 -2 0\n', weight: 1 },
    ]),
  },
};

const bracketCheck: { slug: string; title: string; version: ProblemVersionInput } = {
  slug: 'bracket-check',
  title: 'Balanced Brackets',
  version: {
    statement:
      'For each string of brackets, decide whether it is balanced: every opening bracket is closed by the matching bracket type in the correct order.\n\nThe given program crashes on some inputs and gives wrong answers on others.',
    inputSpec: 'The first line contains t. Each of the next t lines contains a string made of the characters ()[]{}. A string may be empty.',
    outputSpec: 'For each string print YES if it is balanced, otherwise NO.',
    constraints: '1 ≤ t ≤ 100\nlength ≤ 10^4',
    bugNotes: 'Planted: pop/peek on empty stack (runtime error on ")("), final check ignores leftover openers (logic), wrong pairing for "]" (logic).',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    compareMode: 'trim_lines',
    floatTolerance: 1e-6,
    maxScore: 100,
    scoring: 'weighted',
    starterCode: {
      python: `def balanced(s):
    pairs = {')': '(', ']': '{', '}': '{'}
    stack = []
    for ch in s:
        if ch in '([{':
            stack.append(ch)
        elif ch in ')]}':
            if stack.pop() != pairs[ch]:
                return False
    return True

t = int(input())
for _ in range(t):
    line = input().strip()
    print("YES" if balanced(line) else "NO")
`,
      cpp: `#include <bits/stdc++.h>
using namespace std;

bool balanced(const string& s) {
    stack<char> st;
    for (char ch : s) {
        if (ch == '(' || ch == '[' || ch == '{') st.push(ch);
        else {
            char top = st.top(); st.pop();
            if (ch == ')' && top != '(') return false;
            if (ch == ']' && top != '{') return false;
            if (ch == '}' && top != '{') return false;
        }
    }
    return true;
}

int main() {
    int t; cin >> t;
    string line; getline(cin, line);
    while (t--) {
        getline(cin, line);
        cout << (balanced(line) ? "YES" : "NO") << "\\n";
    }
}
`,
      c: `#include <stdio.h>
#include <string.h>

char line[10005], st[10005];

int balanced(const char* s) {
    int top = 0;
    for (int i = 0; s[i] && s[i] != '\\n'; i++) {
        char ch = s[i];
        if (ch == '(' || ch == '[' || ch == '{') st[top++] = ch;
        else {
            char o = st[--top];
            if (ch == ')' && o != '(') return 0;
            if (ch == ']' && o != '{') return 0;
            if (ch == '}' && o != '{') return 0;
        }
    }
    return 1;
}

int main() {
    int t;
    scanf("%d\\n", &t);
    while (t--) {
        if (!fgets(line, sizeof line, stdin)) line[0] = 0;
        puts(balanced(line) ? "YES" : "NO");
    }
    return 0;
}
`,
      java: `import java.io.*;
import java.util.*;

public class Main {
    static boolean balanced(String s) {
        Deque<Character> st = new ArrayDeque<>();
        for (char ch : s.toCharArray()) {
            if (ch == '(' || ch == '[' || ch == '{') st.push(ch);
            else {
                char top = st.pop();
                if (ch == ')' && top != '(') return false;
                if (ch == ']' && top != '{') return false;
                if (ch == '}' && top != '{') return false;
            }
        }
        return true;
    }

    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        int t = Integer.parseInt(br.readLine().trim());
        StringBuilder out = new StringBuilder();
        while (t-- > 0) {
            String line = br.readLine();
            if (line == null) line = "";
            out.append(balanced(line.trim()) ? "YES" : "NO").append('\\n');
        }
        System.out.print(out);
    }
}
`,
    },
    referenceSolution: {
      python: `def balanced(s):
    pairs = {')': '(', ']': '[', '}': '{'}
    stack = []
    for ch in s:
        if ch in '([{':
            stack.append(ch)
        elif ch in ')]}':
            if not stack or stack.pop() != pairs[ch]:
                return False
    return not stack

t = int(input())
for _ in range(t):
    try:
        line = input().strip()
    except EOFError:
        line = ""
    print("YES" if balanced(line) else "NO")
`,
      cpp: `#include <bits/stdc++.h>
using namespace std;

bool balanced(const string& s) {
    stack<char> st;
    for (char ch : s) {
        if (ch == '(' || ch == '[' || ch == '{') st.push(ch);
        else if (ch == ')' || ch == ']' || ch == '}') {
            if (st.empty()) return false;
            char top = st.top(); st.pop();
            if (ch == ')' && top != '(') return false;
            if (ch == ']' && top != '[') return false;
            if (ch == '}' && top != '{') return false;
        }
    }
    return st.empty();
}

int main() {
    int t; cin >> t;
    string line; getline(cin, line);
    while (t--) {
        if (!getline(cin, line)) line = "";
        cout << (balanced(line) ? "YES" : "NO") << "\\n";
    }
}
`,
      c: `#include <stdio.h>
#include <string.h>

char line[10005], st[10005];

int balanced(const char* s) {
    int top = 0;
    for (int i = 0; s[i] && s[i] != '\\n'; i++) {
        char ch = s[i];
        if (ch == '(' || ch == '[' || ch == '{') st[top++] = ch;
        else if (ch == ')' || ch == ']' || ch == '}') {
            if (top == 0) return 0;
            char o = st[--top];
            if (ch == ')' && o != '(') return 0;
            if (ch == ']' && o != '[') return 0;
            if (ch == '}' && o != '{') return 0;
        }
    }
    return top == 0;
}

int main() {
    int t;
    if (scanf("%d", &t) != 1) return 0;
    fgets(line, sizeof line, stdin);
    while (t--) {
        if (!fgets(line, sizeof line, stdin)) line[0] = 0;
        puts(balanced(line) ? "YES" : "NO");
    }
    return 0;
}
`,
      java: `import java.io.*;
import java.util.*;

public class Main {
    static boolean balanced(String s) {
        Deque<Character> st = new ArrayDeque<>();
        for (char ch : s.toCharArray()) {
            if (ch == '(' || ch == '[' || ch == '{') st.push(ch);
            else if (ch == ')' || ch == ']' || ch == '}') {
                if (st.isEmpty()) return false;
                char top = st.pop();
                if (ch == ')' && top != '(') return false;
                if (ch == ']' && top != '[') return false;
                if (ch == '}' && top != '{') return false;
            }
        }
        return st.isEmpty();
    }

    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        int t = Integer.parseInt(br.readLine().trim());
        StringBuilder out = new StringBuilder();
        while (t-- > 0) {
            String line = br.readLine();
            if (line == null) line = "";
            out.append(balanced(line.trim()) ? "YES" : "NO").append('\\n');
        }
        System.out.print(out);
    }
}
`,
    },
    tests: withOutputs('bracket-check', [
      { kind: 'sample', input: '3\n([]{})\n([)]\n((\n', explanation: 'The third string leaves two openers unclosed.' },
      { kind: 'hidden', input: '4\n)(\n]\n{[()]}\n[]{}()\n', weight: 2 },
      { kind: 'hidden', input: `2\n${'([{'.repeat(1000)}${'}])'.repeat(1000)}\n${'('.repeat(5000)}${')'.repeat(4999)}\n`, weight: 2 },
      { kind: 'edge', input: '2\n\n[\n', weight: 1, explanation: 'An empty string is balanced.' },
    ]),
  },
};

const maxStreak: { slug: string; title: string; version: ProblemVersionInput } = {
  slug: 'max-streak',
  title: 'Best Streak',
  version: {
    statement:
      'A team recorded the net change in its score after each of n events. Find the largest total of any non-empty run of consecutive events.\n\nThe program uses the right idea but fails on several kinds of input.',
    inputSpec: 'The first line contains n. The second line contains n integers.',
    outputSpec: 'Print the maximum sum of a non-empty contiguous subarray.',
    constraints: '1 ≤ n ≤ 2·10^5\n|a[i]| ≤ 10^9',
    bugNotes: 'Planted: best initialised to 0 (fails all-negative input), 32-bit accumulator overflows (C/C++/Java), reset compares with wrong sign.',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    compareMode: 'trim_lines',
    floatTolerance: 1e-6,
    maxScore: 100,
    scoring: 'weighted',
    starterCode: {
      python: `n = int(input())
a = list(map(int, input().split()))
best = 0
cur = 0
for x in a:
    cur += x
    if cur > 0:
        cur = 0
    best = max(best, cur)
print(best)
`,
      cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    int n; cin >> n;
    vector<int> a(n);
    for (auto& x : a) cin >> x;
    int best = 0, cur = 0;
    for (int x : a) {
        cur += x;
        if (cur > 0) cur = 0;
        best = max(best, cur);
    }
    cout << best << endl;
}
`,
      c: `#include <stdio.h>

int main() {
    int n;
    scanf("%d", &n);
    int best = 0, cur = 0;
    for (int i = 0; i < n; i++) {
        int x; scanf("%d", &x);
        cur += x;
        if (cur > 0) cur = 0;
        if (cur > best) best = cur;
    }
    printf("%d\\n", best);
    return 0;
}
`,
      java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        int n = Integer.parseInt(br.readLine().trim());
        StringTokenizer st = new StringTokenizer(br.readLine());
        int best = 0, cur = 0;
        for (int i = 0; i < n; i++) {
            int x = Integer.parseInt(st.nextToken());
            cur += x;
            if (cur > 0) cur = 0;
            best = Math.max(best, cur);
        }
        System.out.println(best);
    }
}
`,
    },
    referenceSolution: {
      python: `import sys
data = sys.stdin.read().split()
n = int(data[0])
a = list(map(int, data[1:1 + n]))
best = a[0]
cur = 0
for x in a:
    cur = max(x, cur + x)
    best = max(best, cur)
print(best)
`,
      cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    int n; cin >> n;
    vector<long long> a(n);
    for (auto& x : a) cin >> x;
    long long best = a[0], cur = 0;
    for (long long x : a) {
        cur = max(x, cur + x);
        best = max(best, cur);
    }
    cout << best << endl;
}
`,
      c: `#include <stdio.h>

int main() {
    int n;
    scanf("%d", &n);
    long long best = 0, cur = 0;
    for (int i = 0; i < n; i++) {
        long long x; scanf("%lld", &x);
        cur = (cur + x > x) ? cur + x : x;
        if (i == 0 || cur > best) best = cur;
    }
    printf("%lld\\n", best);
    return 0;
}
`,
      java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        int n = Integer.parseInt(br.readLine().trim());
        StringTokenizer st = new StringTokenizer(br.readLine());
        long best = Long.MIN_VALUE, cur = 0;
        for (int i = 0; i < n; i++) {
            long x = Long.parseLong(st.nextToken());
            cur = Math.max(x, cur + x);
            best = Math.max(best, cur);
        }
        System.out.println(best);
    }
}
`,
    },
    tests: withOutputs('max-streak', [
      { kind: 'sample', input: '8\n-2 1 -3 4 -1 2 1 -5\n', explanation: 'The run 4 -1 2 1 sums to 6.' },
      { kind: 'sample', input: '3\n5 -1 5\n' },
      { kind: 'edge', input: '4\n-8 -3 -6 -2\n', weight: 2, explanation: 'All values negative.' },
      { kind: 'hidden', input: `5\n1000000000 1000000000 1000000000 -1 1000000000\n`, weight: 2 },
      { kind: 'hidden', input: `200000\n${randArray(42, 200000, -1000000000, 1000000000).join(' ')}\n`, weight: 2 },
      { kind: 'edge', input: '1\n-7\n', weight: 1 },
    ]),
  },
};

export const BUG_HUNT = [pairSum, bracketCheck, maxStreak];

// ---------------------------------------------------------------------------
// Round 3 — Blind coding tasks (introductory)
// ---------------------------------------------------------------------------

function simple(slug: string, title: string, statement: string, inputSpec: string, outputSpec: string, tests: T[], ref: Record<string, string>): { slug: string; title: string; version: ProblemVersionInput } {
  return {
    slug,
    title,
    version: {
      statement,
      inputSpec,
      outputSpec,
      constraints: '',
      bugNotes: null,
      timeLimitMs: 2000,
      memoryLimitKb: 262144,
      compareMode: 'trim_lines',
      floatTolerance: 1e-6,
      maxScore: 20,
      scoring: 'weighted',
      starterCode: {},
      referenceSolution: ref,
      tests: withOutputs(slug, tests),
    },
  };
}

export const BLIND_TASKS = [
  simple('palindrome', 'Palindrome Check', 'Read a single word and decide whether it reads the same forwards and backwards.', 'One word of lowercase letters (length 1–100).', 'Print YES or NO.',
    [{ kind: 'sample', input: 'level\n' }, { kind: 'hidden', input: 'anvay\n' }, { kind: 'hidden', input: 'abba\n' }, { kind: 'edge', input: 'x\n' }],
    { python: 'w = input().strip()\nprint("YES" if w == w[::-1] else "NO")\n' }),
  simple('fibonacci', 'Fibonacci Series', 'Print the first n numbers of the Fibonacci series starting 0 1 1 2 …', 'One integer n (1 ≤ n ≤ 50).', 'Print the n numbers separated by single spaces.',
    [{ kind: 'sample', input: '7\n' }, { kind: 'hidden', input: '1\n' }, { kind: 'hidden', input: '20\n' }, { kind: 'edge', input: '50\n' }],
    { python: 'n = int(input())\na, b = 0, 1\nout = []\nfor _ in range(n):\n    out.append(a)\n    a, b = b, a + b\nprint(" ".join(map(str, out)))\n' }),
  simple('factorial', 'Factorial', 'Print n! for the given n.', 'One integer n (0 ≤ n ≤ 20).', 'Print n!.',
    [{ kind: 'sample', input: '5\n' }, { kind: 'hidden', input: '0\n' }, { kind: 'hidden', input: '12\n' }, { kind: 'edge', input: '20\n' }],
    { python: 'import math\nprint(math.factorial(int(input())))\n' }),
  simple('prime-check', 'Prime Check', 'Decide whether n is a prime number.', 'One integer n (1 ≤ n ≤ 10^9).', 'Print PRIME or NOT PRIME.',
    [{ kind: 'sample', input: '13\n' }, { kind: 'hidden', input: '1\n' }, { kind: 'hidden', input: '999999937\n' }, { kind: 'edge', input: '1000000000\n' }],
    { python: 'n = int(input())\np = n >= 2\ni = 2\nwhile i * i <= n:\n    if n % i == 0:\n        p = False\n        break\n    i += 1\nprint("PRIME" if p else "NOT PRIME")\n' }),
];

// ---------------------------------------------------------------------------
// Round 5 — Relay
// ---------------------------------------------------------------------------

export const RELAY_PROBLEM = {
  slug: 'spiral-matrix',
  title: 'Spiral Walk',
  version: {
    statement:
      'Read an r × c matrix and print its elements in clockwise spiral order, starting from the top-left corner.\n\nPlan the parts together during brainstorming: input parsing, boundary bookkeeping, the four walking directions, and output. Each member writes during their slot.',
    inputSpec: 'The first line contains r and c. Each of the next r lines contains c integers.',
    outputSpec: 'Print the r·c values in spiral order separated by single spaces.',
    constraints: '1 ≤ r, c ≤ 100',
    bugNotes: null,
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    compareMode: 'tokens' as const,
    floatTolerance: 1e-6,
    maxScore: 100,
    scoring: 'weighted' as const,
    starterCode: {
      python: '# Relay Coding — Spiral Walk\n# Read r, c and the matrix, then print the spiral order.\n\n',
      cpp: '// Relay Coding — Spiral Walk\n#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    \n    return 0;\n}\n',
      c: '/* Relay Coding — Spiral Walk */\n#include <stdio.h>\n\nint main() {\n    \n    return 0;\n}\n',
      java: '// Relay Coding — Spiral Walk\nimport java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        \n    }\n}\n',
    },
    referenceSolution: {
      python: `import sys
d = sys.stdin.read().split()
r, c = int(d[0]), int(d[1])
v = list(map(int, d[2:2 + r * c]))
m = [v[i * c:(i + 1) * c] for i in range(r)]
out = []
top, bottom, left, right = 0, r - 1, 0, c - 1
while top <= bottom and left <= right:
    for j in range(left, right + 1):
        out.append(m[top][j])
    top += 1
    for i in range(top, bottom + 1):
        out.append(m[i][right])
    right -= 1
    if top <= bottom:
        for j in range(right, left - 1, -1):
            out.append(m[bottom][j])
        bottom -= 1
    if left <= right:
        for i in range(bottom, top - 1, -1):
            out.append(m[i][left])
        left += 1
print(" ".join(map(str, out)))
`,
    },
    tests: withOutputs('spiral-matrix', [
      { kind: 'sample', input: '3 3\n1 2 3\n4 5 6\n7 8 9\n' },
      { kind: 'sample', input: '2 4\n1 2 3 4\n5 6 7 8\n' },
      { kind: 'hidden', input: '1 5\n9 8 7 6 5\n', weight: 1 },
      { kind: 'hidden', input: '5 1\n1\n2\n3\n4\n5\n', weight: 1 },
      { kind: 'hidden', input: `4 6\n${randArray(3, 24, -99, 99).reduce((s, x, i) => s + x + ((i + 1) % 6 === 0 ? '\n' : ' '), '')}`, weight: 2 },
      { kind: 'edge', input: '1 1\n42\n', weight: 1 },
    ]),
  } satisfies ProblemVersionInput,
};

// ---------------------------------------------------------------------------
// Tie-breaker — Algorithm Sprint
// ---------------------------------------------------------------------------

export const SPRINT_PROBLEM = {
  slug: 'longest-unique',
  title: 'Longest Distinct Run',
  version: {
    statement: 'Given a string, find the length of the longest substring that contains no repeated character.',
    inputSpec: 'One line containing the string (printable ASCII, no spaces, length 0–10^5).',
    outputSpec: 'Print the length.',
    constraints: 'Aim for O(n).',
    bugNotes: null,
    timeLimitMs: 1000,
    memoryLimitKb: 262144,
    compareMode: 'trim_lines' as const,
    floatTolerance: 1e-6,
    maxScore: 100,
    scoring: 'weighted' as const,
    starterCode: {},
    referenceSolution: {
      python: `import sys
s = sys.stdin.readline().rstrip("\\n").rstrip("\\r")
last = {}
best = start = 0
for i, ch in enumerate(s):
    if ch in last and last[ch] >= start:
        start = last[ch] + 1
    last[ch] = i
    best = max(best, i - start + 1)
print(best)
`,
    },
    tests: withOutputs('longest-unique', [
      { kind: 'sample', input: 'abcabcbb\n' },
      { kind: 'sample', input: 'pwwkew\n' },
      { kind: 'hidden', input: 'bbbbb\n', weight: 1 },
      { kind: 'hidden', input: `${'abcdefghijklmnopqrstuvwxyz'.repeat(3000)}\n`, weight: 2 },
      { kind: 'edge', input: '\n', weight: 1 },
    ]),
  } satisfies ProblemVersionInput,
};

// ---------------------------------------------------------------------------
// Round 4 — Reverse Logic listings (pen and paper)
// ---------------------------------------------------------------------------

export const REVERSE_LOGIC_LISTINGS = [
  {
    key: 'listing-a',
    title: 'Listing A',
    language: 'c',
    code: `int mystery(int a[], int n) {
    int i = 0, j = n - 1, moves = 0;
    while (i < j) {
        while (i < j && a[i] % 2 == 0) i++;
        while (i < j && a[j] % 2 != 0) j--;
        if (i < j) {
            int t = a[i]; a[i] = a[j]; a[j] = t;
            moves++; i++; j--;
        }
    }
    return moves;
}`,
  },
  {
    key: 'listing-b',
    title: 'Listing B',
    language: 'python',
    code: `def mystery(s):
    out = []
    count = 1
    for i in range(1, len(s) + 1):
        if i < len(s) and s[i] == s[i - 1]:
            count += 1
        else:
            out.append(s[i - 1] + (str(count) if count > 1 else ""))
            count = 1
    return "".join(out) if s else ""`,
  },
];
