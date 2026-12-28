import { Fragment, type ReactNode } from 'react';

// A small syntax colouring for code blocks in chat: strings, comments, numbers, variables, options, commands (shell) and keywords (everything else).
const SHELL = new Set(['bash', 'sh', 'shell', 'zsh', 'console', 'terminal', 'fish']);
const KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'for',
  'while',
  'do',
  'done',
  'in',
  'case',
  'esac',
  'function',
  'return',
  'const',
  'let',
  'var',
  'class',
  'extends',
  'new',
  'import',
  'from',
  'export',
  'default',
  'async',
  'await',
  'try',
  'catch',
  'finally',
  'throw',
  'public',
  'private',
  'protected',
  'static',
  'use',
  'namespace',
  'interface',
  'type',
  'enum',
  'switch',
  'break',
  'continue',
  'true',
  'false',
  'null',
  'undefined',
  'def',
  'self',
  'echo',
  'select',
  'insert',
  'update',
  'delete',
  'where',
  'join',
  'group',
  'order',
  'by',
  'limit',
  'as',
  'and',
  'or',
  'not',
  'foreach',
  'fn',
  'pub',
  'mod',
  'struct',
  'impl',
  'match',
]);

const colors = {
  comment: 'text-[#667085] italic dark:text-[#7f8aa3]',
  string: 'text-[#067647] dark:text-[#9ece6a]',
  variable: 'text-[#c11574] dark:text-[#f7768e]',
  number: 'text-[#b54708] dark:text-[#ff9e64]',
  option: 'text-[#b54708] dark:text-[#e0af68]',
  command: 'text-[#1d4ed8] dark:text-[#7aa2f7]',
  keyword: 'text-[#7a3ac4] dark:text-[#bb9af7]',
  call: 'text-[#1d4ed8] dark:text-[#7aa2f7]',
} as const;

const SHELL_TOKEN =
  /(\s#.*$|^#.*$)|("(?:[^"\\]|\\.)*"|'[^']*')|(\$\{[^}]*\}|\$\(|\$[A-Za-z_][A-Za-z0-9_]*)|((?:^|[\s(])--?[A-Za-z][\w-]*)|(\|\|?|&&|;|\()|([A-Za-z_./~][\w./~-]*)|(\b\d+\b)/gm;
const CODE_TOKEN =
  /(\/\/.*$|#(?=\s).*$|\/\*[\s\S]*?\*\/|--\s.*$)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\$[A-Za-z_]\w*)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][\w]*)(\s*\()?/gm;

function shellLine(line: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let expectCommand = true,
    cursor = 0,
    count = 0;
  const push = (text: string, className?: string) => {
    if (text)
      out.push(
        className ? (
          <span key={`${key}-${count++}`} className={className}>
            {text}
          </span>
        ) : (
          <Fragment key={`${key}-${count++}`}>{text}</Fragment>
        ),
      );
  };
  for (const match of line.matchAll(SHELL_TOKEN)) {
    const index = match.index ?? 0;
    push(line.slice(cursor, index));
    cursor = index + match[0].length;
    const [text, comment, string, variable, option, operator, word, number] = match;
    if (comment) push(text, colors.comment);
    else if (string) {
      push(text, colors.string);
      expectCommand = false;
    } else if (variable) {
      push(text, colors.variable);
      expectCommand = text === '$(';
    } else if (option) {
      const lead = text.length - text.trimStart().length;
      push(text.slice(0, lead));
      push(text.slice(lead), colors.option);
      expectCommand = false;
    } else if (operator) {
      push(text);
      expectCommand = true;
    } else if (word) {
      push(
        text,
        expectCommand && !text.startsWith('.') ? colors.command : text.startsWith('.') ? colors.variable : undefined,
      );
      expectCommand = false;
    } else if (number) push(text, colors.number);
  }
  push(line.slice(cursor));
  return out;
}

function generic(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  let cursor = 0,
    count = 0;
  const push = (text: string, className?: string) => {
    if (text)
      out.push(
        className ? (
          <span key={count++} className={className}>
            {text}
          </span>
        ) : (
          <Fragment key={count++}>{text}</Fragment>
        ),
      );
  };
  for (const match of code.matchAll(CODE_TOKEN)) {
    const index = match.index ?? 0;
    push(code.slice(cursor, index));
    cursor = index + match[0].length;
    const [text, comment, string, variable, number, word, call] = match;
    if (comment) push(text, colors.comment);
    else if (string) push(text, colors.string);
    else if (variable) push(text, colors.variable);
    else if (number) push(text, colors.number);
    else if (word) {
      push(word, KEYWORDS.has(word.toLowerCase()) ? colors.keyword : call ? colors.call : undefined);
      push(call ?? '');
    } else push(text);
  }
  push(code.slice(cursor));
  return out;
}

/** Colours `code`; `language` is what the fence names (bash, js, php…), blank when unknown. */
export function highlightCode(code: string, language: string): ReactNode {
  const name = language.toLowerCase();
  const shellLike =
    SHELL.has(name) || (!name && /^(?:\$ |cd |git |sudo |curl |npm |pnpm |php |docker |ls |cat |echo )/m.test(code));
  if (!shellLike) return generic(code);
  return code.split('\n').map((line, index, lines) => (
    <Fragment key={index}>
      {shellLine(line, `s${index}`)}
      {index < lines.length - 1 ? '\n' : ''}
    </Fragment>
  ));
}
