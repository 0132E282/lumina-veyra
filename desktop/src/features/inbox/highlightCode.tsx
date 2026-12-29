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

type PushToken = (text: string, className?: string) => void;

function shellWordColor(text: string, expectCommand: boolean) {
  if (text.startsWith('.')) return colors.variable;
  return expectCommand ? colors.command : '';
}

const shellTokens: Record<number, (text: string, expectCommand: boolean, push: PushToken) => boolean> = {
  1: (text, expectCommand, push) => {
    push(text, colors.comment);
    return expectCommand;
  },
  2: (text, _, push) => {
    push(text, colors.string);
    return false;
  },
  3: (text, _, push) => {
    push(text, colors.variable);
    return text === '$(';
  },
  4: (text, _, push) => {
    const lead = text.length - text.trimStart().length;
    push(text.slice(0, lead));
    push(text.slice(lead), colors.option);
    return false;
  },
  5: (text, _, push) => {
    push(text);
    return true;
  },
  6: (text, expectCommand, push) => {
    push(text, shellWordColor(text, expectCommand));
    return false;
  },
  7: (text, expectCommand, push) => {
    push(text, colors.number);
    return expectCommand;
  },
};

const genericTokenColors = [colors.comment, colors.string, colors.variable, colors.number];
function pushGenericToken(match: RegExpMatchArray, push: PushToken) {
  const [, , , , , word, call] = match;
  if (word) {
    const wordColor = call ? colors.call : '';
    push(word, KEYWORDS.has(word.toLowerCase()) ? colors.keyword : wordColor);
    push(call ?? '');
    return;
  }
  const kind = match.findIndex((value, index) => index > 0 && Boolean(value));
  push(match[0], genericTokenColors[kind - 1] ?? '');
}

function shellLine(line: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let expectCommand = true,
    cursor = 0,
    count = 0;
  const push = (text: string, className = '') => {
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
    const kind = match.findIndex((value, group) => group > 0 && Boolean(value));
    const renderToken = shellTokens[kind];
    if (renderToken) expectCommand = renderToken(match[0], expectCommand, push);
  }
  push(line.slice(cursor));
  return out;
}

function generic(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  let cursor = 0,
    count = 0;
  const push = (text: string, className = '') => {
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
    pushGenericToken(match, push);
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
