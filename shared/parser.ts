import { MAX_MESSAGES, MAX_TEXT_CHARS } from "./limits";
import type { Message, Parsed } from "./types";
const time =
  "(?:\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}\\s+)?\\d{1,2}:\\d{2}(?::\\d{2})?";
const header = new RegExp(`^(.{1,40}?)\\s+(${time})$`);
const wechatTime =
  /^\d{4}(?:年\d{1,2}月\d{1,2}日|([/-])\d{1,2}\1\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?$/;
const bracket = new RegExp(`^\\[(${time})\\]\\s*(.{1,40}?)[：:]\\s*(.*)$`);
// Keep dates as copied: 09/10 may mean September 10 or October 9.
const qq =
  /^(.{1,80}?)[：:]\s*((?:\d{4}[-/])?\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)$/;
const exportTime =
  "\\d{1,4}[-/.]\\d{1,2}[-/.]\\d{1,4},?\\s+\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s*[AP]M)?";
const whatsappBracket = new RegExp(`^\\[(${exportTime})\\]\\s*(.*)$`, "i");
const whatsappDash = new RegExp(`^(${exportTime})\\s+-\\s+(.*)$`, "i");
const namedText = /^([^：:<>]{1,80}?)[：:]\s*(.*)$/;
const cleanHeader = (line: string) =>
  line.replace(/^[\uFEFF\u200e\u200f]+/, "").trim();
// Identify the format from the first recognizable header, not a date-shaped
// line buried in a message body. A standalone full date is not a single-line
// speaker header (the generic header regex would otherwise split it).
const singleLineHeader = (line: string) =>
  !wechatTime.test(line) &&
  (qq.test(line) ||
    bracket.test(line) ||
    header.test(line) ||
    whatsappBracket.test(line) ||
    whatsappDash.test(line));
const wechatHeader = (line: string, next: string | undefined) =>
  Boolean(
    line &&
    !/[：:]$/.test(line) &&
    !wechatTime.test(line) &&
    !singleLineHeader(line) &&
    next &&
    wechatTime.test(next),
  );
const media =
  /^\[(?:图片|语音|视频|动画表情|表情包|文件|不支持的消息|撤回消息)\]$|^<?(?:media omitted|image omitted|video omitted|audio omitted|sticker omitted)>?$/i;
export function parseChat(raw: string): {
  messages: Parsed[];
  warnings: string[];
} {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const messages: Parsed[] = [];
  const warnings: string[] = [];
  const firstHeader = lines.findIndex((line, i) => {
    const value = cleanHeader(line);
    return singleLineHeader(value) || wechatHeader(value, lines[i + 1]?.trim());
  });
  const nativeFormat =
    firstHeader >= 0 &&
    wechatHeader(
      cleanHeader(lines[firstHeader]),
      lines[firstHeader + 1]?.trim(),
    );
  const structured = firstHeader >= 0;
  // Desktop WeChat usually separates records with an empty line. When that
  // boundary is present, a name/date-shaped pair inside a body is not enough
  // to start a new record. Compact exports without separators still work.
  const boundaryNames = new Set<string>();
  let separatedNative = false;
  if (nativeFormat) {
    boundaryNames.add(cleanHeader(lines[firstHeader]));
    for (let i = firstHeader + 2; i < lines.length; i++) {
      const name = cleanHeader(lines[i]);
      if (!lines[i - 1].trim() && wechatHeader(name, lines[i + 1]?.trim())) {
        separatedNative = true;
        boundaryNames.add(name);
      }
    }
  }
  let current: Parsed | undefined;
  const push = () => {
    if (current?.text.trim())
      messages.push({ ...current, text: current.text.trim() });
    current = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1]?.trim();
    if (
      nativeFormat &&
      next &&
      wechatHeader(cleanHeader(line), next) &&
      (!separatedNative ||
        boundaryNames.has(cleanHeader(line)) ||
        !lines[i - 1]?.trim())
    ) {
      push();
      current = { speaker: cleanHeader(line), timestamp: next, text: "" };
      i++;
      continue;
    }
    if (!line.trim()) {
      if (current) current.text += "\n";
      continue;
    }
    const value = cleanHeader(line);
    const q = value.match(qq);
    const w = value.match(whatsappBracket) || value.match(whatsappDash);
    if (!nativeFormat && q) {
      push();
      current = { speaker: q[1].trim(), timestamp: q[2], text: "" };
      continue;
    }
    if (!nativeFormat && w) {
      push();
      const body = w[2].match(namedText);
      if (body) {
        current = { speaker: body[1].trim(), timestamp: w[1], text: body[2] };
      } else {
        warnings.push("已跳过没有发送人的系统通知。");
      }
      continue;
    }
    const b = value.match(bracket);
    const h = wechatTime.test(value) ? null : value.match(header);
    const inline = value.match(namedText);
    if (!nativeFormat && b) {
      push();
      current = { speaker: b[2], timestamp: b[1], text: b[3] };
      continue;
    }
    if (!nativeFormat && h) {
      push();
      current = { speaker: h[1], timestamp: h[2], text: "" };
      continue;
    }
    if (
      !structured &&
      inline &&
      !/^https?$/.test(inline[1]) &&
      !/^\d+$/.test(inline[1])
    ) {
      push();
      current = { speaker: inline[1].trim(), timestamp: null, text: inline[2] };
      continue;
    }
    if (current) {
      current.text += (current.text ? "\n" : "") + line;
    } else {
      current = { speaker: "未分配", timestamp: null, text: line };
      warnings.push("有文本未识别出说话人，请校正。");
    }
  }
  push();
  const speakers = new Set(messages.map((m) => m.speaker));
  if (speakers.size > 2)
    warnings.push("识别到两人以上或正文中的冒号，请校正消息边界和角色。");
  if (!messages.length) warnings.push("还没有可以读取的聊天文本。");
  return { messages, warnings: [...new Set(warnings)] };
}
export function toMessages(parsed: Parsed[], self: string): Message[] {
  return parsed.map((m) => ({
    id: crypto.randomUUID(),
    sender: m.speaker === self ? "self" : "other",
    text: m.text,
    timestamp: m.timestamp,
    kind: media.test(m.text) ? "unreadable" : "text",
  }));
}
function equal(a: Message, b: Message) {
  return (
    a.sender === b.sender &&
    a.text === b.text &&
    (!a.timestamp || !b.timestamp || a.timestamp === b.timestamp)
  );
}
export type Merge = {
  messages: Message[];
  added: number;
  overlap: number;
  ambiguous: boolean;
  duplicate: boolean;
};
export function mergeMessages(
  old: Message[],
  incoming: Message[],
  mode: "auto" | "append" | "skip" = "auto",
): Merge {
  if (mode === "append")
    return {
      messages: [...old, ...incoming],
      added: incoming.length,
      overlap: 0,
      ambiguous: false,
      duplicate: false,
    };
  if (!old.length)
    return {
      messages: incoming,
      added: incoming.length,
      overlap: 0,
      ambiguous: false,
      duplicate: false,
    };
  // An exact batch is not ambiguous: explicitly repeated import.
  if (
    old.length === incoming.length &&
    old.every((m, i) => equal(m, incoming[i]))
  )
    return {
      messages: old,
      added: 0,
      overlap: incoming.length,
      ambiguous: false,
      duplicate: true,
    };
  let overlap = 0;
  for (let n = Math.min(old.length, incoming.length); n > 0; n--) {
    let matched = true;
    for (let i = 0; i < n; i++)
      if (!equal(old[old.length - n + i], incoming[i])) {
        matched = false;
        break;
      }
    if (matched) {
      overlap = n;
      break;
    }
  }
  const contained =
    incoming.length > 1 &&
    old.some(
      (_, i) =>
        i + incoming.length <= old.length &&
        incoming.every((m, j) => equal(old[i + j], m)),
    );
  if (contained)
    return {
      messages: old,
      added: 0,
      overlap: incoming.length,
      ambiguous: false,
      duplicate: true,
    };
  const interior =
    overlap === 0 && incoming.some((m) => old.some((o) => equal(o, m)));
  const matches =
    overlap > 0
      ? old.filter(
          (_, i) =>
            i + overlap <= old.length &&
            incoming.slice(0, overlap).every((m, j) => equal(old[i + j], m)),
        ).length
      : 0;
  // Compare unambiguous year-first wall-clock timestamps without relying on
  // browser-specific Date.parse support for slashes or unpadded components.
  // Keep the original timestamp in the message; never guess month/day order.
  const stamp = (s: string | null) => {
    if (!s || !wechatTime.test(s)) return NaN;
    const parts = s.match(/\d+/g)!.map(Number);
    const [year, month, day, hour, minute, second = 0] = parts;
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    )
      return NaN;
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    date.setUTCHours(hour, minute, second, 0);
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
      ? date.getTime()
      : NaN;
  };
  const firstNew = incoming[overlap];
  const backwards =
    firstNew && stamp(firstNew.timestamp) < stamp(old.at(-1)!.timestamp);
  const ambiguous =
    mode === "auto" &&
    ((overlap === 1 && !incoming[0].timestamp) ||
      interior ||
      matches > 1 ||
      Boolean(backwards));
  return {
    messages: [...old, ...incoming.slice(overlap)],
    added: incoming.length - overlap,
    overlap,
    ambiguous,
    duplicate: false,
  };
}
export function withinScope(messages: Message[]) {
  return (
    messages.length <= MAX_MESSAGES &&
    Array.from(messages.map((m) => m.text).join("")).length <= MAX_TEXT_CHARS
  );
}
export function recentScope(messages: Message[]) {
  const result: Message[] = [];
  let chars = 0;
  for (const m of [...messages].reverse()) {
    const len = Array.from(m.text).length;
    if (result.length === MAX_MESSAGES || chars + len > MAX_TEXT_CHARS) break;
    result.unshift(m);
    chars += len;
  }
  return result;
}
export function normalizedEditor(messages: Parsed[]) {
  return messages.map((m) => `${m.speaker}：${m.text}`).join("\n");
}
