import { Fragment, memo, useMemo, type ReactNode } from "react";

/**
 * 对照 Kettu 六色语法高亮体系（kettu-code-theme.ts + tokens.css）实现的零依赖词法高亮器：
 * - comment / keyword / string / number / function / type 六类语义 Token
 * - 支持 diff（+/- / @@）行级着色
 * - 支持 TS/JS/JSX/TSX、Python、Rust、Go、Swift、Java/Kotlin、C/C++/ObjC、Shell/Bash/Zsh、
 *   JSON、YAML/TOML、CSS/SCSS、HTML/XML/SVG、SQL、Markdown
 */

export type SyntaxTokenKind =
  | "plain"
  | "comment"
  | "keyword"
  | "string"
  | "number"
  | "function"
  | "type"
  | "diff-add"
  | "diff-del"
  | "diff-hunk";

interface Token {
  kind: SyntaxTokenKind;
  text: string;
}

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

export function hasCjkText(text: string): boolean {
  return CJK_RE.test(text);
}

export type GitHubAlertType = "note" | "tip" | "important" | "warning" | "caution";

const ALERT_META: Record<GitHubAlertType, { label: string; icon: string }> = {
  note: { label: "Note", icon: "ℹ" },
  tip: { label: "Tip", icon: "✦" },
  important: { label: "Important", icon: "◈" },
  warning: { label: "Warning", icon: "▲" },
  caution: { label: "Caution", icon: "✕" },
};

export function getGitHubAlertMeta(type: GitHubAlertType) {
  return ALERT_META[type];
}

export function matchGitHubAlertMarker(text: string): {
  type: GitHubAlertType;
  rest: string;
} | null {
  const m = text.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*\n?|\s+)?([\s\S]*)$/i);
  if (!m) return null;
  return {
    type: m[1].toLowerCase() as GitHubAlertType,
    rest: m[2] ?? "",
  };
}

const LANG_ALIASES: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescript",
  py: "python",
  rs: "rust",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  shellscript: "shell",
  yml: "yaml",
  jsonc: "json",
  json5: "json",
  md: "markdown",
  mdx: "markdown",
  htm: "html",
  xml: "html",
  svg: "html",
  scss: "css",
  less: "css",
  kt: "kotlin",
  kts: "kotlin",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  h: "c",
  objc: "c",
  "objective-c": "c",
  patch: "diff",
  golang: "go",
};

const LANG_DISPLAY: Record<string, string> = {
  javascript: "JavaScript",
  typescript: "TypeScript",
  python: "Python",
  rust: "Rust",
  go: "Go",
  swift: "Swift",
  java: "Java",
  kotlin: "Kotlin",
  c: "C",
  cpp: "C++",
  shell: "Shell",
  json: "JSON",
  yaml: "YAML",
  toml: "TOML",
  css: "CSS",
  html: "HTML",
  sql: "SQL",
  markdown: "Markdown",
  diff: "Diff",
};

export function normalizeLanguage(raw?: string): string {
  if (!raw) return "";
  const lower = raw.trim().toLowerCase();
  return LANG_ALIASES[lower] ?? lower;
}

export function displayLanguageLabel(raw?: string): string | undefined {
  if (!raw) return undefined;
  const norm = normalizeLanguage(raw);
  return LANG_DISPLAY[norm] ?? raw.trim();
}

const KEYWORDS_BY_LANG: Record<string, Set<string>> = {
  typescript: new Set([
    "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
    "debugger", "declare", "default", "delete", "do", "else", "enum", "export",
    "extends", "finally", "for", "from", "function", "get", "if", "implements",
    "import", "in", "infer", "instanceof", "interface", "is", "keyof", "let",
    "module", "namespace", "new", "of", "override", "package", "private",
    "protected", "public", "readonly", "return", "satisfies", "set", "static",
    "super", "switch", "this", "throw", "try", "type", "typeof", "var", "void",
    "while", "with", "yield", "abstract", "asserts",
  ]),
  javascript: new Set([
    "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
    "debugger", "default", "delete", "do", "else", "export", "extends", "finally",
    "for", "from", "function", "get", "if", "import", "in", "instanceof", "let",
    "new", "of", "return", "set", "static", "super", "switch", "this", "throw",
    "try", "typeof", "var", "void", "while", "with", "yield",
  ]),
  python: new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
    "del", "elif", "else", "except", "finally", "for", "from", "global", "if",
    "import", "in", "is", "lambda", "match", "nonlocal", "not", "or", "pass",
    "raise", "return", "try", "while", "with", "yield", "case", "self", "cls",
  ]),
  rust: new Set([
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else",
    "enum", "extern", "fn", "for", "if", "impl", "in", "let", "loop", "match",
    "mod", "move", "mut", "pub", "ref", "return", "self", "Self", "static",
    "struct", "super", "trait", "type", "unsafe", "use", "where", "while",
  ]),
  go: new Set([
    "break", "case", "chan", "const", "continue", "default", "defer", "else",
    "fallthrough", "for", "func", "go", "goto", "if", "import", "interface",
    "map", "package", "range", "return", "select", "struct", "switch", "type", "var",
  ]),
  swift: new Set([
    "actor", "as", "associatedtype", "async", "await", "break", "case", "catch",
    "class", "continue", "default", "defer", "deinit", "do", "else", "enum",
    "extension", "fallthrough", "fileprivate", "for", "func", "guard", "if",
    "import", "in", "init", "inout", "internal", "is", "let", "mutating", "open",
    "operator", "override", "private", "protocol", "public", "repeat", "rethrows",
    "return", "self", "Self", "some", "static", "struct", "subscript", "super",
    "switch", "throw", "throws", "try", "typealias", "var", "where", "while",
  ]),
  kotlin: new Set([
    "abstract", "actual", "annotation", "as", "break", "by", "catch", "class",
    "companion", "const", "constructor", "continue", "data", "do", "else", "enum",
    "expect", "finally", "for", "fun", "if", "import", "in", "init", "inline",
    "interface", "internal", "is", "lateinit", "object", "open", "operator", "out",
    "override", "package", "private", "protected", "public", "return", "sealed",
    "super", "suspend", "this", "throw", "try", "typealias", "val", "var", "when", "while",
  ]),
  java: new Set([
    "abstract", "assert", "break", "case", "catch", "class", "const", "continue",
    "default", "do", "else", "enum", "extends", "final", "finally", "for", "if",
    "implements", "import", "instanceof", "interface", "native", "new", "package",
    "private", "protected", "public", "record", "return", "sealed", "static",
    "super", "switch", "synchronized", "this", "throw", "throws", "try", "var", "void", "while",
  ]),
  c: new Set([
    "auto", "break", "case", "const", "continue", "default", "do", "else", "enum",
    "extern", "for", "goto", "if", "inline", "register", "restrict", "return",
    "sizeof", "static", "struct", "switch", "typedef", "union", "volatile", "while",
  ]),
  cpp: new Set([
    "alignas", "alignof", "auto", "break", "case", "catch", "class", "concept",
    "const", "consteval", "constexpr", "continue", "co_await", "co_return",
    "co_yield", "decltype", "default", "delete", "do", "else", "enum", "explicit",
    "export", "extern", "final", "for", "friend", "goto", "if", "inline", "mutable",
    "namespace", "new", "noexcept", "nullptr", "operator", "override", "private",
    "protected", "public", "requires", "return", "sizeof", "static", "struct",
    "switch", "template", "this", "throw", "try", "typedef", "typename", "union",
    "using", "virtual", "volatile", "while",
  ]),
  shell: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
    "until", "case", "esac", "function", "return", "local", "export", "readonly",
    "unset", "shift", "exit", "break", "continue", "source", "set", "trap",
    "sudo", "cd", "echo", "printf", "grep", "awk", "sed", "cat", "ls", "rm",
    "cp", "mv", "mkdir", "chmod", "chown", "curl", "git", "npm", "pnpm", "yarn",
    "cargo", "node", "python3", "python", "swift", "xcodebuild", "docker",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
    "DELETE", "CREATE", "TABLE", "INDEX", "VIEW", "DROP", "ALTER", "ADD",
    "JOIN", "INNER", "LEFT", "RIGHT", "FULL", "OUTER", "ON", "AS", "AND", "OR",
    "NOT", "NULL", "IS", "IN", "EXISTS", "BETWEEN", "LIKE", "ORDER", "BY",
    "GROUP", "HAVING", "LIMIT", "OFFSET", "UNION", "ALL", "DISTINCT", "CASE",
    "WHEN", "THEN", "ELSE", "END", "PRIMARY", "KEY", "FOREIGN", "REFERENCES",
    "DEFAULT", "UNIQUE", "CHECK", "CONSTRAINT", "BEGIN", "COMMIT", "ROLLBACK",
  ]),
};

const CONSTANTS_LITERALS = new Set([
  "true", "false", "null", "undefined", "NaN", "Infinity",
  "True", "False", "None", "nil", "YES", "NO", "NULL",
]);

const PRIMITIVE_TYPES = new Set([
  "string", "number", "boolean", "symbol", "bigint", "unknown", "never", "any",
  "object", "void", "int", "float", "double", "char", "bool", "byte", "short",
  "long", "size_t", "usize", "isize", "u8", "u16", "u32", "u64", "u128",
  "i8", "i16", "i32", "i64", "i128", "f32", "f64", "str", "String", "Vec",
  "Option", "Result", "Box", "Rc", "Arc", "HashMap", "HashSet", "Promise",
  "Record", "Partial", "Required", "Readonly", "Array", "Map", "Set", "Error",
  "Date", "RegExp", "ReactNode", "FC", "Int", "Float", "Double", "Bool", "Any",
]);

function pushToken(tokens: Token[], kind: SyntaxTokenKind, text: string) {
  if (!text) return;
  const prev = tokens[tokens.length - 1];
  if (prev && prev.kind === kind) {
    prev.text += text;
  } else {
    tokens.push({ kind, text });
  }
}

function tokenizeDiff(code: string): Token[] {
  const tokens: Token[] = [];
  const lines = code.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const suffix = i < lines.length - 1 ? "\n" : "";
    if (line.startsWith("@@") || line.startsWith("diff --git") || line.startsWith("index ")) {
      pushToken(tokens, "diff-hunk", line + suffix);
    } else if (line.startsWith("+") && !line.startsWith("+++")) {
      pushToken(tokens, "diff-add", line + suffix);
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      pushToken(tokens, "diff-del", line + suffix);
    } else if (line.startsWith("+++") || line.startsWith("---")) {
      pushToken(tokens, "comment", line + suffix);
    } else {
      pushToken(tokens, "plain", line + suffix);
    }
  }
  return tokens;
}

function tokenizeJson(code: string): Token[] {
  const tokens: Token[] = [];
  const re =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let last = 0;
  for (const m of code.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) pushToken(tokens, "plain", code.slice(last, idx));
    if (m[1]) {
      pushToken(tokens, "comment", m[1]);
    } else if (m[2]) {
      if (m[3]) {
        pushToken(tokens, "function", m[2]);
        pushToken(tokens, "plain", m[3]);
      } else {
        pushToken(tokens, "string", m[2]);
      }
    } else if (m[4]) {
      pushToken(tokens, "number", m[4]);
    } else if (m[5]) {
      pushToken(tokens, "number", m[5]);
    }
    last = idx + m[0].length;
  }
  if (last < code.length) pushToken(tokens, "plain", code.slice(last));
  return tokens;
}

function tokenizeYamlOrToml(code: string): Token[] {
  const tokens: Token[] = [];
  const lines = code.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nl = i < lines.length - 1 ? "\n" : "";
    const trimmed = line.trimStart();
    if (trimmed.startsWith("#")) {
      pushToken(tokens, "comment", line + nl);
      continue;
    }
    if (/^\s*\[[^\]]+\]\s*$/.test(line)) {
      pushToken(tokens, "type", line + nl);
      continue;
    }
    const kv = line.match(/^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+)(\s*[:=])(.*)$/);
    if (kv) {
      pushToken(tokens, "plain", kv[1]);
      pushToken(tokens, "function", kv[2]);
      pushToken(tokens, "plain", kv[3]);
      const rest = kv[4];
      const commentIdx = rest.indexOf(" #");
      const valPart = commentIdx >= 0 ? rest.slice(0, commentIdx) : rest;
      const commentPart = commentIdx >= 0 ? rest.slice(commentIdx) : "";
      const valTrim = valPart.trim();
      if (
        (valTrim.startsWith('"') && valTrim.endsWith('"')) ||
        (valTrim.startsWith("'") && valTrim.endsWith("'"))
      ) {
        pushToken(tokens, "string", valPart);
      } else if (/^(?:true|false|null|yes|no|-?\d+(?:\.\d+)?)$/i.test(valTrim)) {
        pushToken(tokens, "number", valPart);
      } else {
        pushToken(tokens, "string", valPart);
      }
      if (commentPart) pushToken(tokens, "comment", commentPart);
      if (nl) pushToken(tokens, "plain", nl);
      continue;
    }
    pushToken(tokens, "plain", line + nl);
  }
  return tokens;
}

function tokenizeCss(code: string): Token[] {
  const tokens: Token[] = [];
  const re =
    /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(@[a-zA-Z-]+)|(--[a-zA-Z0-9_-]+)|(#[0-9a-fA-F]{3,8}\b)|(\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s|deg|fr)?\b)|([a-zA-Z-]+)(\s*:)/g;
  let last = 0;
  for (const m of code.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) pushToken(tokens, "plain", code.slice(last, idx));
    if (m[1]) pushToken(tokens, "comment", m[1]);
    else if (m[2]) pushToken(tokens, "string", m[2]);
    else if (m[3]) pushToken(tokens, "keyword", m[3]);
    else if (m[4]) pushToken(tokens, "type", m[4]);
    else if (m[5] || m[6]) pushToken(tokens, "number", m[5] ?? m[6]);
    else if (m[7]) {
      pushToken(tokens, "function", m[7]);
      pushToken(tokens, "plain", m[8] ?? "");
    }
    last = idx + m[0].length;
  }
  if (last < code.length) pushToken(tokens, "plain", code.slice(last));
  return tokens;
}

function tokenizeHtml(code: string): Token[] {
  const tokens: Token[] = [];
  const re =
    /(<!--[\s\S]*?-->)|(<\/?)([A-Za-z][A-Za-z0-9:_-]*)|(\s+[A-Za-z_:][A-Za-z0-9:._-]*)(?==)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g;
  let last = 0;
  for (const m of code.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) pushToken(tokens, "plain", code.slice(last, idx));
    if (m[1]) pushToken(tokens, "comment", m[1]);
    else if (m[2] && m[3]) {
      pushToken(tokens, "plain", m[2]);
      pushToken(tokens, "keyword", m[3]);
    } else if (m[4]) {
      pushToken(tokens, "function", m[4]);
    } else if (m[5]) {
      pushToken(tokens, "string", m[5]);
    }
    last = idx + m[0].length;
  }
  if (last < code.length) pushToken(tokens, "plain", code.slice(last));
  return tokens;
}

function tokenizeMarkdown(code: string): Token[] {
  const tokens: Token[] = [];
  const lines = code.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nl = i < lines.length - 1 ? "\n" : "";
    if (/^\s*#{1,6}\s/.test(line)) {
      pushToken(tokens, "function", line + nl);
    } else if (/^\s*```/.test(line)) {
      pushToken(tokens, "comment", line + nl);
    } else if (/^\s*>\s?/.test(line)) {
      pushToken(tokens, "comment", line + nl);
    } else {
      const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)]+\))/g;
      let last = 0;
      for (const m of line.matchAll(re)) {
        const idx = m.index ?? 0;
        if (idx > last) pushToken(tokens, "plain", line.slice(last, idx));
        if (m[1]) pushToken(tokens, "string", m[1]);
        else if (m[2]) pushToken(tokens, "keyword", m[2]);
        else if (m[3]) pushToken(tokens, "type", m[3]);
        last = idx + m[0].length;
      }
      if (last < line.length) pushToken(tokens, "plain", line.slice(last));
      if (nl) pushToken(tokens, "plain", nl);
    }
  }
  return tokens;
}

function tokenizeGenericCode(code: string, lang: string): Token[] {
  const keywords =
    KEYWORDS_BY_LANG[lang] ??
    KEYWORDS_BY_LANG.typescript;
  const isHashComment = lang === "python" || lang === "shell";
  const isSql = lang === "sql";

  const tokens: Token[] = [];
  let i = 0;
  const len = code.length;

  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];

    // 行注释
    if (
      (!isSql && ch === "/" && next === "/") ||
      (isHashComment && ch === "#") ||
      (isSql && ch === "-" && next === "-")
    ) {
      let end = code.indexOf("\n", i);
      if (end === -1) end = len;
      pushToken(tokens, "comment", code.slice(i, end));
      i = end;
      continue;
    }

    // 块注释 /* ... */
    if (ch === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end === -1 ? len : end + 2;
      pushToken(tokens, "comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // Python 三引号字符串
    if (
      lang === "python" &&
      ((ch === '"' && code.slice(i, i + 3) === '"""') ||
        (ch === "'" && code.slice(i, i + 3) === "'''"))
    ) {
      const quote = code.slice(i, i + 3);
      const end = code.indexOf(quote, i + 3);
      const stop = end === -1 ? len : end + 3;
      pushToken(tokens, "string", code.slice(i, stop));
      i = stop;
      continue;
    }

    // 字符串 / 模板字符串
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (code[j] === "\\") {
          j += 2;
          continue;
        }
        if (code[j] === quote) {
          j++;
          break;
        }
        if (quote !== "`" && code[j] === "\n") break;
        j++;
      }
      pushToken(tokens, "string", code.slice(i, j));
      i = j;
      continue;
    }

    // 装饰器 / 宏 / 属性 (@decorator / #[attr])
    if (ch === "@" && /[A-Za-z_]/.test(next ?? "")) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_.]/.test(code[j])) j++;
      pushToken(tokens, "type", code.slice(i, j));
      i = j;
      continue;
    }

    // 数字字面量
    if (
      /[0-9]/.test(ch) &&
      (i === 0 || !/[A-Za-z0-9_$]/.test(code[i - 1]))
    ) {
      let j = i;
      if (ch === "0" && (next === "x" || next === "X" || next === "b" || next === "B" || next === "o" || next === "O")) {
        j += 2;
        while (j < len && /[0-9a-fA-F_]/.test(code[j])) j++;
      } else {
        while (j < len && /[0-9_]/.test(code[j])) j++;
        if (code[j] === "." && /[0-9]/.test(code[j + 1] ?? "")) {
          j++;
          while (j < len && /[0-9_]/.test(code[j])) j++;
        }
        if ((code[j] === "e" || code[j] === "E") && /[0-9+-]/.test(code[j + 1] ?? "")) {
          j++;
          if (code[j] === "+" || code[j] === "-") j++;
          while (j < len && /[0-9_]/.test(code[j])) j++;
        }
      }
      if (code[j] === "n") j++;
      pushToken(tokens, "number", code.slice(i, j));
      i = j;
      continue;
    }

    // 标识符：关键字 / 常量 / 类型 / 函数调用
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_$]/.test(code[j])) j++;
      const word = code.slice(i, j);
      // 跳过空白看后面是否紧跟 `(`
      let k = j;
      while (k < len && (code[k] === " " || code[k] === "\t")) k++;
      const followedByParen = code[k] === "(";

      if (isSql ? keywords.has(word.toUpperCase()) : keywords.has(word)) {
        pushToken(tokens, "keyword", word);
      } else if (CONSTANTS_LITERALS.has(word)) {
        pushToken(tokens, "number", word);
      } else if (PRIMITIVE_TYPES.has(word)) {
        pushToken(tokens, "type", word);
      } else if (followedByParen) {
        pushToken(tokens, "function", word);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && /[a-z]/.test(word)) {
        pushToken(tokens, "type", word);
      } else if (/^[A-Z][A-Z0-9_]{2,}$/.test(word)) {
        pushToken(tokens, "number", word);
      } else {
        pushToken(tokens, "plain", word);
      }
      i = j;
      continue;
    }

    // Shell 命令行参数 --flag / -f
    if (lang === "shell" && ch === "-" && /[A-Za-z-]/.test(next ?? "") && (i === 0 || /\s/.test(code[i - 1]))) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_-]/.test(code[j])) j++;
      pushToken(tokens, "type", code.slice(i, j));
      i = j;
      continue;
    }

    pushToken(tokens, "plain", ch);
    i++;
  }

  return tokens;
}

export function tokenizeCode(code: string, rawLanguage?: string): Token[] {
  const lang = normalizeLanguage(rawLanguage);
  if (!code) return [];
  if (lang === "diff") return tokenizeDiff(code);
  if (lang === "json") return tokenizeJson(code);
  if (lang === "yaml" || lang === "toml") return tokenizeYamlOrToml(code);
  if (lang === "css") return tokenizeCss(code);
  if (lang === "html") return tokenizeHtml(code);
  if (lang === "markdown") return tokenizeMarkdown(code);
  return tokenizeGenericCode(code, lang);
}

export const HighlightedCode = memo(function HighlightedCode({
  code,
  language,
  className,
}: {
  code: string;
  language?: string;
  className?: string;
}) {
  const tokens = useMemo(() => tokenizeCode(code, language), [code, language]);

  return (
    <code className={className}>
      {tokens.map((tok, idx): ReactNode =>
        tok.kind === "plain" ? (
          <Fragment key={idx}>{tok.text}</Fragment>
        ) : (
          <span key={idx} className={`tok-${tok.kind}`}>
            {tok.text}
          </span>
        ),
      )}
    </code>
  );
});
