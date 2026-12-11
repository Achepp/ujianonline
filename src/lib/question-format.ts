export type SubQuestionStyle = "decimal" | "alpha";

export interface ParsedSubQuestion {
  marker: string;
  text: string;
}

export interface ParsedQuestionItem {
  number: number;
  text: string;
  subStyle?: SubQuestionStyle;
  subItems: ParsedSubQuestion[];
}

export interface ParsedQuestionContent {
  title: string | null;
  contextParagraphs: string[];
  questionsHeading: string | null;
  items: ParsedQuestionItem[];
  closingParagraphs: string[];
}

const CUE_HEADING_EXACT_RE =
  /^(Pertanyaan-pertanyaan|Pertanyaan|Tugas|Instruksi|Soal|Diminta|Questions|Question)\s*:$/i;

const CUE_HEADING_INLINE_RE =
  /(^|[.?!;)\]]\s+|\s+)(Pertanyaan-pertanyaan|Pertanyaan|Tugas|Instruksi|Soal|Diminta|Questions|Question)\s*:(?:\s*(.*))?$/i;

const CLOSING_LABEL_RE = /^(Catatan|Note|Keterangan|Petunjuk)\s*:/i;

const EXPLICIT_TITLE_PREFIX_RE =
  /^(Studi Kasus|Kasus|Topik|Judul|Tema)\s*:\s*\S+/i;

const NON_QUESTION_CONTEXT_WORDS_RE =
  /(?:^|\s)(?:nomor|no\.?|poin|bab|pasal|ayat|tabel|gambar|versi|uml|tahap|langkah|level|bagian|soal)$/i;

function normalizeCueHeading(label: string): string {
  const clean = label.trim().replace(/:+$/, "");
  if (!clean) return "Pertanyaan:";
  return `${clean.charAt(0).toUpperCase()}${clean.slice(1)}:`;
}

function splitInlineCueHeading(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  if (CUE_HEADING_EXACT_RE.test(trimmed)) {
    return [normalizeCueHeading(trimmed)];
  }

  // Only split an inline cue heading if it appears at the start of the line,
  // after sentence punctuation, or when followed by a numbered list (e.g. "1. ...").
  const match = CUE_HEADING_INLINE_RE.exec(trimmed);
  if (!match) return [trimmed];

  const prefixBoundary = match[1] ?? "";
  const label = match[2];
  const rest = (match[3] ?? "").trim();
  const matchStart = match.index;
  const labelStart = matchStart + prefixBoundary.length;
  const before = trimmed.slice(0, labelStart).trim();

  const isStartOrAfterPunctuation =
    labelStart === 0 || /[.?!;)\]]\s*$/.test(trimmed.slice(0, labelStart));
  const followedByNumbered = /^\d{1,2}[.)]\s+\S/.test(rest);
  const isStrongCueLabel =
    /^(Pertanyaan-pertanyaan|Pertanyaan|Questions|Question)$/i.test(label);

  if (!isStartOrAfterPunctuation && !followedByNumbered && !isStrongCueLabel) {
    return [trimmed];
  }

  const out: string[] = [];
  if (before) out.push(before);
  out.push(normalizeCueHeading(label));
  if (rest) out.push(rest);
  return out;
}

function expandInlineNumberedLine(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  const candidateRe = /(^|\s)(\d{1,2})([.)])\s+(?=(\S))/g;
  const matches: Array<{
    num: number;
    markerStart: number;
    nextChar: string;
    before: string;
  }> = [];

  let m: RegExpExecArray | null;
  while ((m = candidateRe.exec(trimmed)) !== null) {
    const leadingWs = m[1] ?? "";
    const num = Number.parseInt(m[2], 10);
    const markerStart = m.index + leadingWs.length;
    const before = trimmed.slice(0, markerStart);
    matches.push({
      num,
      markerStart,
      nextChar: m[4],
      before,
    });
  }

  if (matches.length < 2) return [trimmed];

  // Find a sequential run 1, 2, 3, ... starting from 1
  const sequence: Array<{ markerStart: number; num: number }> = [];
  let expected = 1;

  for (const cand of matches) {
    if (cand.num !== expected) continue;

    // Never split decimals like "2.5" or numeric ranges like "1. 2"
    if (/\d/.test(cand.nextChar)) continue;

    if (expected === 1) {
      const validStart =
        cand.markerStart === 0 || /[.?!:;]\s+$/.test(cand.before);
      if (!validStart) continue;
      sequence.push({ markerStart: cand.markerStart, num: 1 });
      expected = 2;
      continue;
    }

    const afterSentencePunct = /[.?!:;]\s+$/.test(cand.before);
    const capitalAfterSpace =
      /\s+$/.test(cand.before) &&
      /^[A-ZÀ-ÖØ-Ý]/.test(cand.nextChar) &&
      !NON_QUESTION_CONTEXT_WORDS_RE.test(cand.before.trimEnd());

    if (!afterSentencePunct && !capitalAfterSpace) continue;

    sequence.push({ markerStart: cand.markerStart, num: expected });
    expected += 1;
  }

  if (sequence.length < 2) return [trimmed];

  const result: string[] = [];
  const lead = trimmed.slice(0, sequence[0].markerStart).trim();
  if (lead) result.push(lead);

  for (let i = 0; i < sequence.length; i += 1) {
    const start = sequence[i].markerStart;
    const end =
      i + 1 < sequence.length ? sequence[i + 1].markerStart : trimmed.length;
    const slice = trimmed.slice(start, end).trim();
    if (slice) result.push(slice);
  }

  return result;
}

function extractInlineDecimalSubQuestions(
  rawText: string,
  parentNumber: number
): { mainText: string; subItems: ParsedSubQuestion[] } | null {
  const re = /(^|[:.?!;]\s+)(\d+)\.(\d+)(?:[.)])?\s+(?=\S)/g;
  const candidates: Array<{
    major: number;
    minor: number;
    markerStart: number;
    textStart: number;
  }> = [];

  let m: RegExpExecArray | null;
  while ((m = re.exec(rawText)) !== null) {
    const boundary = m[1] ?? "";
    const major = Number.parseInt(m[2], 10);
    const minor = Number.parseInt(m[3], 10);
    const markerStart = m.index + boundary.length;
    const textStart = m.index + m[0].length;
    candidates.push({ major, minor, markerStart, textStart });
  }

  if (candidates.length < 2) return null;

  const first = candidates[0];
  if (first.minor !== 1) return null;

  const seq: typeof candidates = [];
  let expectedMinor = 1;
  for (const cand of candidates) {
    if (cand.major === first.major && cand.minor === expectedMinor) {
      seq.push(cand);
      expectedMinor += 1;
    }
  }

  if (seq.length < 2) return null;

  const mainText = rawText.slice(0, seq[0].markerStart).trim();
  const subItems: ParsedSubQuestion[] = seq.map((entry, idx) => {
    const end = idx + 1 < seq.length ? seq[idx + 1].markerStart : rawText.length;
    return {
      marker: `${parentNumber}.${idx + 1}`,
      text: rawText.slice(entry.textStart, end).trim(),
    };
  });

  return { mainText, subItems };
}

function extractInlineAlphaSubQuestions(
  rawText: string
): { mainText: string; subItems: ParsedSubQuestion[] } | null {
  const re = /(^|[:.?!;]\s+)([a-zA-Z])([.)])\s+(?=\S)/g;
  const candidates: Array<{
    letter: string;
    markerStart: number;
    textStart: number;
  }> = [];

  let m: RegExpExecArray | null;
  while ((m = re.exec(rawText)) !== null) {
    const boundary = m[1] ?? "";
    const markerStart = m.index + boundary.length;
    const before = rawText.slice(0, markerStart).trimEnd();
    if (/(?:e\.g|i\.e|vs|dkk|dll)\.?$/i.test(before)) continue;
    candidates.push({
      letter: m[2].toLowerCase(),
      markerStart,
      textStart: m.index + m[0].length,
    });
  }

  if (candidates.length < 2) return null;

  const seq: typeof candidates = [];
  let expectedCode = "a".charCodeAt(0);
  for (const cand of candidates) {
    if (cand.letter.charCodeAt(0) === expectedCode) {
      seq.push(cand);
      expectedCode += 1;
    }
  }

  if (seq.length < 2) return null;

  const mainText = rawText.slice(0, seq[0].markerStart).trim();
  const subItems: ParsedSubQuestion[] = seq.map((entry, idx) => {
    const end = idx + 1 < seq.length ? seq[idx + 1].markerStart : rawText.length;
    const letter = String.fromCharCode(97 + idx);
    return {
      marker: `${letter}.`,
      text: rawText.slice(entry.textStart, end).trim(),
    };
  });

  return { mainText, subItems };
}

function splitItemWithInlineSubs(
  text: string,
  itemNumber: number
): {
  text: string;
  subStyle?: SubQuestionStyle;
  subItems: ParsedSubQuestion[];
} {
  const decimal = extractInlineDecimalSubQuestions(text, itemNumber);
  if (decimal) {
    return {
      text: decimal.mainText,
      subStyle: "decimal",
      subItems: decimal.subItems,
    };
  }

  const alpha = extractInlineAlphaSubQuestions(text);
  if (alpha) {
    return {
      text: alpha.mainText,
      subStyle: "alpha",
      subItems: alpha.subItems,
    };
  }

  return { text: text.trim(), subItems: [] };
}

function extractTitleAndContext(beforeLines: string[]): {
  title: string | null;
  contextParagraphs: string[];
} {
  const paragraphs: string[][] = [];
  let current: string[] = [];

  for (const line of beforeLines) {
    if (line === "") {
      if (current.length > 0) {
        paragraphs.push(current);
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) paragraphs.push(current);

  if (paragraphs.length === 0) {
    return { title: null, contextParagraphs: [] };
  }

  let title: string | null = null;
  const firstPara = paragraphs[0];
  const firstLine = firstPara[0];
  const hasMoreContent = paragraphs.length > 1 || firstPara.length > 1;

  if (
    EXPLICIT_TITLE_PREFIX_RE.test(firstLine) &&
    firstLine.length <= 100 &&
    hasMoreContent
  ) {
    title = firstLine;
    const remainingFirst = firstPara.slice(1).join(" ").trim();
    const rest = paragraphs.slice(1).map((p) => p.join(" ").trim());
    const contextParagraphs = [
      ...(remainingFirst ? [remainingFirst] : []),
      ...rest.filter(Boolean),
    ];
    return { title, contextParagraphs };
  }

  if (paragraphs.length >= 2 && firstPara.length === 1) {
    const words = firstLine.split(/\s+/).filter(Boolean).length;
    if (
      firstLine.length <= 90 &&
      words <= 12 &&
      !/[.?!;]$/.test(firstLine)
    ) {
      title = firstLine;
      const contextParagraphs = paragraphs
        .slice(1)
        .map((p) => p.join(" ").trim())
        .filter(Boolean);
      return { title, contextParagraphs };
    }
  }

  if (firstPara.length >= 2) {
    const secondLine = firstPara[1];
    const words = firstLine.split(/\s+/).filter(Boolean).length;
    if (
      firstLine.length <= 80 &&
      words <= 10 &&
      !/[.?!;,]$/.test(firstLine) &&
      secondLine.length >= 35
    ) {
      title = firstLine;
      const remainingFirst = firstPara.slice(1).join(" ").trim();
      const rest = paragraphs.slice(1).map((p) => p.join(" ").trim());
      const contextParagraphs = [
        ...(remainingFirst ? [remainingFirst] : []),
        ...rest.filter(Boolean),
      ];
      return { title, contextParagraphs };
    }
  }

  return {
    title: null,
    contextParagraphs: paragraphs.map((p) => p.join(" ").trim()).filter(Boolean),
  };
}

function groupParagraphs(lines: string[]): string[] {
  const out: string[] = [];
  let buf: string[] = [];
  for (const line of lines) {
    if (line === "") {
      if (buf.length > 0) {
        out.push(buf.join(" ").trim());
        buf = [];
      }
    } else {
      buf.push(line);
    }
  }
  if (buf.length > 0) out.push(buf.join(" ").trim());
  return out.filter(Boolean);
}

export function parseQuestionContent(rawText: string): ParsedQuestionContent {
  const normalized = rawText.replace(/\r\n?/g, "\n").trim();
  if (!normalized) {
    return {
      title: null,
      contextParagraphs: [],
      questionsHeading: null,
      items: [],
      closingParagraphs: [],
    };
  }

  const rawLines = normalized.split("\n");
  const processedLines: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      processedLines.push("");
      continue;
    }

    const cueParts = splitInlineCueHeading(trimmed);
    for (const part of cueParts) {
      if (CUE_HEADING_EXACT_RE.test(part)) {
        processedLines.push(part);
      } else {
        const expanded = expandInlineNumberedLine(part);
        for (const itemLine of expanded) {
          processedLines.push(itemLine);
        }
      }
    }
  }

  let state: "before_questions" | "in_questions" | "after_questions" =
    "before_questions";
  const beforeLines: string[] = [];
  const pendingPlainInQuestions: string[] = [];
  const closingLines: string[] = [];
  const items: ParsedQuestionItem[] = [];
  let questionsHeading: string | null = null;
  let hadBlankAfterItems = false;

  for (const line of processedLines) {
    if (line === "") {
      if (state === "before_questions") {
        beforeLines.push("");
      } else if (state === "in_questions") {
        if (items.length > 0) {
          hadBlankAfterItems = true;
        } else if (pendingPlainInQuestions.length > 0) {
          pendingPlainInQuestions.push("");
        }
      } else {
        closingLines.push("");
      }
      continue;
    }

    if (CUE_HEADING_EXACT_RE.test(line)) {
      questionsHeading = normalizeCueHeading(line);
      state = "in_questions";
      hadBlankAfterItems = false;
      continue;
    }

    if (
      state === "in_questions" &&
      hadBlankAfterItems &&
      CLOSING_LABEL_RE.test(line)
    ) {
      state = "after_questions";
      closingLines.push(line);
      continue;
    }

    if (state === "after_questions") {
      closingLines.push(line);
      continue;
    }

    // Decimal sub-question line (e.g., "1.1 ..." or "1.1. ...")
    const decimalSubMatch = /^\s*(\d+)\.(\d+)(?:[.)])?\s+(.+)$/.exec(line);
    if (state === "in_questions" && decimalSubMatch && items.length > 0) {
      const currentItem = items[items.length - 1];
      if (!currentItem.subStyle || currentItem.subStyle === "decimal") {
        currentItem.subStyle = "decimal";
        currentItem.subItems.push({
          marker: `${currentItem.number}.${currentItem.subItems.length + 1}`,
          text: decimalSubMatch[3].trim(),
        });
        hadBlankAfterItems = false;
        continue;
      }
    }

    // Alpha sub-question line (e.g., "a. ..." or "b) ...")
    const alphaSubMatch = /^\s*([a-zA-Z])[.)]\s+(.+)$/.exec(line);
    if (state === "in_questions" && alphaSubMatch && items.length > 0) {
      const currentItem = items[items.length - 1];
      const letter = alphaSubMatch[1].toLowerCase();
      const expectedLetter = String.fromCharCode(
        97 + currentItem.subItems.length
      );
      const isValidAlphaStart =
        currentItem.subItems.length === 0 && letter === "a";
      const isValidAlphaNext =
        currentItem.subStyle === "alpha" && letter === expectedLetter;

      if (isValidAlphaStart || isValidAlphaNext) {
        currentItem.subStyle = "alpha";
        currentItem.subItems.push({
          marker: `${expectedLetter}.`,
          text: alphaSubMatch[2].trim(),
        });
        hadBlankAfterItems = false;
        continue;
      }
    }

    // Main numbered question line (e.g., "1. ..." or "2) ...")
    const numberedMatch = /^\s*(\d{1,2})[.)]\s+(.+)$/.exec(line);
    if (numberedMatch) {
      const parsedNum = Number.parseInt(numberedMatch[1], 10);
      const canStartList =
        state === "in_questions" || (items.length === 0 && parsedNum === 1);

      if (canStartList) {
        state = "in_questions";
        hadBlankAfterItems = false;
        const nextNumber = items.length + 1;
        const body = numberedMatch[2].trim();
        const split = splitItemWithInlineSubs(body, nextNumber);
        items.push({
          number: nextNumber,
          text: split.text,
          subStyle: split.subStyle,
          subItems: split.subItems,
        });
        continue;
      }
    }

    // Bullet item inside questions section -> auto-numbered question
    const bulletMatch = /^\s*[-*•–]\s+(.+)$/.exec(line);
    if (state === "in_questions" && bulletMatch) {
      hadBlankAfterItems = false;
      const nextNumber = items.length + 1;
      const split = splitItemWithInlineSubs(bulletMatch[1].trim(), nextNumber);
      items.push({
        number: nextNumber,
        text: split.text,
        subStyle: split.subStyle,
        subItems: split.subItems,
      });
      continue;
    }

    if (state === "before_questions") {
      beforeLines.push(line);
    } else if (items.length > 0) {
      // Continuation line of active item or active sub-item
      const currentItem = items[items.length - 1];
      if (currentItem.subItems.length > 0) {
        const lastSub = currentItem.subItems[currentItem.subItems.length - 1];
        lastSub.text = `${lastSub.text} ${line}`.trim();
      } else {
        const combined = `${currentItem.text} ${line}`.trim();
        const reSplit = splitItemWithInlineSubs(combined, currentItem.number);
        currentItem.text = reSplit.text;
        if (reSplit.subItems.length > 0) {
          currentItem.subStyle = reSplit.subStyle;
          currentItem.subItems = reSplit.subItems;
        }
      }
      hadBlankAfterItems = false;
    } else {
      pendingPlainInQuestions.push(line);
    }
  }

  // Convert plain lines under "Pertanyaan:" when no explicit numbers/bullets were used
  if (items.length === 0 && pendingPlainInQuestions.length > 0) {
    const nonEmptyPlain = pendingPlainInQuestions.filter(Boolean);
    for (const plainLine of nonEmptyPlain) {
      const nextNumber = items.length + 1;
      const split = splitItemWithInlineSubs(plainLine, nextNumber);
      items.push({
        number: nextNumber,
        text: split.text,
        subStyle: split.subStyle,
        subItems: split.subItems,
      });
    }
  }

  const { title, contextParagraphs } = extractTitleAndContext(beforeLines);
  const closingParagraphs = groupParagraphs(closingLines);

  if (
    items.length > 0 &&
    (contextParagraphs.length > 0 || title !== null) &&
    questionsHeading === null
  ) {
    questionsHeading = "Pertanyaan:";
  }

  return {
    title,
    contextParagraphs,
    questionsHeading,
    items,
    closingParagraphs,
  };
}
