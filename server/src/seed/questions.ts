import type { QuestionInput } from '../services/content.js';

/** Demonstration question banks. Replace before the event via Admin → Rounds → Questions → Import. */
type Q = Omit<QuestionInput, 'marks' | 'negativeMarks' | 'active' | 'category' | 'timeLimitSec'> & { category?: string; marks?: number; negativeMarks?: number };

const q = (x: Q): QuestionInput => {
  const multi = x.type === 'multiple';
  return { ...x, category: x.category ?? 'General', active: true, marks: x.marks ?? (multi ? 6 : 4), negativeMarks: x.negativeMarks ?? (multi ? 2 : 1), timeLimitSec: 20 };
};

/** The three Round 1 questions from the original `main` app, with their own time limits. */
const FROM_MAIN: QuestionInput[] = [
  { ...q({ type: 'single', category: 'C', prompt: 'What will be the output of the following C code snippet?', code: 'int a = 5;\nprintf("%d %d %d", a++, ++a, a);', codeLanguage: 'c', options: ['5 7 7', 'Undefined Behavior', '5 6 7', '7 7 7'], correct: [1], explanation: 'Modifying a variable multiple times between sequence points causes undefined behavior in standard C.' }), timeLimitSec: 20 },
  { ...q({ type: 'multiple', category: 'Data structures', prompt: 'Which of the following data structures can be used to implement a Priority Queue? (Select ALL that apply)', options: ['Binary Heap', 'Unsorted Array / Linked List', 'Self-Balancing Binary Search Tree (AVL / Red-Black)', 'Standard FIFO Queue without priority comparison'], correct: [0, 1, 2], explanation: 'Binary heaps (O(log n)), balanced BSTs (O(log n)) and plain arrays (O(n) search) can all implement priority queues. A plain FIFO queue cannot maintain priority.' }), timeLimitSec: 25 },
  { ...q({ type: 'single', category: 'Networks', prompt: 'Which transport-layer protocol is connection-oriented and guarantees ordered, error-checked packet delivery?', options: ['User Datagram Protocol (UDP)', 'Transmission Control Protocol (TCP)', 'Internet Control Message Protocol (ICMP)', 'Address Resolution Protocol (ARP)'], correct: [1], explanation: 'TCP uses a 3-way handshake, sequence numbers and retransmission to guarantee in-order delivery.' }), timeLimitSec: 15 },
];

/**
 * Round 1 (rapid fire) demo bank: 10 points per question before speed weighting, no negative
 * marking, 20 s for single-answer and 30 s for multi-answer questions.
 */
export const RAPID_FIRE: QuestionInput[] = [...FROM_MAIN, ...[
  q({ type: 'single', category: 'Algorithms', prompt: 'What is the worst-case time complexity of binary search on a sorted array of n elements?', options: ['O(n)', 'O(log n)', 'O(n log n)', 'O(1)'], correct: [1] }),
  q({ type: 'multiple', category: 'Algorithms', prompt: 'Which of these sorting algorithms are stable in their standard form?', options: ['Merge sort', 'Insertion sort', 'Quick sort', 'Heap sort', 'Bubble sort'], correct: [0, 1, 4] }),
  q({ type: 'single', category: 'C', prompt: 'What does this print?', code: 'int a = 7, b = 2;\nprintf("%d %d", a / b, a % b);', codeLanguage: 'c', options: ['3.5 1', '3 1', '3 0', '4 1'], correct: [1] }),
  q({ type: 'single', category: 'Python', prompt: 'What does this print?', code: 'print(type(3 / 2))', codeLanguage: 'python', options: ["<class 'int'>", "<class 'float'>", "<class 'double'>", "<class 'decimal'>"], correct: [1] }),
  q({ type: 'multiple', category: 'Data structures', prompt: 'Which offer O(1) average-time lookup by key?', options: ['Hash table', 'Balanced binary search tree', 'Python dict', 'Sorted array with binary search', 'Java HashMap'], correct: [0, 2, 4] }),
  q({ type: 'single', category: 'Data structures', prompt: 'Which traversal of a binary search tree visits keys in ascending order?', options: ['Preorder', 'Inorder', 'Postorder', 'Level order'], correct: [1] }),
  q({ type: 'single', category: 'Java', prompt: 'What does this print?', code: 'String s = "ab";\ns.concat("c");\nSystem.out.println(s);', codeLanguage: 'java', options: ['abc', 'ab', 'c', 'Compilation error'], correct: [1] }),
  q({ type: 'multiple', category: 'Operating systems', prompt: 'Which are necessary conditions for deadlock (Coffman conditions)?', options: ['Mutual exclusion', 'Hold and wait', 'No preemption', 'Circular wait', 'Aging'], correct: [0, 1, 2, 3] }),
  q({ type: 'single', category: 'DBMS', prompt: 'Which SQL clause filters groups after GROUP BY?', options: ['WHERE', 'HAVING', 'ORDER BY', 'FILTER BY'], correct: [1] }),
  q({ type: 'single', category: 'Graphs', prompt: 'How many edges does a tree with n vertices have?', options: ['n', 'n + 1', 'n − 1', 'n / 2'], correct: [2] }),
  q({ type: 'single', category: 'Python', prompt: 'What does this print?', code: 'print([i * i for i in range(4)][-1])', codeLanguage: 'python', options: ['16', '9', '4', 'IndexError'], correct: [1] }),
  q({ type: 'multiple', category: 'Networks', prompt: 'Which of these are layers of the OSI model?', options: ['Session', 'Transport', 'Kernel', 'Presentation', 'Socket'], correct: [0, 1, 3] }),
  q({ type: 'single', category: 'Algorithms', prompt: 'What is the worst-case time complexity of quicksort?', options: ['O(n log n)', 'O(n)', 'O(n²)', 'O(log n)'], correct: [2] }),
  q({ type: 'single', category: 'C', prompt: 'What is sizeof(char) in C?', options: ['1', '2', '4', 'Implementation defined'], correct: [0] }),
  q({ type: 'single', category: 'Networks', prompt: 'What is the default port for HTTPS?', options: ['80', '8080', '443', '22'], correct: [2] }),
  q({ type: 'multiple', category: 'Data structures', prompt: 'Which are linear data structures?', options: ['Stack', 'Queue', 'Graph', 'Linked list', 'Tree'], correct: [0, 1, 3] }),
  q({ type: 'single', category: 'C++', prompt: 'What does this print?', code: 'int x = 10;\nint &r = x;\nr = 20;\ncout << x;', codeLanguage: 'cpp', options: ['10', '20', 'Address of x', 'Compilation error'], correct: [1] }),
  q({ type: 'single', category: 'Python', prompt: 'What does this print?', code: 'print("ANVAY"[1:4])', codeLanguage: 'python', options: ['NVA', 'NVAY', 'ANV', 'VAY'], correct: [0] }),
  q({ type: 'single', category: 'Graphs', prompt: 'Which algorithm finds single-source shortest paths in a graph with non-negative edge weights?', options: ['Kruskal', 'Dijkstra', 'Prim', 'Topological sort'], correct: [1] }),
  q({ type: 'multiple', category: 'Java', prompt: 'Which are valid ways to run code on a new thread in Java?', options: ['Extend Thread and call start()', 'Implement Runnable and pass it to a Thread', 'Implement Serializable', 'Submit a Callable to an ExecutorService', 'Override finalize()'], correct: [0, 1, 3] }),
  q({ type: 'single', category: 'Number systems', prompt: 'What is decimal 45 in binary?', options: ['101101', '110101', '101011', '100101'], correct: [0] }),
  q({ type: 'single', category: 'Data structures', prompt: 'What is the postfix form of A + B * C?', options: ['A B + C *', 'A B C * +', '+ A * B C', 'A B C + *'], correct: [1] }),
  q({ type: 'single', category: 'DBMS', prompt: 'Which normal form removes transitive dependencies on the primary key?', options: ['1NF', '2NF', '3NF', 'BCNF only'], correct: [2] }),
  q({ type: 'multiple', category: 'Python', prompt: 'Which Python types are immutable?', options: ['tuple', 'list', 'str', 'frozenset', 'dict'], correct: [0, 2, 3] }),
  q({ type: 'single', category: 'C', prompt: 'What does this print?', code: 'for (int i = 0; i < 5; i += 2)\n    printf("%d", i);', codeLanguage: 'c', options: ['01234', '024', '0246', '135'], correct: [1] }),
  q({ type: 'single', category: 'Graphs', prompt: 'Which data structure does breadth-first search use?', options: ['Stack', 'Queue', 'Priority queue', 'Hash set only'], correct: [1] }),
  q({ type: 'single', category: 'Number systems', prompt: 'What is the 8-bit two’s complement representation of −1?', options: ['10000001', '11111110', '11111111', '00000001'], correct: [2] }),
  q({ type: 'multiple', category: 'Algorithms', prompt: 'Which sorting algorithms have O(n log n) worst-case time?', options: ['Merge sort', 'Heap sort', 'Quick sort', 'Insertion sort', 'Selection sort'], correct: [0, 1] }),
  q({ type: 'single', category: 'Tools', prompt: 'Which command creates a new Git branch and switches to it?', options: ['git branch -m feature', 'git checkout -b feature', 'git merge feature', 'git stash feature'], correct: [1] }),
  q({ type: 'single', category: 'Java', prompt: 'What does this print?', code: 'System.out.println(10 + 20 + "AB" + 10 + 20);', codeLanguage: 'java', options: ['30AB30', '1020AB1020', '30AB1020', 'Compilation error'], correct: [2] }),
].map((x) => ({ ...x, timeLimitSec: x.type === 'multiple' ? 30 : 20 }))].map((x) => ({ ...x, marks: 10, negativeMarks: 0 }));

export const QUALIFIER: QuestionInput[] = [
  q({ type: 'single', prompt: 'Which keyword defines a function in Python?', options: ['func', 'def', 'function', 'lambda only'], correct: [1] }),
  q({ type: 'single', prompt: 'Which of these is not a primitive type in Java?', options: ['int', 'boolean', 'String', 'char'], correct: [2] }),
  q({ type: 'single', prompt: 'What does CPU stand for?', options: ['Central Processing Unit', 'Core Program Utility', 'Central Peripheral Unit', 'Control Processing Utility'], correct: [0] }),
  q({ type: 'single', prompt: 'What is the index of the first element of a C array?', options: ['1', '0', '−1', 'Depends on the compiler'], correct: [1] }),
  q({ type: 'single', prompt: 'Which data structure follows Last In, First Out?', options: ['Queue', 'Stack', 'Array', 'Heap'], correct: [1] }),
  q({ type: 'single', prompt: 'Which character starts a single-line comment in Python?', options: ['//', '#', '--', '/*'], correct: [1] }),
  q({ type: 'single', prompt: 'What is 2¹⁰?', options: ['512', '1000', '1024', '2048'], correct: [2] }),
  q({ type: 'single', prompt: 'Which language is usually compiled ahead of time to machine code?', options: ['Python', 'C', 'JavaScript', 'Bash'], correct: [1] }),
  q({ type: 'single', prompt: 'Which HTML element creates a hyperlink?', options: ['<link>', '<a>', '<href>', '<url>'], correct: [1] }),
  q({ type: 'single', prompt: 'Which logic gate outputs 1 only when both inputs are 1?', options: ['OR', 'XOR', 'AND', 'NAND'], correct: [2] }),
  q({ type: 'single', prompt: 'RAM is which kind of memory?', options: ['Volatile', 'Non-volatile', 'Read-only', 'Sequential access'], correct: [0] }),
  q({ type: 'single', prompt: 'Which SQL command removes all rows but keeps the table structure?', options: ['DROP', 'TRUNCATE', 'ALTER', 'REVOKE'], correct: [1] }),
  q({ type: 'single', prompt: 'What is decimal 255 in hexadecimal?', options: ['FE', 'FF', '100', 'F0'], correct: [1] }),
  q({ type: 'single', prompt: 'What is the time complexity of reading an array element by index?', options: ['O(1)', 'O(log n)', 'O(n)', 'O(n²)'], correct: [0] }),
  q({ type: 'single', prompt: 'Which protocol translates domain names into IP addresses?', options: ['FTP', 'DNS', 'SMTP', 'DHCP'], correct: [1] }),
  q({ type: 'single', prompt: 'In C, which operator gives the address of a variable?', options: ['*', '&', '->', '#'], correct: [1] }),
  q({ type: 'single', prompt: 'What does this print?', code: 'print(7 // 2)', codeLanguage: 'python', options: ['3.5', '3', '4', '1'], correct: [1] }),
  q({ type: 'single', prompt: 'Which of these is an operating system?', options: ['Oracle', 'Linux', 'Apache', 'MySQL'], correct: [1] }),
  q({ type: 'single', prompt: 'Which data structure follows First In, First Out?', options: ['Stack', 'Queue', 'Tree', 'Graph'], correct: [1] }),
  q({ type: 'single', prompt: 'How many bits are in a byte?', options: ['4', '8', '16', '32'], correct: [1] }),
  q({ type: 'multiple', prompt: 'Which of these are programming paradigms?', options: ['Object-oriented', 'Functional', 'Hypertext', 'Procedural'], correct: [0, 1, 3] }),
  q({ type: 'multiple', prompt: 'Which of these are built-in Python types?', options: ['list', 'tuple', 'char', 'dict'], correct: [0, 1, 3] }),
  q({ type: 'single', prompt: 'Which language is used to style web pages?', options: ['HTML', 'CSS', 'SQL', 'XML'], correct: [1] }),
  q({ type: 'single', prompt: 'What is the name of the entry-point method of a Java application?', options: ['start', 'run', 'main', 'init'], correct: [2] }),
  q({ type: 'single', prompt: 'Which sort repeatedly swaps adjacent out-of-order elements?', options: ['Bubble sort', 'Merge sort', 'Heap sort', 'Counting sort'], correct: [0] }),
  q({ type: 'single', prompt: 'What is the base of the octal number system?', options: ['2', '8', '10', '16'], correct: [1] }),
  q({ type: 'single', prompt: 'A primary key column must be…', options: ['Unique and not null', 'Unique but may be null', 'Numeric only', 'Indexed but may repeat'], correct: [0] }),
  q({ type: 'single', prompt: 'Which company originally developed Java?', options: ['Microsoft', 'Sun Microsystems', 'IBM', 'Apple'], correct: [1] }),
  q({ type: 'single', prompt: 'Which is a valid IPv4 address?', options: ['192.168.1.1', '256.1.1.1', '192.168.1', '1.2.3.4.5'], correct: [0] }),
  q({ type: 'multiple', prompt: 'Which are input devices?', options: ['Keyboard', 'Monitor', 'Mouse', 'Scanner', 'Printer'], correct: [0, 2, 3] }),
];
