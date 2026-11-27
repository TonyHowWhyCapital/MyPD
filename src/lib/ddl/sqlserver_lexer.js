// T-SQL tokens with their 1-based line in the original text, split into GO batches.
// Pure: no dom, no fs.

const WORD_START = /[A-Za-z_#\u0080-￿]/;
const WORD_PART = /[A-Za-z0-9_#$@\u0080-￿]/;
const DIGIT = /[0-9]/;

const readQuoted = (text, start, close) => {
  let i = start + 1;
  let value = '';
  while (i < text.length) {
    if (text[i] === close) {
      if (text[i + 1] === close) {
        value += close;
        i += 2;
      } else {
        return { value, end: i + 1 };
      }
    } else {
      value += text[i];
      i += 1;
    }
  }
  return { value, end: i };
};

// T-SQL block comments nest.
const skipBlockComment = (text, start) => {
  let depth = 0;
  let i = start;
  while (i < text.length) {
    if (text[i] === '/' && text[i + 1] === '*') {
      depth += 1;
      i += 2;
    } else if (text[i] === '*' && text[i + 1] === '/') {
      depth -= 1;
      i += 2;
      if (depth === 0) {
        return i;
      }
    } else {
      i += 1;
    }
  }
  return i;
};

// Token: { type: word | ident | string | number | variable | op, value, line, start, end }
// `ident` is a [bracketed] or "quoted" name, `upper` is set on words only.
export const tokenize = (input) => {
  const text = `${input || ''}`;
  const tokens = [];
  let line = 1;
  let lineOfLastToken = 0;
  let i = 0;
  const lineAt = (from, to) => {
    for (let k = from; k < to; k += 1) {
      if (text[k] === '\n') {
        line += 1;
      }
    }
  };
  const push = (type, value, start, end, extra) => {
    const token = { type, value, line, start, end, first: lineOfLastToken !== line, ...extra };
    if (type === 'word') {
      token.upper = value.toUpperCase();
    }
    tokens.push(token);
    lineAt(start, end);
    lineOfLastToken = line;
  };
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '\n') {
      line += 1;
      i += 1;
    } else if (/\s/.test(c)) {
      i += 1;
    } else if (c === '-' && next === '-') {
      while (i < text.length && text[i] !== '\n') {
        i += 1;
      }
    } else if (c === '/' && next === '*') {
      const end = skipBlockComment(text, i);
      lineAt(i, end);
      i = end;
    } else if (c === "'" || ((c === 'N' || c === 'n') && next === "'")) {
      const from = c === "'" ? i : i + 1;
      const { value, end } = readQuoted(text, from, "'");
      push('string', value, i, end, { national: from !== i });
      i = end;
    } else if (c === '[') {
      const { value, end } = readQuoted(text, i, ']');
      push('ident', value, i, end);
      i = end;
    } else if (c === '"') {
      const { value, end } = readQuoted(text, i, '"');
      push('ident', value, i, end);
      i = end;
    } else if (c === '@') {
      let end = i + 1;
      while (end < text.length && WORD_PART.test(text[end])) {
        end += 1;
      }
      push('variable', text.slice(i, end), i, end);
      i = end;
    } else if (DIGIT.test(c) || (c === '.' && DIGIT.test(next || ''))) {
      let end = i;
      while (end < text.length && /[0-9.eE]/.test(text[end])) {
        end += 1;
      }
      push('number', text.slice(i, end), i, end);
      i = end;
    } else if (WORD_START.test(c)) {
      let end = i + 1;
      while (end < text.length && WORD_PART.test(text[end])) {
        end += 1;
      }
      push('word', text.slice(i, end), i, end);
      i = end;
    } else {
      push('op', c, i, i + 1);
      i += 1;
    }
  }
  return tokens;
};

const nextLineStarts = (tokens, k) => k >= tokens.length || tokens[k].first;

// GO is a batch separator only alone on its line, optionally with a repeat count.
const isGo = (tokens, k) => {
  const t = tokens[k];
  if (!(t.type === 'word' && t.upper === 'GO' && t.first)) {
    return 0;
  }
  if (nextLineStarts(tokens, k + 1)) {
    return 1;
  }
  return tokens[k + 1].type === 'number' && nextLineStarts(tokens, k + 2) ? 2 : 0;
};

export const splitBatches = (tokens) => {
  const batches = [[]];
  let k = 0;
  while (k < tokens.length) {
    const go = isGo(tokens, k);
    if (go) {
      batches.push([]);
      k += go;
    } else {
      batches[batches.length - 1].push(tokens[k]);
      k += 1;
    }
  }
  return batches.filter(b => b.length > 0);
};
