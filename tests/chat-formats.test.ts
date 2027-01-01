import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChat, toMessages } from "../shared/parser";

test("WeChat three-line headers keep numeric dates and names separate", () => {
  const result = parseChat(
    "小明\r\n2026/11/29 11:55\r\n今天天气不错\r\n\r\n小明\r\n2026/11/29 11:57\r\n明天见",
  );
  assert.deepEqual(result.messages, [
    { speaker: "小明", timestamp: "2026/11/29 11:55", text: "今天天气不错" },
    { speaker: "小明", timestamp: "2026/11/29 11:57", text: "明天见" },
  ]);
  assert.deepEqual(result.warnings, []);
});

test("WeChat numeric dates keep time-like lines inside message bodies", () => {
  const result = parseChat(
    "Alex Lee\n2026-9-7 8:05:03\nLet's meet at 10:00\n[10:01] Me: OK\n\nMe\n2026-9-7 8:06\nSure",
  );
  assert.deepEqual(result.messages, [
    {
      speaker: "Alex Lee",
      timestamp: "2026-9-7 8:05:03",
      text: "Let's meet at 10:00\n[10:01] Me: OK",
    },
    { speaker: "Me", timestamp: "2026-9-7 8:06", text: "Sure" },
  ]);
  assert.deepEqual(result.warnings, []);
});

test("QQ month-day headers keep names stable across dates and repeated speakers", () => {
  const result = parseChat(
    "小雨: 09-17 19:26:53\n这个剧还可以\n\n小雨: 09-17 19:27:07\n简单，治愈就行\n\nAlex Lee: 09-18 19:27:32\n还是喜欢情节和表演",
  );
  assert.deepEqual(result.messages, [
    { speaker: "小雨", timestamp: "09-17 19:26:53", text: "这个剧还可以" },
    { speaker: "小雨", timestamp: "09-17 19:27:07", text: "简单，治愈就行" },
    {
      speaker: "Alex Lee",
      timestamp: "09-18 19:27:32",
      text: "还是喜欢情节和表演",
    },
  ]);
  assert.deepEqual(result.warnings, []);
});

test("QQ full dates, Chinese colon, multiline bodies and URLs", () => {
  const result = parseChat(
    "甲：2026-09-17 19:26:53\r\n计划：看电影\r\nhttps://example.com\r\n\r\n乙: 2026/09/18 19:27\r\n好",
  );
  assert.equal(result.messages.length, 2);
  assert.equal(result.messages[0].text, "计划：看电影\nhttps://example.com");
  assert.equal(result.messages[1].speaker, "乙");
});

test("WhatsApp bracket exports handle bidi marks, AM/PM, names with spaces and multiline text", () => {
  const result = parseChat(
    "\uFEFF\u200e[9/17/26, 7:26:53\u202fPM] Alex Lee: Hello 😊\nNote: bring tea\n\nSee you soon\n[9/17/26, 7:27:00 PM] Me: Sure",
  );
  assert.equal(result.messages.length, 2);
  assert.equal(result.messages[0].speaker, "Alex Lee");
  assert.equal(result.messages[0].timestamp, "9/17/26, 7:26:53\u202fPM");
  assert.equal(
    result.messages[0].text,
    "Hello 😊\nNote: bring tea\n\nSee you soon",
  );
  assert.deepEqual(result.warnings, []);
});

test("WhatsApp dash exports preserve ambiguous dates and skip system notifications", () => {
  const result = parseChat(
    "17/09/2026, 19:25 - Messages and calls are end-to-end encrypted.\n17/09/2026, 19:26 - Alex: Hi\n17/09/2026, 19:27 - A contact joined\n09/10/2026, 19:28 - Me: Hello",
  );
  assert.equal(result.messages.length, 2);
  assert.equal(result.messages[0].text, "Hi");
  assert.equal(result.messages[1].timestamp, "09/10/2026, 19:28");
  assert.equal(result.warnings.length, 1);
});

test("WhatsApp common English attachment placeholders are not analyzed as words", () => {
  const result = parseChat(
    "17.09.26, 19:26 - Alex: <Media omitted>\n17.09.26, 19:27 - Me: Got it",
  );
  assert.equal(toMessages(result.messages, "Me")[0].kind, "unreadable");
});

test("manual transcripts accept English names; unlabelled text never invents senders", () => {
  const result = parseChat(
    "Alex Lee: Dinner tonight?\nMe: Sounds good\nhttps://example.com",
  );
  assert.equal(result.messages.length, 2);
  assert.equal(result.messages[0].speaker, "Alex Lee");
  assert.match(result.messages[1].text, /https:\/\/example.com/);
  assert.equal(
    parseChat("Dinner tonight?\nSounds good").messages[0].speaker,
    "未分配",
  );
});

test("existing bracket and name-time transcripts preserve colon-bearing bodies", () => {
  const result = parseChat(
    "[2026-09-17 19:26] Alex: Hi\nNote: hello\n[2026-09-17 19:27] Me: Yes",
  );
  assert.equal(result.messages.length, 2);
  assert.equal(result.messages[0].text, "Hi\nNote: hello");
  assert.equal(
    parseChat("Alex 2026-09-17 19:26\nHello\nMe 2026-09-17 19:27\nHi").messages
      .length,
    2,
  );
});

test("two English WeChat speakers map to roles without date names", () => {
  const result = parseChat(
    "Alex\n2026/11/29 11:55\nHello\nSam\n2026/11/29 11:57\nOK",
  );
  assert.deepEqual(
    result.messages.map((m) => m.speaker),
    ["Alex", "Sam"],
  );
  assert.deepEqual(
    result.messages.map((m) => m.timestamp),
    ["2026/11/29 11:55", "2026/11/29 11:57"],
  );
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(
    toMessages(result.messages, "Alex").map((m) => m.sender),
    ["self", "other"],
  );
});

test("QQ body with a standalone year-first date keeps both speakers and text", () => {
  const result = parseChat(
    "Alex: 09-17 19:26:53\nReminder time:\n2026/11/29 11:55\n\nSam: 09-18 19:27:32\nOK",
  );
  assert.deepEqual(result.messages, [
    {
      speaker: "Alex",
      timestamp: "09-17 19:26:53",
      text: "Reminder time:\n2026/11/29 11:55",
    },
    { speaker: "Sam", timestamp: "09-18 19:27:32", text: "OK" },
  ]);
  assert.deepEqual(result.warnings, []);
});

test("WeChat date-shaped body keeps text and does not invent a speaker", () => {
  const result = parseChat(
    "Alex\n2026/11/29 11:55\nHello\nReminder time:\n2026/11/30 12:15\n\nSam\n2026/11/29 11:57\nOK",
  );
  assert.deepEqual(result.messages, [
    {
      speaker: "Alex",
      timestamp: "2026/11/29 11:55",
      text: "Hello\nReminder time:\n2026/11/30 12:15",
    },
    { speaker: "Sam", timestamp: "2026/11/29 11:57", text: "OK" },
  ]);
  assert.deepEqual(result.warnings, []);
});

test("single-line and WhatsApp format detection is not changed by a body date", () => {
  for (const raw of [
    "Alex 2026/11/29 11:55\nReminder time:\n2026/11/30 12:15\nSam 2026/11/29 11:57\nOK",
    "[11/29/26, 11:55 AM] Alex: Reminder time:\n2026/11/30 12:15\n[11/29/26, 11:57 AM] Sam: OK",
  ]) {
    const result = parseChat(raw);
    assert.deepEqual(
      result.messages.map((m) => m.speaker),
      ["Alex", "Sam"],
    );
    assert.equal(result.messages[0].text, "Reminder time:\n2026/11/30 12:15");
  }
});

test("blank-separated WeChat records preserve an unlabelled date pair inside the message", () => {
  const result = parseChat(
    "Alex\n2026/11/29 11:55\nHello\nReminder time\n2026/11/30 12:15\n\nSam\n2026/11/29 11:57\nOK",
  );
  assert.deepEqual(
    result.messages.map((m) => m.speaker),
    ["Alex", "Sam"],
  );
  assert.equal(
    result.messages[0].text,
    "Hello\nReminder time\n2026/11/30 12:15",
  );
  assert.deepEqual(result.warnings, []);
});

test("WeChat with mixed blank separators preserves repeated known speakers", () => {
  const result = parseChat(
    "Alex\n2026/11/29 11:55\nHello\n\nSam\n2026/11/29 11:57\nOK\nAlex\n2026/11/29 11:58\nSee you",
  );
  assert.deepEqual(
    result.messages.map((m) => m.speaker),
    ["Alex", "Sam", "Alex"],
  );
  assert.equal(result.messages[2].text, "See you");
  assert.deepEqual(result.warnings, []);
});
